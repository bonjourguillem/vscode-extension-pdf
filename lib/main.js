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
  function cursorTools(name) {
    if (name === 'hand') {
      return 1
    }
    return 0
  }
  function scrollMode(name) {
    switch (name) {
      case 'vertical':
        return 0
      case 'horizontal':
        return 1
      case 'wrapped':
        return 2
      default:
        return -1
    }
  }
  function spreadMode(name) {
    switch (name) {
      case 'none':
        return 0
      case 'odd':
        return 1
      case 'even':
        return 2
      default:
        return -1
    }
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
    const goToSourceButton = document.createElement('button')
    goToSourceButton.type = 'button'
    goToSourceButton.textContent = 'Go to source'
    const status = document.createElement('span')
    status.className = 'latexSourceActionsStatus'
    popup.append(copyButton, goToSourceButton, status)
    document.body.append(popup)

    let currentSelection = null
    let requestCounter = 0
    const maxSourceProbes = 128

    function hidePopup() {
      popup.classList.remove('visible')
      currentSelection = null
      status.textContent = ''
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

      requestCounter += 1
      currentSelection = {
        requestId: `latex-source-${Date.now()}-${requestCounter}`,
        probes,
        selectionText: selection.toString()
      }
      copyButton.disabled = false
      goToSourceButton.disabled = false
      status.textContent = ''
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
      if (!currentSelection) {
        return
      }
      copyButton.disabled = true
      goToSourceButton.disabled = true
      status.textContent = 'Finding source…'
      vscode.postMessage({
        type: 'latex-source-action',
        action,
        requestId: currentSelection.requestId,
        probes: currentSelection.probes,
        selectionText: currentSelection.selectionText
      })
    }

    copyButton.addEventListener('mousedown', event => event.preventDefault())
    goToSourceButton.addEventListener('mousedown', event => event.preventDefault())
    copyButton.addEventListener('click', () => runAction('copy'))
    goToSourceButton.addEventListener('click', () => runAction('go-to-source'))

    document.addEventListener('mouseup', event => {
      if (popup.contains(event.target)) {
        return
      }
      setTimeout(showPopupForSelection, 0)
    })
    document.addEventListener('mousedown', event => {
      if (!popup.contains(event.target) && !event.target.closest('.textLayer')) {
        hidePopup()
      }
    })

    return function handleMessage(message) {
      if (!message || message.type !== 'latex-source-action-result' ||
          !currentSelection || message.requestId !== currentSelection.requestId) {
        return false
      }
      status.textContent = message.message || (message.ok ? 'Done' : 'Source unavailable')
      status.classList.toggle('error', !message.ok)
      copyButton.disabled = false
      goToSourceButton.disabled = false
      return true
    }
  }

  window.addEventListener('load', async function () {
    const config = loadConfig()
    installTrackpadZoom()
    const handleLatexSourceMessage = installLatexSourceActions()
    PDFViewerApplicationOptions.set('cMapUrl', config.cMapUrl)
    PDFViewerApplicationOptions.set('standardFontDataUrl', config.standardFontDataUrl)
    const loadOpts = {
      useWorkerFetch: false,
      cMapUrl: config.cMapUrl,
      cMapPacked: true,
      standardFontDataUrl: config.standardFontDataUrl
    }
    const openDocument = url => {
      return PDFViewerApplication.open({
        url,
        originalUrl: config.path
      }, loadOpts)
    }
    PDFViewerApplication.initializedPromise.then(() => {
      const defaults = config.defaults
      // PDF.js normally restores its sidebar state from the document metadata or
      // view history. Set its initial-view preference before opening the document,
      // so `false` always wins.
      PDFViewerApplicationOptions.set('sidebarViewOnLoad', defaults.sidebar ? 1 : 0)
      const optsOnLoad = () => {
        PDFViewerApplication.pdfCursorTools.switchTool(cursorTools(defaults.cursor))
        PDFViewerApplication.pdfViewer.currentScaleValue = defaults.scale
        PDFViewerApplication.pdfViewer.scrollMode = scrollMode(defaults.scrollMode)
        PDFViewerApplication.pdfViewer.spreadMode = spreadMode(defaults.spreadMode)
        if (defaults.sidebar) {
          PDFViewerApplication.pdfSidebar.open()
        } else {
          PDFViewerApplication.pdfSidebar.close()
        }
        PDFViewerApplication.eventBus.off('documentloaded', optsOnLoad)
      }
      PDFViewerApplication.eventBus.on('documentloaded', optsOnLoad)
      openDocument(config.path).catch(error => {
        console.error('Unable to open PDF.', error)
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

    async function restoreViewState(state, pageCount) {
      const viewer = PDFViewerApplication.pdfViewer
      const container = document.getElementById('viewerContainer')
      const pageNumber = Math.min(state.pageNumber, pageCount)

      viewer.scrollMode = state.scrollMode
      viewer.spreadMode = state.spreadMode
      viewer.pagesRotation = state.rotation
      if (state.scaleValue) {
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
      if (reloadInProgress) {
        reloadQueued = true
        return
      }

      reloadInProgress = true
      const refreshButton = document.getElementById('refresh')
      if (refreshButton) {
        refreshButton.disabled = true
      }

      let documentInitialized
      try {
        const state = captureViewState()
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
        }
      } catch (error) {
        console.error('Unable to refresh PDF.', error)
      } finally {
        if (documentInitialized) {
          documentInitialized.dispose()
        }
        reloadInProgress = false
        if (refreshButton) {
          refreshButton.disabled = false
        }
        if (reloadQueued) {
          reloadQueued = false
          reloadPdf()
        }
      }
    }

    const refreshButton = document.getElementById('refresh')
    if (refreshButton) {
      refreshButton.addEventListener('click', reloadPdf)
    }

    window.addEventListener('message', function (event) {
      if (event.data && event.data.type === 'reload') {
        reloadPdf()
      } else {
        handleLatexSourceMessage(event.data)
      }
    })
  }, { once: true });

  window.onerror = function () {
    const msg = document.createElement('body')
    msg.innerText = 'An error occurred while loading the file. Please open it again.'
    document.body = msg
  }
}());
