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

suite('Short selections beside displayed matrices', () => {
  const pua = (code: number): string => String.fromCharCode(code);
  const cases = String.raw`\[
  A_{ij}=\begin{cases}
    1,&e_i\in P_j,\\
    0,&e_i\notin P_j.
  \end{cases}
  \qquad`;
  const pmatrix = String.raw`${cases}
  A=\begin{pmatrix}
    A_{11}&\cdots&A_{1k}\\
    \vdots&\ddots&\vdots\\
    A_{m1}&\cdots&A_{mk}
  \end{pmatrix}.
\]`;
  const blockarray = String.raw`${cases}
  A=\begin{blockarray}{cccc}
    & \color{black!65}P_1 & \color{black!65}\cdots
      & \color{black!65}P_k\\
    \begin{block}{c(ccc)}
      \color{black!65}e_1 & A_{11}&\cdots&A_{1k}\\
      \color{black!65}\vdots & \vdots&\ddots&\vdots\\
      \color{black!65}e_m & A_{m1}&\cdots&A_{mk}\\
    \end{block}
  \end{blockarray}.
\]`;
  // SyncTeX attributes display glyphs to the closing \] line.
  function locate(
    source: string,
    selected: string,
    text: string,
    start: number,
  ): LatexSourceMatch | undefined {
    const closing = source.split('\n').length;
    return findLatexSourceMatch(
      source,
      selected,
      closing,
      closing,
      16,
      '',
      'latex',
      new Map(),
      { text, start, end: start + selected.length },
    );
  }

  test('maps the A of a Computer Modern pmatrix, not the closing delimiter', () => {
    // PDF.js text extracted from the reported LuaLaTeX homework PDF.
    const text = ` ei /∈ Pj . A =${pua(0xf8eb)}${pua(0xf8ec)}${pua(0xf8ed)}A11 · · · A1`;
    const result = locate(pmatrix, 'A', text, 12);
    assert.ok(result?.exact, JSON.stringify(result));
    assert.strictEqual(
      result.startOffset,
      pmatrix.indexOf(String.raw`A=\begin{pmatrix}`),
    );
    assert.strictEqual(result.endOffset, result.startOffset + 1);
  });

  test('steps over a blockarray’s generated delimiters', () => {
    const parentheses = [0xf8eb, 0xf8ec, 0xf8ed, 0xf8f6, 0xf8f7, 0xf8f8]
      .map(pua)
      .join('');
    for (const [selected, text, start, expected] of [
      [
        'A',
        ` ei /∈ Pj . A =P1 · · · Pk${parentheses.slice(0, 3)}`,
        12,
        String.raw`A=\begin{blockarray}`,
      ],
      ['P', ` /∈ Pj . A =P1 · · · Pk${parentheses}`, 12, String.raw`P_1`],
      ['e', `1 · · · Pk${parentheses}e1 A11 · · · A1k..`, 16, String.raw`e_1`],
    ] as const) {
      const result = locate(blockarray, selected, text, start);
      assert.ok(result?.exact, `${selected}: ${JSON.stringify(result)}`);
      assert.strictEqual(result.partialContext, true);
      assert.strictEqual(result.startOffset, blockarray.indexOf(expected));
      assert.strictEqual(result.endOffset, result.startOffset + 1);
    }
  });
});

suite('Partial context safety', () => {
  const unknown = String.fromCharCode(0xe000);
  function locate(source: string, text: string): LatexSourceMatch | undefined {
    const start = text.indexOf('a');
    return findLatexSourceMatch(source, 'a', 1, 1, 16, '', 'latex', new Map(), {
      text,
      start,
      end: start + 1,
    });
  }

  test('identifies the occurrence with a clearly longer matching neighborhood', () => {
    const source = String.raw`$xa+b=c+d$ or $ya+b=e$`;
    const result = locate(source, `${unknown}a+b=c+d`);
    assert.ok(result?.exact && result.partialContext, JSON.stringify(result));
    assert.strictEqual(result.startOffset, source.indexOf('a'));
  });

  test('does not choose between equally supported occurrences', () => {
    const result = locate(String.raw`$xa+b=c$ or $ya+b=c$`, `${unknown}a+b=c`);
    assert.strictEqual(result, undefined);
  });

  test('requires a margin over the next best occurrence', () => {
    const result = locate(String.raw`$xa+b=c$ or $ya+b=d$`, `${unknown}a+b=c`);
    assert.strictEqual(result, undefined);
  });

  test('requires enough matching neighbors', () => {
    const result = locate(String.raw`$xa+b$`, `${unknown}a+b${unknown}`);
    assert.strictEqual(result, undefined);
  });

  test('does not treat unrelated surrounding text as evidence', () => {
    const result = locate(String.raw`$xa+b$`, `${unknown}a${unknown}+b=c`);
    assert.strictEqual(result, undefined);
  });
});
