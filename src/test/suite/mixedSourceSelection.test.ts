import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  findLatexSourceMatch,
  LatexSourceMatch,
} from '../../latexSourceMatcher';
import {
  loadCompiledLatexLabels,
  parseCompiledLatexLabels,
} from '../../compiledLatexLabels';
import { resolveSourceReferences } from '../../synctex';

const fixture = path.resolve(
  __dirname,
  '../../../../src/test/fixtures/mixed-selection',
);
const source = fs.readFileSync(path.join(fixture, 'main.tex'), 'utf8');
const expected = fs.readFileSync(path.join(fixture, 'expected.tex'), 'utf8');
const selected = fs.readFileSync(path.join(fixture, 'selected.txt'), 'utf8');
const aux = String.raw`\newlabel{sec:matroid-greedy-converse}{{1.6}{1}{Greedy optimality implies the matroid axioms}{subsection.1.6}{}}
\newlabel{thm:rado-gale-edmonds}{{1.1}{1}{}{notethm.1.1}{}}`;
const firstLine = source.slice(0, source.indexOf(expected)).split('\n').length;
const lastLine = firstLine + expected.split('\n').length - 1;
const match = (text = selected, metadata = aux): LatexSourceMatch | undefined =>
  findLatexSourceMatch(
    source,
    text,
    firstLine,
    lastLine,
    16,
    '',
    'latex',
    parseCompiledLatexLabels(metadata),
  );

suite('Mixed heading, box, proof, and cases selection', () => {
  test('copies exactly the reported passage, including closing cases but excluding the adjacent diagram', () => {
    const result = match();
    assert.ok(result?.exact);
    assert.equal(source.slice(result.startOffset, result.endOffset), expected);
  });
  test('matches Unicode brace assemblies as well as Computer Modern glyph pieces', () => {
    const unicode = selected
      .replace(/\uF8F1/gu, '⎧')
      .replace(/\uF8F2/gu, '⎨')
      .replace(/\uF8F3/gu, '⎩')
      .replace(/\uF8F4/gu, '⎪');
    assert.ok(match(unicode)?.exact);
  });
  test('does not accept incomplete braces, unknown glyphs, or changed mathematical relations', () => {
    for (const text of [
      selected.replace('\uF8F2', ''),
      selected + '\uE000',
      selected.replace('S ⊂ T', 'S ⊃ T'),
      selected.replace('S /∈ I', 'S ∈ I'),
    ])
      assert.ok(!match(text)?.exact);
  });
  test('does not guess missing, duplicated, mismatched, or unrelated compiled labels', () => {
    for (const metadata of [
      '',
      aux + '\n' + aux,
      aux.replace('{{1.1}', '{{1.9}'),
      aux.replace('subsection.1.6', 'equation.1.6'),
      aux.replace('Greedy optimality implies', 'A different title implies'),
    ])
      assert.ok(!match(selected, metadata)?.exact);
  });
  test('also matches a selection starting inside the heading title', () => {
    assert.ok(match(selected.replace(/^1\.6 /u, ''))?.exact);
  });
  test('resolves numbered references as complete source commands', () => {
    const text = String.raw`Theorem~\ref{thm:rado-gale-edmonds}`;
    const result = findLatexSourceMatch(
      text,
      'Theorem 1.1',
      1,
      1,
      0,
      '',
      'latex',
      parseCompiledLatexLabels(aux),
    );
    assert.ok(result?.exact);
    assert.equal(text.slice(result.startOffset, result.endOffset), text);
  });
  test('reads included aux files, rejects escaped paths, and reloads changed label data', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mixed-selection-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-labels-'));
    fs.writeFileSync(
      path.join(outside, 'outside.aux'),
      String.raw`\newlabel{outside}{{77}{1}{}{section.77}{}}`,
    );
    try {
      const pdf = path.join(root, 'main.pdf');
      fs.writeFileSync(
        path.join(root, 'main.aux'),
        String.raw`\@input{child.aux}` +
          '\n' +
          `\\@input{${path.join(outside, 'outside.aux')}}`,
      );
      fs.writeFileSync(path.join(root, 'child.aux'), aux);
      assert.equal(loadCompiledLatexLabels(pdf, [root]).has('outside'), false);
      assert.equal(
        loadCompiledLatexLabels(pdf, [root]).get('thm:rado-gale-edmonds')
          ?.number,
        '1.1',
      );
      fs.writeFileSync(
        path.join(root, 'child.aux'),
        aux.replace('{{1.1}', '{{2.2}'),
      );
      assert.equal(
        loadCompiledLatexLabels(pdf, [root]).get('thm:rado-gale-edmonds')
          ?.number,
        '2.2',
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
  test('uses compiled labels through the production resolver for an incomplete tracked selection', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mixed-selection-'));
    try {
      const pdf = path.join(root, 'main.pdf'),
        tex = path.join(root, 'main.tex');
      fs.writeFileSync(tex, source);
      fs.writeFileSync(path.join(root, 'main.aux'), aux);
      fs.writeFileSync(
        path.join(root, 'main.synctex'),
        [
          `Input:1:${tex}`,
          '{1',
          `[1,${lastLine}:0,0:1000,1000,0`,
          `h1,${lastLine}:100,100:100`,
          ']',
          '}1',
        ].join('\n'),
      );
      const result = await resolveSourceReferences(
        pdf,
        [{ page: 1, x: 0, y: 0 }],
        [root],
        undefined,
        selected,
        'text',
        { complete: false, marks: [] },
      );
      assert.equal(result[0].matchKind, 'exact');
      assert.equal(result[0].excerpt, expected);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
