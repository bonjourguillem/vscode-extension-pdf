import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import {
  findLatexSourceMatch,
  normalizePdfSelection,
} from '../../latexSourceMatcher';

suite('Math symbol coverage and uncertainty', () => {
  // Independent oracle: the original TeX catalog, not the generated runtime map.
  const table = fs.readFileSync(
    path.resolve(
      __dirname,
      '../../../../vendor/unicode-math/unicode-math-table.tex',
    ),
    'utf8',
  );
  const entries = [
    ...table.matchAll(
      /\\UnicodeMathSymbol\{"([0-9A-F]+)\}\{\\([A-Za-z]+)\s*\}\{\\([A-Za-z]+)\}/gu,
    ),
  ];

  test('covers all 2398 standalone catalog symbols without corrupting source offsets', () => {
    let count = 0;
    for (const [, hex, command, kind] of entries) {
      if (/accent|mathover|mathunder/u.test(kind)) {
        continue;
      }
      const symbol = String.fromCodePoint(Number.parseInt(hex, 16));
      const source = `q \\${command} z`;
      const match = findLatexSourceMatch(source, `q${symbol}z`, 1, 1);
      assert.ok(match?.exact, command);
      assert.strictEqual(
        source.slice(match.startOffset, match.endOffset),
        source,
        command,
      );
      count += 1;
    }
    assert.strictEqual(count, 2398);
  });

  test('preserves every catalog accent instead of silently deleting it', () => {
    let count = 0;
    for (const [, hex, command, kind] of entries) {
      if (!/accent/u.test(kind)) {
        continue;
      }
      const symbol = String.fromCodePoint(Number.parseInt(hex, 16));
      const source = `q\\${command}{=}z`;
      const match = findLatexSourceMatch(source, `q=${symbol}z`, 1, 1);
      assert.ok(match?.exact, command);
      assert.strictEqual(
        source.slice(match.startOffset, match.endOffset),
        source,
        command,
      );
      assert.ok(!findLatexSourceMatch(source, 'q=z', 1, 1)?.exact, command);
      count += 1;
    }
    assert.strictEqual(count, 44);
  });

  test('keeps layout decorations uncertain until their visual order can be verified', () => {
    let count = 0;
    for (const [, hex, command, kind] of entries) {
      if (!/mathover|mathunder/u.test(kind)) {
        continue;
      }
      const symbol = String.fromCodePoint(Number.parseInt(hex, 16));
      const source = `q\\${command}{x}z`;
      assert.ok(
        !findLatexSourceMatch(source, `q${symbol}xz`, 1, 1)?.exact,
        command,
      );
      count += 1;
    }
    assert.strictEqual(count, 6);
  });

  test('matches canonically equivalent accented text and supplementary Unicode literals', () => {
    for (const [source, selection] of [
      [String.raw`q\acute{e}z`, 'qéz'],
      [String.raw`q\BbbN z`, 'qℕz'],
      ['q𝛂z', 'qαz'],
      ['q𞻰z', 'q𞻰z'],
    ]) {
      const match = findLatexSourceMatch(source, selection, 1, 1);
      assert.ok(match?.exact, source);
      assert.strictEqual(
        source.slice(match.startOffset, match.endOffset),
        source,
      );
    }
  });

  test('normalizes negation overlays for every canonically decomposable catalog relation', () => {
    let count = 0;
    for (const [, hex, command, kind] of entries) {
      const symbol = String.fromCodePoint(Number.parseInt(hex, 16));
      const decomposed = symbol.normalize('NFD');
      if (kind !== 'mathrel' || !decomposed.endsWith('\u0338')) {
        continue;
      }
      const base = decomposed.slice(0, -1);
      assert.strictEqual(
        normalizePdfSelection(symbol),
        normalizePdfSelection(`\u0338${base}`),
        command,
      );
      assert.notStrictEqual(
        normalizePdfSelection(symbol),
        normalizePdfSelection(base),
        command,
      );
      count += 1;
    }
    assert.ok(count > 30);
  });

  test('an unresolved macro name cannot produce an exact match by coincidence', () => {
    for (const source of [String.raw`q\unknownsymbol z`, String.raw`q\M z`]) {
      const match = findLatexSourceMatch(
        source,
        source.replace('\\', ''),
        1,
        1,
      );
      assert.ok(match);
      assert.strictEqual(match.exact, false);
    }
  });

  test('resolved project macros remain copyable and unrelated unknown commands do not interfere', () => {
    const source = String.raw`\newcommand{\customsymbol}{\subsetneq}
\unrelatedmacro
q\customsymbol z`;
    const match = findLatexSourceMatch(source, 'q⊊z', 3, 3);
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`q\customsymbol z`,
    );
  });

  test('different source fragments that normalize to the same text are ambiguous', () => {
    const source = String.raw`q\phi z
q\varphi z`;
    const match = findLatexSourceMatch(source, 'qφz', 1, 1);
    assert.ok(match);
    assert.strictEqual(match.exact, false);
  });

  test('identical repeated formulas remain exact', () => {
    const source = String.raw`q\subseteq z
q\subseteq z`;
    const match = findLatexSourceMatch(source, 'q⊆z', 2, 2);
    assert.ok(match?.exact);
    assert.strictEqual(match.startOffset, source.indexOf('\n') + 1);
  });

  test('matches 26 selections extracted by bundled PDF.js from a compiled AMS specimen', () => {
    const fixtures = JSON.parse(
      fs.readFileSync(
        path.resolve(
          __dirname,
          '../../../../src/test/fixtures/legacy-math-symbols.json',
        ),
        'utf8',
      ),
    ) as { source: string; selected: string }[];
    assert.strictEqual(fixtures.length, 26);
    for (const fixture of fixtures) {
      const match = findLatexSourceMatch(
        fixture.source,
        fixture.selected,
        1,
        1,
      );
      assert.ok(match?.exact, fixture.source);
      assert.strictEqual(
        fixture.source.slice(match.startOffset, match.endOffset),
        fixture.source,
      );
    }
  });

  test('legacy composite glyphs cannot hide a competing literal formula', () => {
    const source = String.raw`x\hookrightarrow y
x,\rightarrow y`;
    const match = findLatexSourceMatch(source, 'x,→y', 1, 1);
    assert.ok(match);
    assert.strictEqual(match.exact, false);
  });

  test('private-use and replacement glyphs cannot authorize a source copy', () => {
    for (const glyph of ['\uFFFD', '\uE000', '\u{F0000}']) {
      const source = `q${glyph}z`;
      const match = findLatexSourceMatch(source, source, 1, 1);
      assert.ok(match);
      assert.strictEqual(match.exact, false);
    }
  });

  test('preserves overlines and underlines', () => {
    for (const [command, accent] of [
      ['overline', '\u0305'],
      ['underline', '\u0332'],
    ]) {
      const source = `q\\${command}{x}z`;
      assert.ok(findLatexSourceMatch(source, `qx${accent}z`, 1, 1)?.exact);
      assert.ok(!findLatexSourceMatch(source, 'qxz', 1, 1)?.exact);
    }
  });
});
