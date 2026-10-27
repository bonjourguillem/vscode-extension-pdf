(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) {
    module.exports = api
  }
  root.PdfTransformedGlyphs = api
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Some PDFs turn and scale every glyph by its own small amount, such as
  // LaTeX documents styled as handwriting. Chrome caches a rasterized glyph per
  // font, size and exact transform, so such a page misses the cache on every
  // glyph and each zoom redraws thousands of glyphs from their outlines. PDF.js
  // also gives each of those glyphs its own text item, so the text layer holds
  // one span per glyph, with spurious spaces between them.

  // Rounding the rotation, the scale or the shape of a glyph's transform moves
  // a point an em from its origin by at most this many device pixels.
  const SNAP_TOLERANCE = 0.25

  /** The transform to draw a glyph with instead of a b c d: its rotation,
   * scale, shear and aspect ratio rounded to steps small enough for an em of
   * fontPixels, so glyphs with nearly equal transforms share one. Axis-aligned
   * glyphs return null and are drawn exactly as before.
   */
  function snapGlyphMatrix(a, b, c, d, fontPixels) {
    const scale = Math.hypot(a, b)
    if ((b === 0 && c === 0) || (a === 0 && d === 0) || !(scale * fontPixels > 0)) {
      return null
    }
    const cos = a / scale
    const sin = b / scale
    const shear = (cos * c + sin * d) / scale
    const ratio = (cos * d - sin * c) / scale
    // Powers of two keep the steps equal for glyphs of nearly equal size.
    const step = 2 ** Math.floor(Math.log2(2 * SNAP_TOLERANCE / (scale * fontPixels)))
    const round = value => Math.round(value / step) * step
    const angle = round(Math.atan2(b, a))
    const k = Math.exp(round(Math.log(scale)))
    const kShear = k * round(shear)
    const kRatio = k * round(ratio)
    const kCos = k * Math.cos(angle)
    const kSin = k * Math.sin(angle)
    return [kCos, kSin, kShear * Math.cos(angle) - kRatio * Math.sin(angle),
      kShear * Math.sin(angle) + kRatio * Math.cos(angle)]
  }

  // In ems of a run's size: the largest offset from its baseline and the gaps
  // along it that continue the run, the gap that separates words, and the
  // largest offset of a subscript or superscript on the same line.
  const MAX_BASELINE_OFFSET = 0.15
  const MIN_GAP = -0.3
  const MAX_GAP = 1
  const WORD_GAP = 0.12
  const MAX_LINE_OFFSET = 0.7
  const MAX_SIZE_RATIO = 1.18
  // The sine of the largest angle between a glyph and the run it joins.
  const MAX_TURN = 0.1
  // Runs at least this many ems long take their direction from the glyph
  // positions rather than from the glyphs' own turns.
  const FITTED_RUN_LENGTH = 8

  function isText(item) {
    return item.str !== undefined && item.str.trim() !== ''
  }

  function isRotated(item) {
    return item.transform[1] !== 0 || item.transform[2] !== 0
  }

  /** Whether a page's text items are mostly single glyphs, each turned. */
  function isPerGlyphText(items) {
    let glyphs = 0
    let characters = 0
    let rotated = 0
    for (const item of items) {
      if (isText(item)) {
        glyphs += 1
        characters += item.str.length
        if (isRotated(item)) rotated += 1
      }
    }
    return glyphs >= 200 && characters < 1.5 * glyphs && rotated >= 0.5 * glyphs
  }

  function direction(item) {
    const [a, b] = item.transform
    const size = Math.hypot(a, b)
    return { x: a / size, y: b / size, size }
  }

  function endOf(item) {
    const own = direction(item)
    return {
      x: item.transform[4] + item.width * own.x,
      y: item.transform[5] + item.width * own.y
    }
  }

  function startRun(item) {
    const own = direction(item)
    return {
      items: [item],
      str: item.str,
      size: own.size,
      along: own,
      end: endOf(item),
      eol: false
    }
  }

  /** Where item starts relative to the end of run, in ems along and across
   * the run's first glyph, and whether it is written the same way.
   */
  function measure(run, item) {
    const own = direction(item)
    const { x, y } = run.along
    const dx = item.transform[4] - run.end.x
    const dy = item.transform[5] - run.end.y
    const ratio = own.size / run.size
    return {
      gap: (dx * x + dy * y) / run.size,
      offset: (dy * x - dx * y) / run.size,
      aligned: item.dir === run.items[0].dir && Math.abs(own.x * y - own.y * x) <= MAX_TURN,
      sameSize: ratio <= MAX_SIZE_RATIO && ratio >= 1 / MAX_SIZE_RATIO
    }
  }

  function continuesRun({ gap, offset, aligned, sameSize }) {
    return aligned && sameSize && gap >= MIN_GAP && gap <= MAX_GAP &&
      Math.abs(offset) <= MAX_BASELINE_OFFSET
  }

  function extendRun(run, item, gap) {
    if (gap > WORD_GAP && !run.str.endsWith(' ') && !item.str.startsWith(' ')) {
      run.str += ' '
    }
    run.str += item.str
    run.items.push(item)
    run.end = endOf(item)
  }

  /** Close run before the next item: a space reaching that item if it
   * follows on the same line after a word gap, or a line end if it does not
   * follow on the same line.
   */
  function endRun(run, { gap, offset, aligned }) {
    if (!aligned || gap < MIN_GAP || Math.abs(offset) > MAX_LINE_OFFSET) {
      run.eol = true
    } else if (gap > WORD_GAP && !run.str.endsWith(' ')) {
      run.str += ' '
      run.end = {
        x: run.end.x + gap * run.size * run.along.x,
        y: run.end.y + gap * run.size * run.along.y
      }
    }
  }

  /** One text item for the run: its baseline is fitted through the glyph
   * origins, and its width reaches the end of the run.
   */
  function finishRun(run) {
    const { items } = run
    const first = items[0]
    let x = 0
    let y = 0
    let size = 0
    for (const item of items) {
      const own = direction(item)
      x += own.x
      y += own.y
      size += own.size
    }
    size /= items.length
    let norm = Math.hypot(x, y)
    let ux = x / norm
    let uy = y / norm
    const [x0, y0] = [first.transform[4], first.transform[5]]
    const along = item => (item.transform[4] - x0) * ux + (item.transform[5] - y0) * uy
    const across = item => (item.transform[5] - y0) * ux - (item.transform[4] - x0) * uy
    const last = items[items.length - 1]
    if ((along(last) + last.width) / size >= FITTED_RUN_LENGTH) {
      // Least squares through the origins, relative to the mean turn.
      let sp = 0
      let sq = 0
      for (const item of items) {
        sp += along(item)
        sq += across(item)
      }
      const mp = sp / items.length
      const mq = sq / items.length
      let spp = 0
      let spq = 0
      for (const item of items) {
        spp += (along(item) - mp) ** 2
        spq += (along(item) - mp) * (across(item) - mq)
      }
      if (spp > 0) {
        const slope = spq / spp
        norm = Math.hypot(1, slope)
        ;[ux, uy] = [(ux - slope * uy) / norm, (uy + slope * ux) / norm]
      }
    }
    let offset = 0
    for (const item of items) offset += across(item)
    offset /= items.length
    const left = x0 - offset * uy
    const bottom = y0 + offset * ux
    return {
      str: run.str,
      dir: first.dir,
      width: (run.end.x - left) * ux + (run.end.y - bottom) * uy,
      height: size,
      transform: items.length === 1
        ? first.transform
        : [size * ux, size * uy, -size * uy, size * ux, left, bottom],
      fontName: first.fontName,
      hasEOL: run.eol
    }
  }

  /** Join consecutive glyph items that continue one baseline into one item
   * per run. PDF.js's spaces and line ends between single glyphs are
   * unreliable, so they are dropped and derived from the glyph positions:
   * a space at a word gap, a line end before a glyph that does not follow on
   * the same line. Marked content and glyphs of no size stay as they are.
   */
  function mergeGlyphRuns(items) {
    const merged = []
    let run = null
    for (const item of items) {
      if (item.str !== undefined && !isText(item)) continue
      if (item.str === undefined || !(direction(item).size > 0)) {
        if (run) merged.push(finishRun(run))
        run = null
        merged.push(item)
        continue
      }
      if (run) {
        const next = measure(run, item)
        if (continuesRun(next)) {
          extendRun(run, item, next.gap)
          continue
        }
        endRun(run, next)
        merged.push(finishRun(run))
      }
      run = startRun(item)
    }
    if (run) merged.push(finishRun(run))
    return merged
  }

  return { snapGlyphMatrix, isPerGlyphText, mergeGlyphRuns }
}))
