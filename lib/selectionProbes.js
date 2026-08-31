(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) {
    module.exports = api
  }
  root.PdfSelectionProbes = api
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function intersectionArea(left, right) {
    const width = Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left))
    const height = Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top))
    return width * height
  }

  function pageForRect(rect, pages) {
    let bestPage = null
    let bestArea = 0
    for (const page of pages) {
      const area = intersectionArea(rect, page.rect)
      if (area > bestArea) {
        bestArea = area
        bestPage = page
      }
    }
    return bestPage
  }

  function sameVisualLine(line, rect) {
    const overlap = Math.max(0, Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top))
    const lineHeight = Math.max(1, line.bottom - line.top)
    const rectHeight = Math.max(1, rect.bottom - rect.top)
    const centerDistance = Math.abs(
      (line.top + line.bottom) / 2 - (rect.top + rect.bottom) / 2
    )
    return overlap >= Math.min(lineHeight, rectHeight) * 0.25 ||
      centerDistance <= Math.max(2, Math.min(lineHeight, rectHeight) * 0.45)
  }

  function mergeRect(line, rect) {
    line.left = Math.min(line.left, rect.left)
    line.right = Math.max(line.right, rect.right)
    line.top = Math.min(line.top, rect.top)
    line.bottom = Math.max(line.bottom, rect.bottom)
    line.width = line.right - line.left
    line.height = line.bottom - line.top
  }

  function groupSelectionRects(rects, pages) {
    const lines = []
    for (const rect of rects) {
      const page = pageForRect(rect, pages)
      if (!page) {
        continue
      }
      const previous = lines[lines.length - 1]
      if (previous && previous.page === page && sameVisualLine(previous, rect)) {
        mergeRect(previous, rect)
        continue
      }
      lines.push({
        page,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top
      })
    }
    return lines
  }

  function sampleEvenly(values, limit) {
    if (values.length <= limit) {
      return values.slice()
    }
    if (limit <= 1) {
      return values.length === 0 ? [] : [values[0]]
    }
    const sampled = []
    let previousIndex = -1
    for (let index = 0; index < limit; index += 1) {
      const sourceIndex = Math.round(index * (values.length - 1) / (limit - 1))
      if (sourceIndex !== previousIndex) {
        sampled.push(values[sourceIndex])
        previousIndex = sourceIndex
      }
    }
    return sampled
  }

  return { groupSelectionRects, sampleEvenly }
}))
