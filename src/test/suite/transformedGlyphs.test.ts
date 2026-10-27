import * as assert from 'assert';

interface TextItem {
  str: string;
  dir: string;
  width: number;
  height: number;
  transform: number[];
  fontName: string;
  hasEOL: boolean;
}

interface MarkedContent {
  type: string;
  id?: string;
}

interface TransformedGlyphHelpers {
  snapGlyphMatrix(
    a: number,
    b: number,
    c: number,
    d: number,
    fontPixels: number,
  ): number[] | null;
  isPerGlyphText(items: (TextItem | MarkedContent)[]): boolean;
  mergeGlyphRuns(
    items: (TextItem | MarkedContent)[],
  ): (TextItem | MarkedContent)[];
}

// This file is loaded by the PDF webview as a plain browser script. Its small
// UMD wrapper also makes the logic directly testable here.
const helpers =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../../../lib/transformedGlyphs') as TransformedGlyphHelpers;

/** A PDF.js text item for one glyph of the given size, turned by angle. */
function glyph(
  str: string,
  x: number,
  y: number,
  options: { size?: number; angle?: number; width?: number } = {},
): TextItem {
  const size = options.size ?? 6.4;
  const angle = options.angle ?? 0.01;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    str,
    dir: 'ltr',
    width: options.width ?? 0.5 * size,
    height: size,
    transform: [size * cos, size * sin, -size * sin, size * cos, x, y],
    fontName: 'g_d0_f1',
    hasEOL: false,
  };
}

/** Glyphs for text from x on baseline y, 3.2 units each, with a word gap of
 * 1.4 units for each space and a small turn that varies along the line.
 */
function line(text: string, x: number, y: number): TextItem[] {
  const items: TextItem[] = [];
  for (const char of text) {
    if (char === ' ') {
      x += 1.4;
      continue;
    }
    items.push(glyph(char, x, y, { angle: 0.02 * Math.sin(x) }));
    x += 3.2;
  }
  return items;
}

function texts(items: (TextItem | MarkedContent)[]): string[] {
  return items.map((item) =>
    'str' in item ? item.str + (item.hasEOL ? '\n' : '') : `<${item.type}>`,
  );
}

suite('Transformed glyphs', () => {
  test('leaves axis-aligned glyphs to be drawn exactly', () => {
    assert.strictEqual(helpers.snapGlyphMatrix(2, 0, 0, 2, 16), null);
    assert.strictEqual(helpers.snapGlyphMatrix(0, 2, -2, 0, 16), null);
    assert.strictEqual(helpers.snapGlyphMatrix(0.01, 0.02, 0, 0, 0), null);
  });

  test('gives nearly equal turns and scales one transform', () => {
    const turned = (angle: number, scale: number): number[] | null =>
      helpers.snapGlyphMatrix(
        scale * Math.cos(angle),
        scale * Math.sin(angle),
        -scale * Math.sin(angle),
        scale * Math.cos(angle),
        16,
      );
    assert.deepStrictEqual(turned(0.0301, 1.001), turned(0.0302, 1.0015));
    assert.notDeepStrictEqual(turned(0.03, 1), turned(0.06, 1));
  });

  test('moves a point an em from the origin by under a pixel', () => {
    for (let index = 1; index <= 500; index++) {
      const angle = Math.sin(index) * 0.05;
      const scale = 0.5 + (index % 37) / 10;
      const fontPixels = 8 + (index % 13) * 4;
      const a = scale * Math.cos(angle);
      const b = scale * Math.sin(angle);
      const snapped = helpers.snapGlyphMatrix(a, b, -b, a, fontPixels);
      assert.ok(snapped);
      const [a2, b2, c2, d2] = snapped;
      for (const [x, y] of [
        [fontPixels, 0],
        [0, fontPixels],
        [fontPixels, fontPixels],
      ]) {
        const dx = (a2 - a) * x + (c2 + b) * y;
        const dy = (b2 - b) * x + (d2 - a) * y;
        assert.ok(Math.hypot(dx, dy) <= 0.75, `${index}: ${dx}, ${dy}`);
      }
    }
  });

  test('recognises pages of single turned glyphs only', () => {
    const glyphs = line('handwritten notes on a page '.repeat(10), 10, 500);
    assert.ok(helpers.isPerGlyphText(glyphs));
    const upright = glyphs.map((item) => glyph(item.str, 0, 0, { angle: 0 }));
    assert.ok(!helpers.isPerGlyphText(upright));
    const words = glyphs.map((item) => ({ ...item, str: 'word' }));
    assert.ok(!helpers.isPerGlyphText(words));
    assert.ok(!helpers.isPerGlyphText(glyphs.slice(0, 100)));
  });

  test('joins glyphs into words and lines and drops spurious spaces', () => {
    const first = line('Shannon model.', 14, 560);
    const second = line('Secrecy only', 14, 552);
    // PDF.js puts spaces and line ends between single glyphs at random.
    const spurious = { ...glyph(' ', 20, 560), height: 0, width: 9 };
    const eol = { ...glyph('', 30, 560), width: 0, hasEOL: true };
    const merged = helpers.mergeGlyphRuns([
      first[0],
      spurious,
      ...first.slice(1, 4),
      eol,
      ...first.slice(4),
      ...second,
    ]);
    assert.deepStrictEqual(texts(merged), ['Shannon model.\n', 'Secrecy only']);
    const run = merged[0] as TextItem;
    const last = first[first.length - 1];
    assert.ok(Math.abs(run.transform[4] - 14) < 0.1);
    assert.ok(Math.abs(run.transform[5] - 560) < 0.1);
    assert.ok(
      Math.abs(run.width - (last.transform[4] + last.width - 14)) < 0.1,
    );
    assert.ok(Math.abs(run.height - 6.4) < 0.01);
  });

  test('keeps a subscript on its line', () => {
    const merged = helpers.mergeGlyphRuns([
      ...line('deterministic C', 14, 560),
      glyph('K', 60.2, 558.4, { size: 4.75, width: 2.9 }),
      ...line(', D', 63.1, 560),
    ]);
    assert.deepStrictEqual(texts(merged), ['deterministic C', 'K', ', D']);
  });

  test('keeps marked content and the order of runs', () => {
    const merged = helpers.mergeGlyphRuns([
      { type: 'beginMarkedContent', id: 'p1' },
      ...line('one', 10, 100),
      { type: 'endMarkedContent' },
      ...line('two', 10, 90),
    ]);
    assert.deepStrictEqual(texts(merged), [
      '<beginMarkedContent>',
      'one',
      '<endMarkedContent>',
      'two',
    ]);
  });
});
