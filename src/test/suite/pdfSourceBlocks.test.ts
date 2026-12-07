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
    // Short offers only the exercise itself (its inner paragraph stands in
    // only when the exercise is too tall); Long's paragraph is too tall too.
    assert.deepStrictEqual(locate(source, records), [
      [
        'exercise',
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

  test('offers a parag statement whole with its display and subparag sub-blocks', () => {
    const source = [
      '\\begin{parag}{Definition: Reduction}',
      '  Let $A, B \\subseteq \\Sigma^*$ be languages.',
      '',
      '  $f$ is a reduction if:',
      '  \\[w \\in A \\iff f(w) \\in B.\\]',
      '  and also',
      '  \\[x \\in A.\\]',
      '',
      '  \\begin{subparag}{Intuition}',
      '    Reductions compare hardness.',
      '  \\end{subparag}',
      '\\end{parag}',
    ].join('\n');
    const records = (subparagTop: number): string[] => [
      '{1',
      box('[', 12, [0, 0, 595, 842, 0]),
      box('[', 12, [72, 72, 450, 700, 0]),
      // Run-in heading (line 1) shares visual line 1 with line 2; tail wraps
      // onto a line attributed to blank line 3.
      box('(', 3, [72, 100, 450, 8, 2]),
      point('x', 1, 80, 100),
      point('x', 2, 150, 100),
      point('x', 2, 220, 100),
      point('x', 3, 400, 100),
      ')',
      box('(', 3, [72, 112, 450, 8, 2]),
      point('x', 3, 80, 112),
      ')',
      box('(', 5, [72, 130, 450, 8, 2]),
      point('x', 4, 80, 130),
      ')',
      box('(', 5, [200, 150, 120, 10, 4]),
      point('x', 5, 220, 150),
      ')',
      box('(', 7, [72, 170, 450, 8, 2]),
      point('x', 6, 80, 170),
      ')',
      box('(', 7, [200, 190, 80, 10, 4]),
      point('x', 7, 220, 190),
      ')',
      box('(', 11, [72, subparagTop, 450, 8, 2]),
      point('x', 9, 80, subparagTop),
      point('x', 10, 150, subparagTop),
      ')',
      ']',
      ']',
      '}1',
    ];
    // When the parag fits, inner paragraphs and their parts stay hidden.
    assert.deepStrictEqual(
      locate(source, records(220)).map((block) => (block as unknown[])[0]),
      ['parag', '\\[', '\\[', 'subparag'],
    );
    // When the parag is too tall, its inner paragraphs fall back (including
    // the wrapped tail line attributed to blank line 3).
    const fallback = locate(source, records(520));
    assert.deepStrictEqual(
      fallback.map((block) => (block as unknown[])[0]),
      ['paragraph', 'paragraph', '\\[', '\\[', 'subparag'],
    );
    assert.deepStrictEqual(fallback[0], [
      'paragraph',
      'main.tex',
      [{ page: 1, left: 70, top: 90, right: 524, bottom: 116 }],
    ]);
  });

  test('keeps the full first line after an unknown run-in environment opener', () => {
    const source = [
      '\\begin{customnote}{Title}',
      '  Let $A \\subseteq \\Sigma^*$ and $f: \\Sigma^* \\mapsto \\Sigma^*$ be a function.',
      '',
      '  Next.',
      '\\end{customnote}',
    ].join('\n');
    const records = [
      '{1',
      box('[', 5, [0, 0, 595, 842, 0]),
      box('[', 5, [72, 72, 450, 700, 0]),
      box('(', 3, [72, 100, 450, 8, 2]),
      point('x', 1, 80, 100),
      point('x', 2, 140, 100),
      point('x', 2, 200, 100),
      // Superscript box on line 2 only; must not become the sole region.
      box('(', 2, [240, 96, 5, 3, 0]),
      point('x', 2, 241, 96),
      ')',
      point('x', 3, 420, 100),
      ')',
      // Wrapped tail line attributed entirely to blank line 3.
      box('(', 3, [72, 112, 450, 8, 2]),
      point('x', 3, 80, 112),
      ')',
      box('(', 5, [72, 130, 450, 8, 2]),
      point('x', 4, 80, 130),
      ')',
      ']',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'paragraph',
        'main.tex',
        [{ page: 1, left: 70, top: 90, right: 524, bottom: 116 }],
      ],
      [
        'paragraph',
        'main.tex',
        [{ page: 1, left: 70, top: 120, right: 524, bottom: 134 }],
      ],
    ]);
  });

  test('places a resizebox-wrapped diagram attributed to its closing brace', () => {
    const source = [
      '\\resizebox{\\textwidth}{!}{%',
      '\\begin{tikzpicture}',
      '  \\node {A};',
      '\\end{tikzpicture}%',
      '}',
    ].join('\n');
    const records = [
      '{1',
      box('[', 5, [0, 0, 595, 842, 0]),
      box('[', 5, [72, 72, 450, 700, 0]),
      box('(', 5, [100, 220, 300, 60, 0]),
      point('x', 5, 150, 220),
      ')',
      ']',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'tikzpicture',
        'main.tex',
        [{ page: 1, left: 98, top: 158, right: 402, bottom: 222 }],
      ],
    ]);
  });

  test('does not stretch a block down to a displaced footnote at the bottom of the page', () => {
    const source = [
      '\\begin{subparag}{Proof idea}',
      '  Main text with a note.\\footnote{Reference at bottom of page.}',
      '\\end{subparag}',
      '',
      'Later paragraph on the same page.',
    ].join('\n');
    const records = [
      '{1',
      box('[', 5, [0, 0, 595, 842, 0]),
      box('[', 5, [72, 72, 450, 700, 0]),
      box('(', 3, [72, 150, 450, 8, 2]),
      point('x', 1, 80, 150),
      point('x', 2, 180, 150),
      ')',
      box('(', 5, [72, 220, 450, 8, 2]),
      point('x', 5, 80, 220),
      ')',
      // Footnote box at the bottom of the page, attributed to line 2.
      box('(', 2, [72, 740, 450, 7, 2]),
      point('x', 2, 80, 740),
      ')',
      ']',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'subparag',
        'main.tex',
        [{ page: 1, left: 70, top: 140, right: 524, bottom: 154 }],
      ],
      [
        'paragraph',
        'main.tex',
        [{ page: 1, left: 70, top: 210, right: 524, bottom: 224 }],
      ],
    ]);
  });

  test('locates blocks when vertical boxes use baseline anchoring (pdfTeX/XeTeX)', () => {
    const source = [
      'A planar graph has no crossing edges.',
      '',
      '\\begin{equation}',
      '  V - E + F = 2.',
      '\\end{equation}',
    ].join('\n');
    const records = [
      '{1',
      // Baseline-anchored vertical boxes: y is the bottom of height (y - height is top).
      box('[', 5, [0, 842, 595, 842, 0]),
      box('[', 5, [72, 772, 450, 700, 0]),
      box('(', 1, [72, 120, 450, 8, 2]),
      point('x', 1, 80, 120),
      point('x', 1, 200, 120),
      ')',
      box('(', 5, [150, 160, 200, 12, 4]),
      point('x', 4, 160, 160),
      point('x', 4, 240, 160),
      ')',
      ']',
      // Footer outside the page body (y = 810 > 772).
      box('(', 5, [72, 810, 450, 10, 2]),
      point('x', 5, 290, 810),
      ')',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'paragraph',
        'main.tex',
        [{ page: 1, left: 70, top: 110, right: 524, bottom: 124 }],
      ],
      [
        'equation',
        'main.tex',
        [{ page: 1, left: 148, top: 146, right: 352, bottom: 166 }],
      ],
    ]);
  });

  test('locates blocks with XeTeX-style k/g prose records beside math x records', () => {
    const source = [
      '\\begin{theorem}',
      'For any connected planar graph with $V$ vertices,',
      '\\[',
      '  V - E + F = 2.',
      '\\]',
      '\\end{theorem}',
    ].join('\n');
    const records = [
      '{1',
      box('[', 6, [0, 842, 595, 842, 0]),
      box('[', 6, [72, 772, 450, 700, 0]),
      // Enclosing theorem box containing a prose line (k/g records, no x)
      // and a math display (x records).
      box('(', 6, [72, 180, 450, 70, 0]),
      box('(', 2, [72, 130, 450, 8, 2]),
      point('k', 2, 100, 130),
      point('k', 2, 140, 130),
      point('k', 2, 180, 130),
      point('g', 2, 220, 130),
      ')',
      box('(', 5, [170, 165, 160, 10, 3]),
      point('x', 4, 180, 165),
      point('x', 4, 210, 165),
      point('x', 4, 240, 165),
      ')',
      ')',
      ']',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'theorem',
        'main.tex',
        [{ page: 1, left: 70, top: 108, right: 524, bottom: 182 }],
      ],
      [
        '\\[',
        'main.tex',
        [{ page: 1, left: 168, top: 153, right: 332, bottom: 170 }],
      ],
    ]);
  });

  test('keeps wrapped tail lines credited to structural boundaries or deferred list breaks', () => {
    const source = [
      'The following statements are equivalent:',
      '\\begin{itemize}',
      '  \\item $M_i(\\langle M_i \\rangle) = 1$.',
      '  \\item Second item wraps onto a tail line.',
      '\\end{itemize}',
    ].join('\n');
    const records = [
      '{1',
      box('[', 5, [0, 0, 595, 842, 0]),
      box('[', 5, [72, 72, 450, 700, 0]),
      // First visual line of paragraph (line 1).
      box('(', 3, [72, 100, 450, 8, 2]),
      point('x', 1, 80, 100),
      point('x', 1, 180, 100),
      ')',
      // Wrapped tail line of paragraph: TeX defers breaking until `\item` on line 3.
      box('(', 3, [72, 114, 450, 8, 2]),
      point('x', 1, 80, 114),
      point('x', 3, 140, 114),
      ')',
      // Math-only item on line 3.
      box('(', 4, [90, 132, 432, 8, 2]),
      point('x', 3, 96, 132),
      point('x', 3, 150, 132),
      ')',
      // Item on line 4 followed immediately by `\end{itemize}` on line 5.
      box('(', 5, [90, 150, 432, 8, 2]),
      point('x', 4, 96, 150),
      point('x', 4, 200, 150),
      ')',
      // Wrapped tail line of item 4 attributed purely to `\end{itemize}` (line 5).
      box('(', 5, [90, 164, 432, 8, 2]),
      point('x', 5, 96, 164),
      ')',
      ']',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'paragraph',
        'main.tex',
        [{ page: 1, left: 70, top: 90, right: 524, bottom: 118 }],
      ],
      [
        'item',
        'main.tex',
        [{ page: 1, left: 88, top: 122, right: 524, bottom: 136 }],
      ],
      [
        'item',
        'main.tex',
        [{ page: 1, left: 88, top: 140, right: 524, bottom: 168 }],
      ],
    ]);
  });

  test('does not let a table or diagram swallow its sibling caption inside a figure vbox', () => {
    const source = [
      '\\begin{figure}',
      '\\begin{tabular}{cc}',
      '  a & b \\\\',
      '  c & d',
      '\\end{tabular}',
      '\\caption{Short caption.}',
      '\\end{figure}',
    ].join('\n');
    const records = [
      '{1',
      box('[', 7, [0, 0, 595, 842, 0]),
      box('[', 7, [72, 72, 450, 700, 0]),
      // Enclosing figure vbox containing both the tabular (more glyphs) and caption.
      box('[', 7, [72, 120, 450, 60, 0]),
      box('[', 5, [200, 120, 100, 30, 0]),
      box('(', 3, [200, 130, 100, 8, 2]),
      point('x', 3, 210, 130),
      point('x', 3, 240, 130),
      point('x', 3, 270, 130),
      ')',
      box('(', 4, [200, 144, 100, 8, 2]),
      point('x', 4, 210, 144),
      point('x', 4, 240, 144),
      point('x', 4, 270, 144),
      ')',
      ']',
      box('(', 6, [180, 172, 140, 8, 2]),
      point('x', 6, 200, 172),
      point('x', 6, 260, 172),
      ')',
      ']',
      ']',
      ']',
      '}1',
    ];
    assert.deepStrictEqual(locate(source, records), [
      [
        'tabular',
        'main.tex',
        [{ page: 1, left: 198, top: 118, right: 302, bottom: 152 }],
      ],
      [
        'caption',
        'main.tex',
        [{ page: 1, left: 178, top: 162, right: 322, bottom: 176 }],
      ],
    ]);
  });

  test('maps multi-line custom macros from local style files to their full source span', () => {
    const stylePath = path.join(root, 'cvstyle.sty');
    const sourcePath = path.join(root, 'main.tex');
    fs.writeFileSync(
      stylePath,
      [
        '\\newcommand{\\cventry}[2]{\\par\\textbf{#1}\\par #2\\par}',
        '\\newcommand{\\link}[1]{\\href{#1}{\\underline{link}}}',
        '\\newcommand{\\toconly}[1]{\\addcontentsline{toc}{section}{#1}}',
      ].join('\n'),
    );
    fs.writeFileSync(
      sourcePath,
      [
        '\\documentclass{article}',
        '\\usepackage{cvstyle}',
        '\\begin{document}',
        '\\toconly{Hidden}',
        '\\cventry{Co-Founder, in charge of IT and web}',
        '  {Backyard Ultra Lausanne',
        '   \\href{https://example.com}{example.com}}',
        '\\begin{itemize}',
        '  \\item Built the live platform.',
        '        \\link{https://example.com}',
        '\\end{itemize}',
        '\\end{document}',
      ].join('\n'),
    );
    fs.writeFileSync(path.join(root, 'main.pdf'), '%PDF-1.4\n');
    // TeX expands `\cventry` only after reading line 7, so SyncTeX attributes
    // both visual lines of the entry to line 7.
    const records = [
      '{1',
      box('[', 12, [0, 0, 595, 842, 0]),
      box('[', 12, [72, 72, 450, 700, 0]),
      box('(', 7, [72, 100, 450, 8, 2]),
      point('x', 7, 80, 100),
      point('x', 7, 200, 100),
      ')',
      box('(', 7, [72, 114, 450, 8, 2]),
      point('x', 7, 80, 114),
      point('x', 7, 240, 114),
      ')',
      box('(', 10, [90, 134, 432, 8, 2]),
      point('x', 9, 96, 134),
      point('x', 10, 220, 134),
      ')',
      ']',
      ']',
      '}1',
    ];
    fs.writeFileSync(
      path.join(root, 'main.synctex'),
      ['SyncTeX Version:1', `Input:1:${sourcePath}`, ...records, ''].join('\n'),
    );
    const located = locatePdfSourceBlocks(path.join(root, 'main.pdf'), [root]);
    assert.deepStrictEqual(
      located.map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
        block.rects,
      ]),
      [
        [
          'macro',
          'cventry',
          5,
          7,
          [{ page: 1, left: 70, top: 90, right: 524, bottom: 118 }],
        ],
        [
          'paragraph',
          'item',
          9,
          10,
          [{ page: 1, left: 88, top: 124, right: 524, bottom: 138 }],
        ],
      ],
    );
  });
});
