import * as assert from 'assert';

interface Rectangle {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface PageRectangle {
  page: number;
  rect: Rectangle;
}

interface SelectionLine extends Rectangle {
  page: PageRectangle;
  width: number;
  height: number;
}

interface SelectionProbeHelpers {
  groupSelectionRects(
    rects: Rectangle[],
    pages: PageRectangle[],
  ): SelectionLine[];
  sampleEvenly<T>(values: T[], limit: number): T[];
}

// This file is loaded by the PDF webview as a plain browser script. Its small
// UMD wrapper also makes the geometry logic directly testable here.
const helpers =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../../../lib/selectionProbes') as SelectionProbeHelpers;

suite('PDF selection line probes', () => {
  test('merges fragments on one visual line and keeps pages separate', () => {
    const firstPage = {
      page: 1,
      rect: { left: 0, right: 600, top: 0, bottom: 800 },
    };
    const secondPage = {
      page: 2,
      rect: { left: 0, right: 600, top: 820, bottom: 1620 },
    };
    const lines = helpers.groupSelectionRects(
      [
        { left: 50, right: 120, top: 100, bottom: 112 },
        { left: 122, right: 210, top: 101, bottom: 113 },
        { left: 50, right: 180, top: 128, bottom: 140 },
        { left: 50, right: 190, top: 900, bottom: 912 },
      ],
      [firstPage, secondPage],
    );

    assert.strictEqual(lines.length, 3);
    assert.strictEqual(lines[0].page, firstPage);
    assert.strictEqual(lines[0].left, 50);
    assert.strictEqual(lines[0].right, 210);
    assert.strictEqual(lines[1].top, 128);
    assert.strictEqual(lines[2].page, secondPage);
  });

  test('samples oversized selections while retaining endpoints', () => {
    assert.deepStrictEqual(helpers.sampleEvenly([0, 1, 2, 3, 4], 3), [0, 2, 4]);
  });
});
