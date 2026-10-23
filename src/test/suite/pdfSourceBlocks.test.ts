import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { locatePdfSourceBlocks } from '../../pdfSourceBlocks';

const unit = 65_781.76;
const scaled = (value: number): number => Math.round(value * unit);
const box = (
  kind: string,
  line: number,
  [x, y, width, height, depth]: number[],
): string =>
  `${kind}1,${line}:${scaled(x)},${scaled(y)}:${scaled(width)},${scaled(height)},${scaled(depth)}`;
const point = (kind: string, line: number, x: number, y: number): string =>
  `${kind}1,${line}:${scaled(x)},${scaled(y)}`;

suite('PDF source block regions', () => {
  let root: string;

  setup(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'blocks-')));
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function locate(source: string, records: string[]): unknown[] {
    const sourcePath = path.join(root, 'main.tex');
    fs.writeFileSync(sourcePath, source);
    fs.writeFileSync(path.join(root, 'main.pdf'), '%PDF-1.4\n');
    fs.writeFileSync(
      path.join(root, 'main.synctex'),
      ['SyncTeX Version:1', `Input:1:${sourcePath}`, ...records, ''].join('\n'),
    );
    return locatePdfSourceBlocks(path.join(root, 'main.pdf'), [root]).map(
      (block) => [block.name, block.displayPath, block.rects],
    );
  }

  test('uses only content that comes from the block', () => {
    const source = [
      'The paragraph before the display, which ends',
      'on this line with $y$.',
      '\\[',
      '  a+b',
      '\\]',
      'After.',
    ].join('\n');
    const records = [
      '{1',
      // The page is shipped out while line 4 is read.
      box('[', 4, [0, 0, 595, 842, 0]),
      box('[', 4, [72, 72, 450, 700, 0]),
      // TeX ends the preceding paragraph when it reads the display's first
      // line, and credits that line's box and glue to it.
      box('(', 3, [72, 100, 450, 8, 2]),
      point('x', 1, 80, 100),
      point('x', 2, 200, 100),
      // An inline formula whose glyph was recreated at shipout.
      box('(', 2, [400, 100, 10, 8, 2]),
      point('x', 4, 402, 100),
      ')',
      point('g', 3, 522, 100),
      ')',
      box('(', 5, [150, 140, 200, 12, 6]),
      point('x', 4, 160, 140),
      point('x', 5, 340, 140),
      ')',
      box('(', 6, [72, 170, 450, 8, 2]),
      point('x', 6, 80, 170),
      ')',
      ']',
      // A footer credited to the shipout line lies outside the body.
      box('(', 4, [72, 800, 450, 10, 3]),
      point('x', 4, 290, 800),
      ')',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      // TeX sets the text, the display, and "After." as one paragraph.
      [
        'paragraph',
        'main.tex',
        [{ page: 1, left: 70, top: 90, right: 524, bottom: 174 }],
      ],
      [
        '\\[',
        'main.tex',
        [{ page: 1, left: 148, top: 126, right: 352, bottom: 148 }],
      ],
    ]);
  });

  test('does not offer a statement box taller than half the page body', () => {
    const source = [
      '\\begin{exercise}{Short}{short}',
      'Statement.',
      '\\end{exercise}',
      '\\begin{exercise}{Long}{long}',
      'Statement and a long solution.',
      '\\end{exercise}',
    ].join('\n');
    const records = [
      '{1',
      box('[', 6, [0, 0, 595, 842, 0]),
      box('[', 6, [72, 72, 450, 700, 0]),
      box('(', 2, [72, 100, 450, 8, 2]),
      point('x', 2, 80, 100),
      ')',
      box('(', 5, [72, 500, 450, 380, 2]),
      point('x', 5, 80, 500),
      ')',
      ']',
      ']',
      '}1',
    ];
    // The long exercise's paragraph is too tall to offer as well.
    assert.deepStrictEqual(locate(source, records), [
      [
        'exercise',
        'main.tex',
        [{ page: 1, left: 70, top: 90, right: 524, bottom: 104 }],
      ],
      [
        'paragraph',
        'main.tex',
        [{ page: 1, left: 70, top: 90, right: 524, bottom: 104 }],
      ],
    ]);
  });

  test('offers the parts of a paragraph only when it is too tall', () => {
    const source = ['Intro text', '\\[a\\]', 'Tail text.'].join('\n');
    const records = [
      '{1',
      box('[', 9, [0, 0, 595, 842, 0]),
      box('[', 9, [72, 72, 450, 700, 0]),
      box('(', 1, [72, 100, 450, 8, 2]),
      point('x', 1, 80, 100),
      ')',
      box('(', 2, [150, 140, 200, 12, 6]),
      point('x', 2, 160, 140),
      ')',
      box('(', 3, [72, 500, 450, 8, 2]),
      point('x', 3, 80, 500),
      ')',
      ']',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(
      locate(source, records).map((block) => (block as unknown[])[0]),
      ['part', '\\[', 'part'],
    );
    assert.deepStrictEqual(locate(source, records)[0], [
      'part',
      'main.tex',
      [{ page: 1, left: 70, top: 90, right: 524, bottom: 148 }],
    ]);
  });

  test('offers the first paragraph of a statement only when it is too tall', () => {
    const source = [
      '\\par\\medskip\\noindent\\textbf{Definition 1.}',
      'Intro text',
      '\\[a\\]',
      'tail.',
      '\\begin{itemize}',
      '\\item One.',
      '\\end{itemize}',
    ].join('\n');
    const records = (itemTop: number): string[] => [
      '{1',
      box('[', 9, [0, 0, 595, 842, 0]),
      box('[', 9, [72, 72, 450, 700, 0]),
      box('(', 2, [72, 100, 450, 8, 2]),
      point('x', 1, 80, 100),
      point('x', 2, 200, 100),
      ')',
      box('(', 3, [150, 140, 200, 12, 6]),
      point('x', 3, 160, 140),
      ')',
      box('(', 4, [72, 170, 450, 8, 2]),
      point('x', 4, 80, 170),
      ')',
      box('(', 6, [72, itemTop, 450, 8, 2]),
      point('x', 6, 80, itemTop),
      ')',
      ']',
      ']',
      '}1',
    ];
    const names = (itemTop: number): unknown[] =>
      locate(source, records(itemTop)).map((block) => (block as unknown[])[0]);
    assert.deepStrictEqual(names(190), ['definition', '\\[', 'item']);
    // The paragraph fits, so its parts are not offered either.
    assert.deepStrictEqual(names(500), ['paragraph', '\\[', 'item']);
  });

  test('places a diagram without text by its packaged box', () => {
    const source = [
      '\\begin{tikzpicture}',
      '\\draw (0,0) -- (1,1);',
      '\\end{tikzpicture}',
    ].join('\n');
    const records = [
      '{1',
      box('[', 3, [0, 0, 595, 842, 0]),
      box('(', 1, [72, 200, 450, 8, 2]),
      ')',
      box('(', 3, [100, 300, 200, 80, 0]),
      ')',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'tikzpicture',
        'main.tex',
        [{ page: 1, left: 98, top: 218, right: 302, bottom: 302 }],
      ],
    ]);
  });
});
