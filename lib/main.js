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
      if (event.altKey || event.button === 2 || popup.contains(event.target)) {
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

  // A copy button beside the LaTeX block under the pointer. The extension
  // sends each block's PDF regions. The innermost block is outlined once the
  // pointer rests on it, so moving the pointer while reading shows nothing.
  // Right-clicking a block copies it directly.
  function installSourceBlockButtons() {
    const restDelay = 350
    const outline = document.createElement('div')
    outline.id = 'latexBlockOutline'
    const button = document.createElement('button')
    button.id = 'latexBlockCopy'
    button.type = 'button'
    button.setAttribute('aria-label', 'Copy LaTeX block')
    const status = document.createElement('span')
    status.id = 'latexBlockStatus'
    status.setAttribute('role', 'status')
    status.setAttribute('aria-live', 'polite')
    document.body.append(outline, button, status)

    let regionsByPage = new Map()
    let active = null
    let pointer = null
    let pending = null
    let restTimer = 0
    let hideTimer = 0
    let resetTimer = 0
    let frame = 0
    let requestCounter = 0

    function clientRect(region) {
      const pageView = PDFViewerApplication.pdfViewer.getPageView(region.page - 1)
      const view = pageView && pageView.pdfPage && pageView.pdfPage.view
      if (!view) {
        return null
      }
      const content = pageView.div.querySelector('.canvasWrapper') || pageView.div
      const box = content.getBoundingClientRect()
      const [x1, y1, x2, y2] = pageView.viewport.convertToViewportRectangle([
        view[0] + region.left, view[3] - region.top,
        view[0] + region.right, view[3] - region.bottom
      ])
      return {
        left: box.left + Math.min(x1, x2),
        top: box.top + Math.min(y1, y2),
        right: box.left + Math.max(x1, x2),
        bottom: box.top + Math.max(y1, y2)
      }
    }

    const contains = (rect, x, y, margin = 0) => rect &&
      x >= rect.left - margin && x <= rect.right + margin &&
      y >= rect.top - margin && y <= rect.bottom + margin
    const area = rect => (rect.right - rect.left) * (rect.bottom - rect.top)

    function regionAt(x, y) {
      const pageElement = document.elementFromPoint(x, y)?.closest?.('.page[data-page-number]')
      let best = null
      for (const region of regionsByPage.get(Number(pageElement?.dataset.pageNumber)) || []) {
        const rect = clientRect(region)
        if (contains(rect, x, y) && (!best || area(rect) < area(best.rect))) {
          best = { region, rect }
        }
      }
      return best
    }

    // Keep the shown block while the pointer travels to its button, even
    // across an enclosing block; switch only to a smaller nested block.
    function targetAt(x, y) {
      const found = regionAt(x, y)
      const current = active && { region: active.region, rect: clientRect(active.region) }
      const inActive = current && current.rect && (contains(current.rect, x, y, 6) ||
        contains(button.getBoundingClientRect(), x, y, 6))
      return inActive && !(found && found.region !== current.region &&
        area(found.rect) < area(current.rect)) ? current : found
    }

    function hide() {
      clearTimeout(hideTimer)
      clearTimeout(restTimer)
      active = null
      outline.classList.remove('visible')
      button.classList.remove('visible')
      if (!pending) {
        status.classList.remove('visible', 'error')
      }
    }

    function place(target) {
      active = target
      const { rect } = target
      const viewer = document.getElementById('viewerContainer').getBoundingClientRect()
      Object.assign(outline.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.right - rect.left}px`,
        height: `${rect.bottom - rect.top}px`
      })
      // Keep the button visible beside tall blocks scrolled partly out of view.
      const size = button.offsetWidth || 20
      const left = Math.max(viewer.left + 4, Math.min(rect.right + 6, viewer.right - size - 4))
      const top = Math.max(viewer.top + 4, Math.min(rect.top, rect.bottom - size, viewer.bottom - size - 4))
      button.style.left = `${left}px`
      button.style.top = `${top}px`
      button.title = `Copy LaTeX source (or right-click the block): ${target.region.block.label}`
      outline.classList.add('visible')
      button.classList.add('visible')
    }

    function update() {
      frame = 0
      if (!pointer || pointer.buttons || pointer.scrolled) {
        if (!pending) hide()
        return
      }
      const target = targetAt(pointer.x, pointer.y)
      if (!target || !target.rect) {
        clearTimeout(restTimer)
        if (active && !pending) {
          clearTimeout(hideTimer)
          hideTimer = setTimeout(hide, 250)
        }
        return
      }
      clearTimeout(hideTimer)
      if (active) {
        place(target)
        return
      }
      clearTimeout(restTimer)
      restTimer = setTimeout(() => {
        const rested = pointer && !pointer.buttons && !pointer.scrolled &&
          regionAt(pointer.x, pointer.y)
        if (rested) place(rested)
      }, restDelay)
    }

    function schedule() {
      if (!frame) {
        frame = requestAnimationFrame(update)
      }
    }

    // Scrolling and zooming hide the outline until the pointer moves again,
    // so blocks passing under a resting pointer do not flash while reading.
    function pause() {
      if (pointer) pointer.scrolled = true
      if (!pending) hide()
    }

    document.addEventListener('mousemove', event => {
      pointer = { x: event.clientX, y: event.clientY, buttons: event.buttons }
      schedule()
    }, { passive: true })
    document.addEventListener('mouseleave', () => {
      pointer = null
      if (!pending) hide()
    })
    document.getElementById('viewerContainer').addEventListener('scroll', pause, { passive: true })
    PDFViewerApplication.initializedPromise.then(() => {
      PDFViewerApplication.eventBus.on('scalechanging', pause)
    })

    function copy(target, anchor) {
      if (pending) {
        return
      }
      requestCounter += 1
      pending = `source-block-${Date.now()}-${requestCounter}`
      clearTimeout(resetTimer)
      status.classList.remove('visible', 'error')
      if (anchor) {
        status.style.left = `${anchor.x + 10}px`
        status.style.top = `${anchor.y + 10}px`
        status.style.right = 'auto'
      } else {
        const rect = button.getBoundingClientRect()
        status.style.left = 'auto'
        status.style.top = `${rect.bottom + 4}px`
        status.style.right = `${Math.max(4, window.innerWidth - rect.right)}px`
        button.classList.add('busy')
      }
      vscode.postMessage({ type: 'copy-source-block', requestId: pending, blockId: target.region.block.id })
    }

    button.addEventListener('mousedown', event => event.preventDefault())
    button.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      if (active) {
        button.focus({ preventScroll: true })
        copy(active)
      }
    })
    // On macOS a right-click on text first selects the word under it.
    document.addEventListener('mousedown', event => {
      if (event.button === 2 && targetAt(event.clientX, event.clientY)?.rect) {
        event.preventDefault()
      }
    }, { capture: true })
    document.addEventListener('contextmenu', event => {
      const target = targetAt(event.clientX, event.clientY)
      if (!target || !target.rect || event.target.closest?.('input, textarea')) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      // Show which block was copied.
      place(target)
      copy(target, { x: event.clientX, y: event.clientY })
    }, { capture: true })

    function handleMessage(message) {
      if (message && message.type === 'source-blocks') {
        regionsByPage = new Map()
        for (const block of message.blocks || []) {
          for (const rect of block.rects) {
            const regions = regionsByPage.get(rect.page) || []
            regions.push({ ...rect, block })
            regionsByPage.set(rect.page, regions)
          }
        }
        handleMessage.reset()
        return true
      }
      if (!message || message.type !== 'source-block-result' || message.requestId !== pending) {
        return false
      }
      pending = null
      button.classList.remove('busy')
      button.classList.toggle('copied', !!message.ok)
      status.textContent = message.message || ''
      status.title = status.textContent
      status.classList.toggle('error', !message.ok)
      status.classList.add('visible')
      clearTimeout(resetTimer)
      resetTimer = setTimeout(() => {
        button.classList.remove('copied')
        status.classList.remove('visible')
      }, message.ok ? 1200 : 6000)
      return true
    }
    // A refreshed PDF keeps its block regions until the extension sends
    // new ones for a rebuilt document.
    handleMessage.reset = () => {
      pending = null
      button.classList.remove('busy', 'copied')
      hide()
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

  window.addEventListener('load', async function () {
    const config = loadConfig()
    installTrackpadZoom()
    const handleLatexSourceMessage = installLatexSourceActions()
    const handleFreshnessMessage = installFreshnessStatus()
    const handleSourceBlockMessage = installSourceBlockButtons()
    const persisted = vscode.getState && vscode.getState()
    let lastGoodViewState = persisted && persisted.resource === config.path &&
      persisted.view && Number.isInteger(persisted.view.pageNumber) &&
      persisted.view.pageNumber > 0 ? persisted.view : null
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
        rotation: viewer.pagesRotation,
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
        if (vscode.setState) {
          vscode.setState({ resource: config.path, view: state })
        }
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
      viewer.pagesRotation = state.rotation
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
        handleFreshnessMessage(event.data) || handleLatexSourceMessage(event.data) ||
          handleSourceBlockMessage(event.data)
      }
    })
    vscode.postMessage({ type: 'webview-ready' })
  }, { once: true });

  window.onerror = function () {
    const msg = document.createElement('body')
    msg.innerText = 'An error occurred while loading the file. Please open it again.'
    document.body = msg
  }
}());
