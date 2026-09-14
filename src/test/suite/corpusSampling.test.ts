import * as assert from 'assert';

interface Item {
  str: string;
  width: number;
  transform: number[];
  fontName: string;
  hasEOL?: boolean;
}
interface Sample {
  kind: string;
  text: string;
  probes: { page: number; x: number; y: number }[];
}
const helpers =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../../../scripts/pdf-corpus-samples.cjs') as {
    samplesFor(
      items: Item[],
      page: number,
      height: number,
      width: number,
      styles: Record<string, { ascent: number }>,
    ): Sample[];
  };
const item = (str: string, x: number, y: number, width = 10): Item => ({
  str,
  width,
  transform: [10, 0, 0, 10, x, y],
  fontName: 'font',
});
suite('Whole-PDF audit sampling', () => {
  test('retains zero-width negation overlays exactly once in page and line samples', () => {
    const samples = helpers.samplesFor(
      [
        item('A', 10, 100),
        item('\u0338', 20, 100, 0),
        item('=', 20, 100),
        item('B', 30, 100),
      ],
      1,
      200,
      200,
      { font: { ascent: 0.8 } },
    );
    const page = samples.find((sample) => sample.kind === 'page');
    assert.strictEqual(page?.text.replace(/\s/gu, ''), 'A\u0338=B');
    const lines = samples
      .filter((sample) => sample.kind === 'line')
      .map((sample) => sample.text)
      .join('');
    assert.strictEqual(lines.replace(/\s/gu, ''), 'A\u0338=B');
  });
  test('preserves PDF text order and empty-item line breaks', () => {
    const samples = helpers.samplesFor(
      [
        item('mix-', 10, 100),
        { ...item('', 10, 100, 0), hasEOL: true },
        item('ture', 10, 80),
      ],
      1,
      200,
      200,
      { font: { ascent: 0.8 } },
    );
    assert.ok(
      samples
        .find((sample) => sample.kind === 'page')
        ?.text.includes('mix-\nture'),
    );
  });
});
