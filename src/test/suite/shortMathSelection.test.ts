import * as assert from 'assert';
import {
  findLatexSourceMatch,
  LatexSelectionContext,
  LatexSourceMatch,
} from '../../latexSourceMatcher';

const preamble = String.raw`\newcommand{\ket}[1]{\left| #1 \right\rangle}
\newcommand{\bra}[1]{\left\langle #1 \right|}
\newcommand{\braket}[2]{\left\langle #1 \middle| #2 \right\rangle}`;
const source = String.raw`\[
\ket{\psi}=\begin{pmatrix}a\\b\end{pmatrix},\qquad
\bra{\psi}=\begin{pmatrix}a^*&b^*\end{pmatrix},\qquad
\braket{\psi}{\psi}=|a|^2+|b|^2.
\]`;
function match(
  text: string,
  context?: LatexSelectionContext,
  input = source,
  macros = preamble,
): LatexSourceMatch | undefined {
  return findLatexSourceMatch(
    input,
    text,
    5,
    5,
    16,
    macros,
    'latex',
    new Map(),
    context,
  );
}
function context(text: string, occurrence = 0): LatexSelectionContext {
  let start = -1;
  for (let i = 0; i <= occurrence; i++) start = text.indexOf('ψ', start + 1);
  return { text, start, end: start + 1 };
}

suite('Short math source selections', () => {
  for (const [label, rendered] of [
    ['Unicode math angles', '|ψ⟩=(ab),⟨ψ|=(a∗b∗),⟨ψ|ψ⟩=|a|2+|b|2.'],
    ['Computer Modern PDF angles', '|ψ〉=(ab),〈ψ|=(a∗b∗),〈ψ|ψ〉=|a|2+|b|2.'],
  ]) {
    test(`maps each ψ to its own macro argument with ${label}`, () => {
      let expected = -1;
      for (let i = 0; i < 4; i++) {
        expected = source.indexOf(String.raw`\psi`, expected + 1);
        const result = match('ψ', context(rendered, i));
        assert.ok(result?.exact, JSON.stringify(result));
        assert.strictEqual(result.startOffset, expected);
        assert.strictEqual(result.endOffset, expected + 4);
      }
    });
  }
  test('preserves complete delimiter macro invocations', () => {
    const input = String.raw`$\ket{\psi}=x$`;
    const result = match('|ψ⟩', undefined, input);
    assert.ok(result?.exact);
    assert.strictEqual(
      input.slice(result.startOffset, result.endOffset),
      String.raw`\ket{\psi}`,
    );
  });
  test('supports user-named delimiter macros', () => {
    const input = String.raw`$\state{\psi}=x$`;
    const result = match(
      'ψ',
      context('|ψ⟩=x'),
      input,
      String.raw`\newcommand{\state}[1]{\left|#1\right\rangle}`,
    );
    assert.ok(result?.exact);
    assert.strictEqual(
      input.slice(result.startOffset, result.endOffset),
      String.raw`\psi`,
    );
  });
  test('requires context for a single symbol', () => {
    assert.strictEqual(match('ψ'), undefined);
  });
  test('rejects a mismatched selection offset', () => {
    assert.strictEqual(
      match('ψ', { text: '|ψ⟩=x', start: 0, end: 1 }),
      undefined,
    );
  });
  test('does not choose between identical contextual occurrences', () => {
    const result = match(
      'ψ',
      context('|ψ⟩=x'),
      String.raw`$\ket{\psi}=x,\ket{\psi}=x$`,
    );
    assert.ok(!result?.exact);
  });
  test('does not claim a generated delimiter is the entire macro', () => {
    const result = match(
      '⟩',
      { text: '|ψ⟩=x', start: 2, end: 3 },
      String.raw`$\ket{\psi}=x$`,
    );
    assert.ok(!result?.exact);
  });
  test('does not globally equate different literal angle characters', () => {
    const result = match('ψ', context('〈ψ〉=x'), '$⟨ψ⟩=x$');
    assert.ok(!result?.exact);
  });
  test('does not project arguments through semantic macros', () => {
    const result = match(
      'ψ',
      context('ψ+x'),
      String.raw`$\shift{\psi}$`,
      String.raw`\newcommand{\shift}[1]{#1+x}`,
    );
    assert.ok(!result?.exact);
  });
});
