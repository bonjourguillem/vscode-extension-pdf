"use strict";

(function () {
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
  window.addEventListener('load', async function () {
    const config = loadConfig()
    PDFViewerApplicationOptions.set('cMapUrl', config.cMapUrl)
    PDFViewerApplicationOptions.set('standardFontDataUrl', config.standardFontDataUrl)
    const loadOpts = {
      url:config.path,
      useWorkerFetch: false,
      cMapUrl: config.cMapUrl,
      cMapPacked: true,
      standardFontDataUrl: config.standardFontDataUrl
    }
    PDFViewerApplication.initializedPromise.then(() => {
      const defaults = config.defaults
      // PDF.js normally restores its sidebar state from the document metadata or
      // view history. This extension loads the document twice, so closing the
      // sidebar only after the first load is not reliable. Set PDF.js's own
      // initial-view preference before either load, so `false` always wins.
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
      
      // load() cannot be called before pdf.js is initialized
      // open() makes sure pdf.js is initialized before load()
      PDFViewerApplication.open(config.path).then(async function () {
        const doc = await pdfjsLib.getDocument(loadOpts).promise
        doc._pdfInfo.fingerprints = [config.path]
        PDFViewerApplication.load(doc)
      })
    })

    let reloadInProgress = false
    let reloadQueued = false

    function waitForViewerEvent(name) {
      return new Promise(resolve => {
        const listener = event => {
          PDFViewerApplication.eventBus.off(name, listener)
          resolve(event)
        }
        PDFViewerApplication.eventBus.on(name, listener)
      })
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

      try {
        const state = captureViewState()
        const reloadOptions = Object.assign({}, loadOpts, {
          url: cacheBustedUrl(config.path)
        })
        const doc = await pdfjsLib.getDocument(reloadOptions).promise

        // Keep a stable history identity even when the PDF's own fingerprint changes.
        doc._pdfInfo.fingerprints = [config.path]
        const pagesInitialized = waitForViewerEvent('pagesinit')
        PDFViewerApplication.load(doc)
        await pagesInitialized
        await restoreViewState(state, doc.numPages)
      } catch (error) {
        console.error('Unable to refresh PDF.', error)
      } finally {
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
      }
    })
  }, { once: true });

  window.onerror = function () {
    const msg = document.createElement('body')
    msg.innerText = 'An error occurred while loading the file. Please open it again.'
    document.body = msg
  }
}());
