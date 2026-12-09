"use strict";

(function () {
  const vscode = acquireVsCodeApi()

  function loadConfig() {
    const elem = document.getElementById('pdf-preview-config')
    if (elem) {
      return JSON.parse(elem.getAttribute('data-config'))
    }
    throw new Error('Could not load configuration.')
  }
  function installTrackpadZoom() {
    const PIXELS_PER_ZOOM_STEP = 10
    const ZOOM_STEP = 1.1
    const RERENDER_DELAY = 140
    const MIN_SCALE = 0.1
    const MAX_SCALE = 10
    let pendingDelta = 0
    let zoomFrame = 0
    let rerenderTimer = 0
    let cssZoomActive = false
    let pointerX = 0
    let pointerY = 0

    function setCssZoomMode(viewer, enabled) {
      // PDF.js already knows how to resize its rendered canvases cheaply. Use
      // that path during the gesture, including for pages created mid-gesture.
      viewer.useOnlyCssZoom = enabled
      for (const pageView of viewer._pages) {
        pageView.useOnlyCssZoom = enabled
      }
    }

    function finishZoom() {
      rerenderTimer = 0
      const viewer = PDFViewerApplication.pdfViewer
      if (!viewer || !cssZoomActive) {
        cssZoomActive = false
        return
      }

      cssZoomActive = false
      setCssZoomMode(viewer, false)
      // Replace the temporarily scaled canvases with one crisp render at the
      // final scale after the gesture has settled.
      viewer.refresh()
    }

    function scheduleRerender() {
      if (rerenderTimer) {
        clearTimeout(rerenderTimer)
      }
      rerenderTimer = setTimeout(finishZoom, RERENDER_DELAY)
    }

    function applyZoom() {
      zoomFrame = 0
      const viewer = PDFViewerApplication.pdfViewer
      if (!viewer || !pendingDelta) {
        pendingDelta = 0
        return
      }

      if (!cssZoomActive) {
        cssZoomActive = true
        setCssZoomMode(viewer, true)
      }

      const delta = pendingDelta
      pendingDelta = 0
      const previousScale = viewer.currentScale
      const scaleFactor = Math.pow(ZOOM_STEP, -delta / PIXELS_PER_ZOOM_STEP)
      const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, previousScale * scaleFactor))

      if (nextScale === previousScale) {
        return
      }

      viewer.currentScaleValue = nextScale.toFixed(3)

      // Keep the point beneath the gesture fixed while the document scales.
      const rect = viewer.container.getBoundingClientRect()
      const dx = pointerX - rect.left
      const dy = pointerY - rect.top
      const scaleCorrection = viewer.currentScale / previousScale - 1
      viewer.container.scrollLeft += dx * scaleCorrection
      viewer.container.scrollTop += dy * scaleCorrection
    }

    window.addEventListener('wheel', event => {
      const app = PDFViewerApplication
      const viewer = app.pdfViewer
      const modifiers = app.supportedMouseWheelZoomModifierKeys
      const zoomModifier = modifiers && (
        (event.ctrlKey && modifiers.ctrlKey) ||
        (event.metaKey && modifiers.metaKey)
      )

      // Pinch gestures arrive as modifier-assisted pixel wheel events. Leave
      // discrete mouse wheels and normal scrolling to PDF.js.
      if (!viewer || viewer.isInPresentationMode || !zoomModifier ||
          event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) {
        return
      }

      event.preventDefault()
      event.stopImmediatePropagation()
      if (document.visibilityState === 'hidden') {
        return
      }

      pendingDelta += event.deltaY
      pointerX = event.clientX
      pointerY = event.clientY
      scheduleRerender()
      if (!zoomFrame) {
        zoomFrame = requestAnimationFrame(applyZoom)
      }
    }, { capture: true, passive: false })
  }

  function installLatexSourceActions() {
    const popup = document.createElement('div')
    popup.id = 'latexSourceActions'
    popup.setAttribute('role', 'toolbar')
    popup.setAttribute('aria-label', 'LaTeX source actions')

    const copyButton = document.createElement('button')
    copyButton.type = 'button'
    copyButton.textContent = 'Copy source'
    copyButton.title = 'Copy the selected LaTeX source (Cmd+C / Ctrl+C)'
    const goToSourceButton = document.createElement('button')
    goToSourceButton.type = 'button'
    goToSourceButton.textContent = 'Go to source'
    goToSourceButton.title = 'Open the selected LaTeX source. Alt+click a diagram to open its source.'
    const status = document.createElement('span')
    status.className = 'latexSourceActionsStatus'
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    popup.append(copyButton, goToSourceButton, status)
    document.body.append(popup)

    let currentSelection = null
    let requestCounter = 0
    let actionInProgress = false
    const maxSourceProbes = 128

    function hidePopup() {
      popup.classList.remove('visible')
      currentSelection = null
      actionInProgress = false
      status.textContent = ''
      status.title = ''
      status.classList.remove('error')
    }

    function probeFor(pageElement, rect) {
      if (!pageElement || !rect) {
        return null
      }
      const page = Number(pageElement.dataset.pageNumber)
      const pageView = PDFViewerApplication.pdfViewer.getPageView(page - 1)
      const contentElement = pageView &&
        (pageView.div.querySelector('.canvasWrapper') || pageView.div)
      const viewBox = pageView && pageView.pdfPage && pageView.pdfPage.view
      if (!pageView || !contentElement || !viewBox) {
        return null
      }

      const contentRect = contentElement.getBoundingClientRect()
      const localX = (rect.left + rect.right) / 2 - contentRect.left
      const localY = (rect.top + rect.bottom) / 2 - contentRect.top
      const pdfPoint = pageView.getPagePoint(localX, localY)
      return {
        page,
        x: Math.max(0, pdfPoint[0] - viewBox[0]),
        y: Math.max(0, viewBox[3] - pdfPoint[1])
      }
    }

    // Keep a short selection's surrounding PDF text and its exact offset.
    // SyncTeX alone often maps every symbol in a display to its closing line.
    function contextForSelection(range) {
      const startElement = range.startContainer.nodeType === Node.TEXT_NODE
        ? range.startContainer.parentElement : range.startContainer
      const endElement = range.endContainer.nodeType === Node.TEXT_NODE
        ? range.endContainer.parentElement : range.endContainer
      const layer = startElement?.closest('.textLayer')
      if (!layer || endElement?.closest('.textLayer') !== layer) return undefined
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
      const nodes = []
      while (walker.nextNode()) nodes.push(walker.currentNode)
      const selected = nodes.map((node, i) => range.intersectsNode(node) ? i : -1).filter(i => i >= 0)
      if (!selected.length) return undefined
      const first = nodes[Math.max(0, selected[0] - 12)]
      const last = nodes[Math.min(nodes.length - 1, selected.at(-1) + 12)]
      const context = range.cloneRange()
      context.setStart(first, 0)
      context.setEnd(last, last.textContent.length)
      const before = context.cloneRange()
      before.setEnd(range.startContainer, range.startOffset)
      const through = context.cloneRange()
      through.setEnd(range.endContainer, range.endOffset)
      const text = context.toString()
      return text.length <= 2048
        ? { text, start: before.toString().length, end: through.toString().length }
        : undefined
    }

    function showPopupForSelection() {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0 ||
          !selection.toString().trim()) {
        hidePopup()
        return
      }

      const range = selection.getRangeAt(0)
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0)
      if (rects.length === 0) {
        hidePopup()
        return
      }

      const pages = Array.from(document.querySelectorAll('.page[data-page-number]')).map(element => {
        return {
          page: Number(element.dataset.pageNumber),
          element,
          rect: element.getBoundingClientRect()
        }
      })
      const lineRects = PdfSelectionProbes.groupSelectionRects(rects, pages)
      const sampledLines = PdfSelectionProbes.sampleEvenly(lineRects, maxSourceProbes)
      const probes = sampledLines.map(line => {
        return probeFor(line.page.element, line)
      }).filter(Boolean).filter((probe, index, values) => {
        return !values.slice(0, index).some(previous => {
          return probe.page === previous.page &&
            Math.abs(probe.x - previous.x) <= 0.5 &&
            Math.abs(probe.y - previous.y) <= 0.5
        })
      })
      if (probes.length === 0) {
        hidePopup()
        return
      }

      // PDF.js preserves the compiler's marked-content IDs in the text layer.
      // Examine every selected nonempty text node, not just geometric probes.
      const marks = new Map()
      let complete = true
      const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT)
      const selectedNodes = []
      if (range.commonAncestorContainer.nodeType === Node.TEXT_NODE) selectedNodes.push(range.commonAncestorContainer)
      else while (walker.nextNode()) selectedNodes.push(walker.currentNode)
      for (const textNode of selectedNodes) {
        if (!range.intersectsNode(textNode)) continue
        const start = textNode === range.startContainer ? range.startOffset : 0
        const end = textNode === range.endContainer ? range.endOffset : textNode.textContent.length
        if (!textNode.textContent.slice(start, end).trim()) continue
        const parent = textNode.parentElement
        const mark = parent?.closest('.markedContent[id]')
        const page = Number(parent?.closest('.page[data-page-number]')?.dataset.pageNumber)
        if (!mark || !page) complete = false
        else marks.set(`${page}:${mark.id}`, { page, id: mark.id })
      }
      const compiledSelection = { complete: complete && marks.size > 0, marks: [...marks.values()] }
      const selectionText = selection.toString()
      if (currentSelection && currentSelection.selectionText === selectionText &&
          JSON.stringify(currentSelection.probes) === JSON.stringify(probes)) {
        return
      }
      requestCounter += 1
      currentSelection = {
        requestId: `latex-source-${Date.now()}-${requestCounter}`,
        probes,
        selectionText,
        selectionContext: selectionText.replace(/\s/gu, '').length < 3 ? contextForSelection(range) : undefined,
        compiledSelection
      }
      actionInProgress = false
      copyButton.hidden = false
      copyButton.setAttribute('aria-disabled', 'false')
      goToSourceButton.setAttribute('aria-disabled', 'false')
      status.textContent = ''
      status.title = ''
      status.classList.remove('error')
      popup.classList.add('visible')
      const anchorRect = rects[rects.length - 1]
      const popupRect = popup.getBoundingClientRect()
      const left = Math.min(
        window.innerWidth - popupRect.width - 8,
        Math.max(8, anchorRect.right)
      )
      const preferredTop = anchorRect.bottom + 6
      const top = preferredTop + popupRect.height <= window.innerHeight
        ? preferredTop
        : Math.max(8, anchorRect.top - popupRect.height - 6)
      popup.style.left = `${left}px`
      popup.style.top = `${top}px`
    }

    function runAction(action) {
      if (!currentSelection || actionInProgress) {
        return
      }
      actionInProgress = true
      // A disabled focused button drops focus, which can return clipboard
      // handling to the workbench's previously focused file explorer.
      copyButton.setAttribute('aria-disabled', 'true')
      goToSourceButton.setAttribute('aria-disabled', 'true')
      status.textContent = action === 'copy-text' ? 'Copying PDF text…' : 'Finding source…'
      vscode.postMessage({
        type: 'latex-source-action',
        action,
        requestId: currentSelection.requestId,
        probes: currentSelection.probes,
        selectionText: currentSelection.selectionText,
        selectionContext: currentSelection.selectionContext,
        compiledSelection: currentSelection.compiledSelection,
        sourceKind: currentSelection.sourceKind || 'text'
      })
    }

    function activateButton(button, action, event) {
      // The selected text/probes were captured on mouseup. Explicitly focus the
      // button so the workbench knows this webview owns the clipboard action,
      // even when its last focused element was the file explorer.
      event.preventDefault()
      event.stopPropagation()
      button.focus({ preventScroll: true })
      runAction(action)
    }
    copyButton.addEventListener('click', event => activateButton(copyButton, 'copy', event))
    goToSourceButton.addEventListener('click', event => activateButton(goToSourceButton, 'go-to-source', event))

    document.addEventListener('keydown', event => {
      const isCopyShortcut = (event.metaKey || event.ctrlKey) &&
        !event.altKey && event.key.toLowerCase() === 'c'
      const target = event.target
      if (!isCopyShortcut || target.closest?.('input, textarea') || target.isContentEditable) {
        return
      }

      // Refresh the selection here as well as on mouseup so the shortcut also
      // works for selections created or adjusted entirely with the keyboard.
      showPopupForSelection()
      if (!currentSelection) {
        return
      }

      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat && !actionInProgress) {
        runAction(event.shiftKey ? 'copy-text' : 'copy')
      }
    }, { capture: true })

    // Native Edit > Copy and accessibility commands may dispatch a copy event
    // without a keyboard event. They must use the same source-copy action.
    document.addEventListener('copy', event => {
      const target = event.target
      if (target.closest?.('input, textarea') || target.isContentEditable) {
        return
      }
      showPopupForSelection()
      if (currentSelection) {
        event.preventDefault()
        event.stopImmediatePropagation()
        runAction('copy')
      }
    }, { capture: true })

    document.addEventListener('click', event => {
      if (!event.altKey || event.button !== 0 || popup.contains(event.target)) {
        return
      }
      const pageElement = event.target.closest?.('.page[data-page-number]')
      const probe = probeFor(pageElement, {
        left: event.clientX, right: event.clientX,
        top: event.clientY, bottom: event.clientY
      })
      if (!probe) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      hidePopup()
      requestCounter += 1
      currentSelection = {
        requestId: `latex-source-${Date.now()}-${requestCounter}`,
        probes: [probe],
        sourceKind: 'position'
      }
      copyButton.hidden = true
      popup.classList.add('visible')
      const popupRect = popup.getBoundingClientRect()
      popup.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - popupRect.width - 8))}px`
      popup.style.top = `${Math.max(8, Math.min(event.clientY + 6, window.innerHeight - popupRect.height - 8))}px`
      runAction('go-to-source')
    }, { capture: true })

    document.addEventListener('mouseup', event => {
      if (event.altKey || popup.contains(event.target)) {
        return
      }
      setTimeout(showPopupForSelection, 0)
    })
    document.addEventListener('mousedown', event => {
      if (!popup.contains(event.target) && !event.target.closest('.textLayer')) {
        hidePopup()
      }
    })

    function handleMessage(message) {
      if (!message || message.type !== 'latex-source-action-result' ||
          !currentSelection || message.requestId !== currentSelection.requestId) {
        return false
      }
      status.textContent = message.message || (message.ok ? 'Done' : 'Source unavailable')
      status.title = status.textContent
      status.classList.toggle('error', !message.ok)
      const rect = popup.getBoundingClientRect()
      popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8))}px`
      popup.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - rect.height - 8))}px`
      actionInProgress = false
      copyButton.setAttribute('aria-disabled', 'false')
      goToSourceButton.setAttribute('aria-disabled', 'false')
      return true
    }
    handleMessage.reset = hidePopup
    return handleMessage
  }

  // Holding Shift outlines every LaTeX block on the visible pages and
  // highlights the one under the pointer; Shift+click copies it, and
  // Shift+drag copies the source from one block to another. The extension
  // sends each block's PDF regions, file, and source offsets. Nothing shows
  // without Shift.
  function installSourceBlockCopy() {
    const layer = document.createElement('div')
    layer.id = 'latexBlockLayer'
    const status = document.createElement('span')
    status.id = 'latexBlockStatus'
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    document.body.append(layer, status)

    let regionsByPage = new Map()
    let blocksByFile = new Map()
    let shown = []
    let marked = []
    // While Shift+dragging: the blocks under the press and under the pointer.
    let drag = null
    let scrollFrame = 0
    let shift = false
    // Shift used with another key, as in Cmd+Shift+C, is not block mode.
    let suppressed = false
    let pointer = null
    let pending = null
    let swallowUntil = 0
    let statusTimer = 0
    let frame = 0
    let requestCounter = 0

    function clientRect(region, origin) {
      const pageView = PDFViewerApplication.pdfViewer.getPageView(region.page - 1)
      const view = pageView && pageView.pdfPage && pageView.pdfPage.view
      if (!view) {
        return null
      }
      const [x1, y1, x2, y2] = pageView.viewport.convertToViewportRectangle([
        view[0] + region.left, view[3] - region.top,
        view[0] + region.right, view[3] - region.bottom
      ])
      return {
        left: origin.left + Math.min(x1, x2),
        top: origin.top + Math.min(y1, y2),
        right: origin.left + Math.max(x1, x2),
        bottom: origin.top + Math.max(y1, y2)
      }
    }

    const area = rect => (rect.right - rect.left) * (rect.bottom - rect.top)
    const contains = (rect, x, y) =>
      x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom

    // The innermost block under the pointer.
    function regionAt(x, y) {
      let best = null
      for (const item of shown) {
        if (contains(item.rect, x, y) && (!best || area(item.rect) < area(best.rect))) {
          best = item
        }
      }
      return best
    }

    const encloses = (outer, inner) => outer.file === inner.file &&
      outer.start <= inner.start && inner.end <= outer.end

    // Each end of a drag takes the largest block that does not also contain
    // the other end: dragging from a formula in one paragraph to another
    // paragraph selects both paragraphs.
    function endpoint(own, other) {
      let best = own
      for (const block of blocksByFile.get(own.file) || []) {
        if (encloses(block, own) && !encloses(block, other) &&
            block.end - block.start > best.end - best.start) {
          best = block
        }
      }
      return best
    }

    function dragRange() {
      const { anchor, current } = drag
      if (anchor === current || anchor.file !== current.file) {
        return { first: anchor, last: current }
      }
      const ends = [endpoint(anchor, current), endpoint(current, anchor)]
        .sort((a, b) => a.start - b.start || b.end - a.end)
      return { first: ends[0], last: ends[1] }
    }

    // The shown regions to highlight: the block under the pointer, or the
    // outermost blocks inside a drag's range.
    function targets() {
      if (!drag) {
        const found = pointer && regionAt(pointer.x, pointer.y)
        return found ? [found] : []
      }
      const { first, last } = dragRange()
      if (first.file !== last.file) {
        return shown.filter(item => item.region.block === first || item.region.block === last)
      }
      const range = { file: first.file, start: first.start, end: Math.max(first.end, last.end) }
      const inside = shown.filter(item => encloses(range, item.region.block))
      return inside.filter(item => !inside.some(other =>
        other.region.block !== item.region.block && encloses(other.region.block, item.region.block)))
    }

    function highlight() {
      if (drag && pointer) {
        const found = regionAt(pointer.x, pointer.y)
        if (found) drag.current = found.region.block
      }
      const next = targets()
      for (const item of marked) {
        if (!next.includes(item)) item.element.classList.remove('current')
      }
      for (const item of next) item.element.classList.add('current')
      marked = next
    }

    // Scroll while a drag is held near the top or bottom of the viewer.
    function autoScroll() {
      scrollFrame = 0
      if (!drag || !pointer) return
      const container = document.getElementById('viewerContainer')
      const box = container.getBoundingClientRect()
      const edge = 32
      const distance = pointer.y < box.top + edge
        ? pointer.y - box.top - edge
        : Math.max(0, pointer.y - box.bottom + edge)
      if (!distance) return
      container.scrollTop += Math.max(-24, Math.min(24, distance / 2))
      scrollFrame = requestAnimationFrame(autoScroll)
    }

    function render() {
      frame = 0
      layer.replaceChildren()
      shown = []
      marked = []
      // A drag continues when Shift is released before the button.
      if ((!shift || suppressed) && !drag) {
        layer.classList.remove('visible')
        return
      }
      const viewer = document.getElementById('viewerContainer').getBoundingClientRect()
      Object.assign(layer.style, {
        left: `${viewer.left}px`,
        top: `${viewer.top}px`,
        width: `${viewer.width}px`,
        height: `${viewer.height}px`
      })
      for (const pageElement of document.querySelectorAll('.page[data-page-number]')) {
        const regions = regionsByPage.get(Number(pageElement.dataset.pageNumber))
        const pageRect = pageElement.getBoundingClientRect()
        if (!regions || pageRect.bottom < viewer.top || pageRect.top > viewer.bottom) {
          continue
        }
        const content = (pageElement.querySelector('.canvasWrapper') || pageElement).getBoundingClientRect()
        for (const region of regions) {
          const rect = clientRect(region, content)
          if (!rect || rect.bottom < viewer.top || rect.top > viewer.bottom) continue
          const element = document.createElement('div')
          element.className = 'latexBlockRegion'
          Object.assign(element.style, {
            left: `${rect.left - viewer.left}px`,
            top: `${rect.top - viewer.top}px`,
            width: `${rect.right - rect.left}px`,
            height: `${rect.bottom - rect.top}px`
          })
          layer.append(element)
          shown.push({ region, rect, element })
        }
      }
      layer.classList.add('visible')
      highlight()
    }

    function schedule() {
      if (!frame) {
        frame = requestAnimationFrame(render)
      }
    }

    function setShift(value) {
      if (!value) suppressed = false
      if (value === shift) return
      shift = value
      schedule()
    }

    document.addEventListener('keydown', event => {
      if (drag && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        drag = null
        schedule()
      } else if (event.key === 'Shift') {
        if (!event.target.closest?.('input, textarea')) setShift(true)
      } else if (shift && !suppressed) {
        suppressed = true
        schedule()
      }
    }, { capture: true })
    document.addEventListener('keyup', event => {
      if (event.key === 'Shift') setShift(false)
    }, { capture: true })
    window.addEventListener('blur', () => {
      drag = null
      setShift(false)
    })
    document.addEventListener('mousemove', event => {
      pointer = { x: event.clientX, y: event.clientY }
      if (drag && event.buttons === 0) {
        // The button was released outside the viewer.
        drag = null
        schedule()
      }
      // The webview receives no key events while it is not focused.
      if (event.shiftKey !== shift) setShift(event.shiftKey)
      else if ((shift && !suppressed) || drag) highlight()
      if (drag && !scrollFrame) scrollFrame = requestAnimationFrame(autoScroll)
    }, { passive: true })
    document.getElementById('viewerContainer').addEventListener('scroll', () => {
      if (shift || drag) schedule()
    }, { passive: true })
    PDFViewerApplication.initializedPromise.then(() => {
      for (const name of ['scalechanging', 'pagerendered', 'rotationchanging']) {
        PDFViewerApplication.eventBus.on(name, () => {
          if (shift || drag) schedule()
        })
      }
    })

    function showStatus(text, error, at) {
      clearTimeout(statusTimer)
      status.textContent = text
      status.title = text
      status.classList.toggle('error', error)
      status.classList.add('visible')
      status.style.left = `${Math.max(8, Math.min(at.x + 12, window.innerWidth - 8 - status.offsetWidth))}px`
      const preferredTop = at.y + 12
      const top = preferredTop + status.offsetHeight <= window.innerHeight - 8
        ? preferredTop
        : Math.max(8, at.y - 12 - status.offsetHeight)
      status.style.top = `${top}px`
      statusTimer = setTimeout(() => status.classList.remove('visible'), error ? 6000 : 1200)
    }

    function copy(first, last, at) {
      if (pending) return
      requestCounter += 1
      pending = { id: `source-block-${Date.now()}-${requestCounter}`, at }
      vscode.postMessage({
        type: 'copy-source-block',
        requestId: pending.id,
        blockId: first.id,
        toBlockId: last === first ? undefined : last.id
      })
    }

    // Shift+press on a block starts a drag instead of extending the text
    // selection. Releasing on the same block copies it; releasing elsewhere
    // copies the range.
    document.addEventListener('mousedown', event => {
      if (!event.shiftKey || event.button !== 0) return
      // A Tools menu item over a block keeps its own click.
      if (!event.target.closest?.('#viewerContainer')) return
      pointer = { x: event.clientX, y: event.clientY }
      if (!shift) {
        shift = true
        render()
      }
      const target = regionAt(event.clientX, event.clientY)
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      window.focus()
      drag = { anchor: target.region.block, current: target.region.block }
      highlight()
    }, { capture: true })
    document.addEventListener('mouseup', event => {
      if (!drag || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      // The click that follows must not reach the selection popup or PDF.js.
      swallowUntil = performance.now() + 1000
      pointer = { x: event.clientX, y: event.clientY }
      highlight()
      const { first, last } = dragRange()
      drag = null
      copy(first, last, { ...pointer })
      schedule()
    }, { capture: true })
    document.addEventListener('click', event => {
      if (performance.now() > swallowUntil) return
      event.preventDefault()
      event.stopPropagation()
      swallowUntil = 0
    }, { capture: true })

    function handleMessage(message) {
      if (message && message.type === 'source-blocks') {
        regionsByPage = new Map()
        blocksByFile = new Map()
        drag = null
        for (const block of message.blocks || []) {
          const blocks = blocksByFile.get(block.file) || []
          blocks.push(block)
          blocksByFile.set(block.file, blocks)
          for (const rect of block.rects) {
            const regions = regionsByPage.get(rect.page) || []
            regions.push({ ...rect, block })
            regionsByPage.set(rect.page, regions)
          }
        }
        pending = null
        schedule()
        return true
      }
      if (!message || message.type !== 'source-block-result' || message.requestId !== pending?.id) {
        return false
      }
      showStatus(message.message || '', !message.ok, pending.at)
      pending = null
      return true
    }
    // A refreshed PDF keeps its block regions until the extension sends
    // new ones for a rebuilt document.
    handleMessage.reset = () => {
      pending = null
      schedule()
    }
    return handleMessage
  }

  function installFreshnessStatus() {
    const status = document.createElement('span')
    status.id = 'pdfFreshnessStatus'
    status.hidden = true
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    document.getElementById('toolbarViewerRight').prepend(status)
    return message => {
      if (!message || message.type !== 'pdf-freshness') {
        return false
      }
      document.getElementById('recompile').hidden = !message.canRecompile
      const visible = message.stale || (message.state === 'unknown' && message.message)
      status.hidden = !visible
      status.textContent = visible ? (message.message || 'Recompile the document !') : ''
      status.title = message.detail || status.textContent
      return true
    }
  }

  function installDarkMode(config, getOverride, setOverride) {
    const button = document.getElementById('darkModeToggle')
    const label = button && button.querySelector('span')
    const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]')
    const mediaQuery = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)')
    let defaultMode = (config.defaults && config.defaults.darkMode) || 'off'
    let hostTheme = config.vscodeTheme || 'system'

    function resolveDefault() {
      if (defaultMode === 'on') return true
      if (defaultMode === 'off') return false
      if (hostTheme === 'dark') return true
      if (hostTheme === 'light') return false
      return Boolean(mediaQuery && mediaQuery.matches)
    }

    function isDark() {
      const override = getOverride()
      if (override === 'dark') return true
      if (override === 'light') return false
      return resolveDefault()
    }

    function apply() {
      const dark = isDark()
      document.documentElement.classList.toggle('pdf-dark-mode', dark)
      document.documentElement.classList.toggle('is-dark', dark)
      document.documentElement.classList.remove('is-light')
      if (colorSchemeMeta) {
        colorSchemeMeta.content = dark ? 'dark' : 'light dark'
      }
      if (button) {
        const actionLabel = dark ? 'Switch to light mode' : 'Switch to dark mode'
        button.setAttribute('aria-pressed', String(dark))
        button.setAttribute('aria-label', actionLabel)
        button.title = actionLabel
        if (label) {
          label.textContent = dark ? 'Light Mode' : 'Dark Mode'
        }
      }
    }

    function toggle() {
      const target = !isDark()
      const nextOverride = target === resolveDefault() ? null : (target ? 'dark' : 'light')
      setOverride(nextOverride)
      apply()
    }

    if (button) {
      button.addEventListener('click', toggle)
    }
    if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', apply)
    }
    apply()

    return function handleMessage(message) {
      if (!message) {
        return false
      }
      if (message.type === 'toggle-dark-mode') {
        toggle()
        return true
      }
      if (message.type === 'dark-mode-config') {
        const nextDefault = message.defaultMode === 'on' || message.defaultMode === 'auto'
          ? message.defaultMode
          : 'off'
        const defaultChanged = nextDefault !== defaultMode
        defaultMode = nextDefault
        if (message.vscodeTheme === 'dark' || message.vscodeTheme === 'light' || message.vscodeTheme === 'system') {
          hostTheme = message.vscodeTheme
        }
        if (defaultChanged) {
          setOverride(null)
        }
        apply()
        return true
      }
      return false
    }
  }

  // Glyphs turned by their own small amounts (see transformedGlyphs.js) are
  // drawn with snapped transforms, so Chrome can reuse their rasterizations.
  function installGlyphSnapping() {
    const proto = CanvasRenderingContext2D.prototype
    const fontPixels = new Map()
    function fontSize(ctx) {
      const font = ctx.font
      let size = fontPixels.get(font)
      if (size === undefined) {
        size = parseFloat(/([\d.]+)px/.exec(font)?.[1]) || 0
        fontPixels.set(font, size)
      }
      return size
    }
    for (const name of ['fillText', 'strokeText']) {
      const draw = proto[name]
      proto[name] = function (text, x, y) {
        const m = this.getTransform()
        const snapped = arguments.length === 3 &&
          PdfTransformedGlyphs.snapGlyphMatrix(m.a, m.b, m.c, m.d, fontSize(this))
        if (!snapped) {
          return draw.apply(this, arguments)
        }
        // The glyph's origin stays where it was.
        this.setTransform(...snapped, m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f)
        try {
          draw.call(this, text, 0, 0)
        } finally {
          this.setTransform(m)
        }
      }
    }
  }

  // A page of single turned glyphs gets one text item per run of glyphs on a
  // baseline. PDF.js offers no hook, so the page proxy's text stream, which
  // both the text layer and getTextContent read, is wrapped once the first
  // document loads.
  function installGlyphRunMerging() {
    let wrapped = false
    function wrap(pdfDocument) {
      if (wrapped) return
      wrapped = true
      pdfDocument.getPage(1).then(page => {
        wrapTextContent(Object.getPrototypeOf(page))
      }, () => {
        wrapped = false
      })
    }
    const load = PDFViewerApplication.load
    PDFViewerApplication.load = function (pdfDocument) {
      wrap(pdfDocument)
      return load.apply(this, arguments)
    }
    if (PDFViewerApplication.pdfDocument) wrap(PDFViewerApplication.pdfDocument)
  }

  function wrapTextContent(proto) {
    const streamTextContent = proto.streamTextContent
    proto.streamTextContent = function () {
      const reader = streamTextContent.apply(this, arguments).getReader()
      return new ReadableStream({
        async start(controller) {
          const content = { items: [], styles: Object.create(null), lang: null }
          try {
            for (;;) {
              const { value, done } = await reader.read()
              if (done) break
              content.lang ??= value.lang
              Object.assign(content.styles, value.styles)
              content.items.push(...value.items)
            }
            if (PdfTransformedGlyphs.isPerGlyphText(content.items)) {
              content.items = PdfTransformedGlyphs.mergeGlyphRuns(content.items)
            }
            controller.enqueue(content)
            controller.close()
          } catch (error) {
            try {
              controller.error(error)
            } catch {
              // The reader was cancelled.
            }
          }
        },
        cancel(reason) {
          return reader.cancel(reason)
        }
      })
    }
  }

  // Before PDF.js draws or loads anything.
  installGlyphSnapping()
  installGlyphRunMerging()

  window.addEventListener('load', async function () {
    const config = loadConfig()
    installTrackpadZoom()
    const handleLatexSourceMessage = installLatexSourceActions()
    const handleFreshnessMessage = installFreshnessStatus()
    const handleSourceBlockMessage = installSourceBlockCopy()
    // Pages stay upright. PDF.js rotates them on R and Shift+R, which are easy
    // to press by accident, for example while Shift outlines blocks.
    PDFViewerApplication.rotatePages = () => {}
    const persisted = vscode.getState && vscode.getState()
    let lastGoodViewState = persisted && persisted.resource === config.path &&
      persisted.view && Number.isInteger(persisted.view.pageNumber) &&
      persisted.view.pageNumber > 0 ? persisted.view : null
    let darkModeOverride = persisted && persisted.resource === config.path &&
      (persisted.darkModeOverride === 'dark' || persisted.darkModeOverride === 'light')
      ? persisted.darkModeOverride
      : null
    function saveWebviewState() {
      if (!vscode.setState) {
        return
      }
      const next = { resource: config.path }
      if (lastGoodViewState) {
        next.view = lastGoodViewState
      }
      if (darkModeOverride) {
        next.darkModeOverride = darkModeOverride
      }
      vscode.setState(next)
    }
    const handleDarkModeMessage = installDarkMode(
      config,
      () => darkModeOverride,
      value => {
        darkModeOverride = value
        saveWebviewState()
      }
    )
    let initialViewReady = false
    let initialLoadInProgress = true
    let persistTimer = 0
    PDFViewerApplicationOptions.set('cMapUrl', config.cMapUrl)
    PDFViewerApplicationOptions.set('standardFontDataUrl', config.standardFontDataUrl)
    PDFViewerApplicationOptions.set('workerSrc', config.workerSrc)
    PDFViewerApplicationOptions.set('sandboxBundleSrc', config.sandboxBundleSrc)
    const loadOpts = {
      useWorkerFetch: false,
      cMapUrl: config.cMapUrl,
      cMapPacked: true,
      standardFontDataUrl: config.standardFontDataUrl
    }
    const openDocument = url => {
      return PDFViewerApplication.open({
        url,
        originalUrl: config.path,
        ...loadOpts
      })
    }
    PDFViewerApplication.initializedPromise.then(async () => {
      const initialized = createViewerEventWaiter('documentinit')
      try {
        let loadingTask = PDFViewerApplication.pdfLoadingTask
        for (let attempt = 0; !loadingTask && attempt < 10; attempt++) {
          await Promise.resolve()
          loadingTask = PDFViewerApplication.pdfLoadingTask
        }
        if (loadingTask) {
          await loadingTask.promise
        } else {
          await openDocument(config.path)
        }
        if (!PDFViewerApplication.isInitialViewSet) {
          await initialized.promise
        }
        await PDFViewerApplication.pdfViewer.pagesPromise
        // Mixed-size documents can trigger PDF.js's second initial-view pass
        // after pagesPromise settles. Let that pass finish before restoring the
        // extension's persisted reading position.
        await nextPaint()
        // Undo a rotation saved by an earlier version or by PDF.js's own view
        // history.
        PDFViewerApplication.pdfViewer.pagesRotation = 0
        if (lastGoodViewState) {
          await restoreViewState(lastGoodViewState, PDFViewerApplication.pdfDocument.numPages)
        }
        initialViewReady = true
        persistViewState()
      } catch (error) {
        console.error('Unable to open PDF.', error)
      } finally {
        initialized.dispose()
        initialLoadInProgress = false
        if (reloadQueued) {
          reloadQueued = false
          reloadPdf()
        }
      }
      PDFViewerApplication.eventBus.on('updateviewarea', () => {
        clearTimeout(persistTimer)
        persistTimer = setTimeout(persistViewState, 100)
      })
      let adjustFindMatch = false
      const keepFindMatchVisible = () => {
        if (!adjustFindMatch) {
          return
        }
        requestAnimationFrame(() => {
          if (!adjustFindMatch) {
            return
          }
          const findbar = document.getElementById('findbar')
          const container = document.getElementById('viewerContainer')
          if (!findbar || !container || findbar.classList.contains('hidden')) {
            adjustFindMatch = false
            return
          }
          const match = container.querySelector('.textLayer .highlight.selected')
          if (!match) {
            return
          }
          adjustFindMatch = false
          const barRect = findbar.getBoundingClientRect()
          const matchRect = match.getBoundingClientRect()
          if (
            matchRect.width > 0 &&
            matchRect.height > 0 &&
            matchRect.left < barRect.right &&
            matchRect.right > barRect.left &&
            matchRect.bottom > barRect.top &&
            matchRect.top < barRect.bottom + 8
          ) {
            container.scrollTop -= barRect.bottom + 8 - matchRect.top
          }
        })
      }
      PDFViewerApplication.eventBus.on('updatefindcontrolstate', () => {
        adjustFindMatch = true
        keepFindMatchVisible()
      })
      PDFViewerApplication.eventBus.on('textlayerrendered', keepFindMatchVisible)
      const viewerContainerEl = document.getElementById('viewerContainer')
      if (viewerContainerEl) {
        viewerContainerEl.addEventListener('wheel', () => {
          adjustFindMatch = false
        }, { passive: true })
      }
    })

    let reloadInProgress = false
    let reloadQueued = false

    function createViewerEventWaiter(name, predicate) {
      let listener
      const dispose = () => {
        if (listener) {
          PDFViewerApplication.eventBus.off(name, listener)
          listener = null
        }
      }
      const promise = new Promise(resolve => {
        const handler = event => {
          if (predicate && !predicate(event)) {
            return
          }
          dispose()
          resolve(event)
        }
        listener = handler
        PDFViewerApplication.eventBus.on(name, handler)
      })
      return { promise, dispose }
    }

    function nextPaint() {
      return new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      })
    }

    function captureViewState() {
      const viewer = PDFViewerApplication.pdfViewer
      const container = document.getElementById('viewerContainer')
      if (!viewer || !PDFViewerApplication.pdfDocument || !viewer.pagesCount) {
        return lastGoodViewState
      }
      const pageNumber = viewer.currentPageNumber
      const pageView = viewer.getPageView(pageNumber - 1)
      const pageElement = pageView && pageView.div

      return {
        pageNumber,
        scaleValue: viewer.currentScaleValue,
        scrollMode: viewer.scrollMode,
        spreadMode: viewer.spreadMode,
        pageOffsetX: pageElement
          ? (container.scrollLeft - pageElement.offsetLeft) / Math.max(pageElement.clientWidth, 1)
          : 0,
        pageOffsetY: pageElement
          ? (container.scrollTop - pageElement.offsetTop) / Math.max(pageElement.clientHeight, 1)
          : 0
      }
    }

    function persistViewState() {
      if (!initialViewReady || reloadInProgress) {
        return
      }
      const state = captureViewState()
      if (state) {
        lastGoodViewState = state
        saveWebviewState()
      }
    }

    window.addEventListener('pagehide', persistViewState)

    async function restoreViewState(state, pageCount) {
      if (!state || !pageCount) {
        return
      }
      const viewer = PDFViewerApplication.pdfViewer
      const container = document.getElementById('viewerContainer')
      const pageNumber = Math.min(state.pageNumber, pageCount)

      viewer.scrollMode = state.scrollMode
      viewer.spreadMode = state.spreadMode
      viewer.pagesRotation = 0
      if (state.scaleValue) {
        // Unlike defaultZoomValue (a URL percentage), currentScaleValue uses
        // scale factors in both PDF.js 3 and 4: 1.25 means 125%.
        viewer.currentScaleValue = state.scaleValue
      }
      viewer.currentPageNumber = pageNumber

      await nextPaint()

      const pageView = viewer.getPageView(pageNumber - 1)
      const pageElement = pageView && pageView.div
      if (pageElement) {
        container.scrollLeft = pageElement.offsetLeft + state.pageOffsetX * pageElement.clientWidth
        container.scrollTop = pageElement.offsetTop + state.pageOffsetY * pageElement.clientHeight
      }
    }

    function cacheBustedUrl(url) {
      const separator = url.includes('?') ? '&' : '?'
      return `${url}${separator}pdfPreviewRefresh=${Date.now()}`
    }

    async function reloadPdf() {
      if (reloadInProgress || initialLoadInProgress) {
        reloadQueued = true
        return
      }

      reloadInProgress = true
      handleLatexSourceMessage.reset()
      handleSourceBlockMessage.reset()
      const refreshButton = document.getElementById('refresh')
      if (refreshButton) {
        refreshButton.disabled = true
      }

      let documentInitialized
      try {
        const state = captureViewState()
        if (state) {
          lastGoodViewState = state
        }
        const previousDocument = PDFViewerApplication.pdfDocument
        documentInitialized = createViewerEventWaiter('documentinit', event => {
          return event.source.pdfDocument && event.source.pdfDocument !== previousDocument
        })

        // open() closes and destroys the previous PDF loading task before loading
        // the cache-busted document, preventing workers and transports from leaking.
        await openDocument(cacheBustedUrl(config.path))
        const doc = PDFViewerApplication.pdfDocument
        await documentInitialized.promise

        if (PDFViewerApplication.pdfDocument !== doc) {
          return
        }
        await restoreViewState(state, doc.numPages)

        // PDF.js can run a second initial-view pass for mixed-size documents after
        // documentinit. Reapply once page initialization settles so it cannot win.
        const pagesPromise = PDFViewerApplication.pdfViewer.pagesPromise
        if (pagesPromise) {
          await pagesPromise.catch(() => {})
        }
        if (PDFViewerApplication.pdfDocument === doc) {
          await restoreViewState(state, doc.numPages)
          initialViewReady = true
        }
      } catch (error) {
        console.error('Unable to refresh PDF.', error)
      } finally {
        if (documentInitialized) {
          documentInitialized.dispose()
        }
        reloadInProgress = false
        persistViewState()
        if (refreshButton) {
          refreshButton.disabled = false
        }
        if (reloadQueued) {
          reloadQueued = false
          reloadPdf()
        }
      }
    }

    const recompileButton = document.getElementById('recompile')
    if (recompileButton) {
      recompileButton.addEventListener('click', () => {
        recompileButton.disabled = true
        vscode.postMessage({ type: 'recompile' })
      })
      window.addEventListener('message', event => {
        if (event.data && event.data.type === 'recompile-state') {
          recompileButton.disabled = !!event.data.pending
          recompileButton.setAttribute('aria-busy', String(!!event.data.pending))
          recompileButton.title = event.data.pending ? 'Starting compilation…' : 'Recompile saved sources'
        }
      })
    }

    const refreshButton = document.getElementById('refresh')
    if (refreshButton) {
      refreshButton.addEventListener('click', reloadPdf)
    }

    window.addEventListener('message', function (event) {
      if (event.data && event.data.type === 'reload') {
        reloadPdf()
      } else {
        handleDarkModeMessage(event.data) || handleFreshnessMessage(event.data) ||
          handleLatexSourceMessage(event.data) || handleSourceBlockMessage(event.data)
      }
    })
    vscode.postMessage({ type: 'webview-ready' })
  }, { once: true });

  window.onerror = function (message, _source, _lineno, _colno, error) {
    // Chromium reports benign ResizeObserver layout notifications (such as
    // PDF.js's findbar resize check) to window.onerror; never wipe the viewer.
    if (/^ResizeObserver loop\b/i.test(String(message || ''))) {
      return true
    }
    if (window.PDFViewerApplication && window.PDFViewerApplication.pdfDocument) {
      console.error('Unhandled viewer error.', error || message)
      return false
    }
    const msg = document.createElement('body')
    msg.innerText = 'An error occurred while loading the file. Please open it again.'
    document.body = msg
    return false
  }
}());
