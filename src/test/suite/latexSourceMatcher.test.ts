import * as assert from 'assert';
import {
  findLatexSourceMatch,
  normalizePdfSelection,
} from '../../latexSourceMatcher';

suite('LaTeX source matcher', () => {
  test('matches rendered display math to the original macro-rich source span', () => {
    const source = String.raw`\newcommand{\N}{\mathbb{N}}
\newcommand{\Nstd}{\mathcal{N}_{\mathrm{std}}}
\begin{gathered}
<^{\Nstd}=\{(m,n)\in\N^2:m<n\}.
\end{gathered}
`;

    const match = findLatexSourceMatch(
      source,
      '<Nstd = {(m, n) ∈ N² : m < n}',
      5,
      5,
    );

    assert.ok(match);
    assert.strictEqual(match.exact, true);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`<^{\Nstd}=\{(m,n)\in\N^2:m<n\}`,
    );
  });

  test('maps an expanded parameterized macro back to its invocation', () => {
    const source = String.raw`\newcommand{\pair}[2]{(#1,#2)}
The pair is $\pair{m}{n}$.
`;
    const match = findLatexSourceMatch(source, '(m, n)', 2, 2);

    assert.ok(match);
    assert.strictEqual(match.exact, true);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`\pair{m}{n}`,
    );
  });

  test('keeps a complete formatting command around selected rendered text', () => {
    const source = String.raw`An \emph{interpretation clause} follows.`;
    const match = findLatexSourceMatch(source, 'interpretation clause', 1, 1);

    assert.ok(match);
    assert.strictEqual(match.exact, true);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`\emph{interpretation clause}`,
    );
  });

  test('closes a superscript group without including trailing row syntax', () => {
    const source = String.raw`\newcommand{\A}{\mathcal A}
  h(c^\A)&=c^{\mathcal B},\\`;
    const match = findLatexSourceMatch(source, 'h(cᴬ) = cᴮ', 1, 1);

    assert.ok(match);
    assert.strictEqual(match.exact, true);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`h(c^\A)&=c^{\mathcal B}`,
    );
  });

  test('closes nested script groups', () => {
    const source = String.raw`x_{\mathrm{foo}}+1`;
    const match = findLatexSourceMatch(source, 'xfoo', 1, 1);

    assert.ok(match);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`x_{\mathrm{foo}}`,
    );
  });

  test('allows whitespace before a required closing group', () => {
    const source = String.raw`yx^{\mathcal B   },`;
    const match = findLatexSourceMatch(source, 'yxᴮ', 1, 1);

    assert.ok(match);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`yx^{\mathcal B   }`,
    );
  });

  test('ignores escaped and commented braces while balancing', () => {
    const source = String.raw`\{x\}; x^{a% } is a comment
b},`;

    const escaped = findLatexSourceMatch(source, '{x}', 1, 1);
    assert.ok(escaped);
    assert.strictEqual(
      source.slice(escaped.startOffset, escaped.endOffset),
      String.raw`\{x\}`,
    );

    const commented = findLatexSourceMatch(source, 'xab', 1, 2);
    assert.ok(commented);
    assert.strictEqual(
      source.slice(commented.startOffset, commented.endOffset),
      String.raw`x^{a% } is a comment
b}`,
    );
  });

  test('does not consume a closing group opened before the match', () => {
    const source = String.raw`c^{\mathcal ABC},`;
    const match = findLatexSourceMatch(source, 'ABC', 1, 1);

    assert.ok(match);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`\mathcal ABC`,
    );
  });

  test('normalizes common PDF extraction differences', () => {
    assert.strictEqual(
      normalizePdfSelection('  N² — “regular”…  '),
      'N2-"regular"...',
    );
  });

  test('matches TeX punctuation to its rendered Unicode form', () => {
    const source =
      "A bijection $h$---a function that is ``one-to-one'' and onto.\n";
    const selection = 'bijection h—a function that is “one-to-one” and onto';
    const match = findLatexSourceMatch(source, selection, 1, 1);

    assert.ok(match);
    assert.strictEqual(match.exact, true);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      "bijection $h$---a function that is ``one-to-one'' and onto",
    );
  });

  test('uses a high-confidence line fallback for a minor extraction error', () => {
    const source =
      'A variable assignment maps each variable to a domain element.\n';
    const match = findLatexSourceMatch(
      source,
      'A variable assignrnent maps each variable to a domain element.',
      1,
      1,
    );

    assert.ok(match);
    assert.strictEqual(match.exact, false);
    assert.ok(match.confidence >= 0.82);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      'A variable assignment maps each variable to a domain element.',
    );
  });

  test('does not refine selections that are too short to identify safely', () => {
    assert.strictEqual(findLatexSourceMatch('x + y', 'x', 1, 1), undefined);
  });

  test('recovers PDF.js math glyphs from a distant align closing line', () => {
    const equation = String.raw`\M,s\models t_1=t_2
  &\iff \llbracket t_1\rrbracket^\M_s=\llbracket t_2\rrbracket^\M_s`;
    const source = [
      String.raw`\newcommand{\M}{\mathcal{M}}`,
      String.raw`\begin{align*}`,
      equation + String.raw`,\\`,
      ...Array.from({ length: 30 }, (_, index) => `x_{${index}} &= y,\\\\`),
      String.raw`\end{align*}`,
    ].join('\n');
    const anchor = source.split('\n').length;
    const match = findLatexSourceMatch(
      source,
      'M, s |= t1 = t2 ⇐⇒ Jt1KM\ns = Jt2KM\ns',
      anchor,
      anchor,
    );
    assert.ok(match);
    assert.strictEqual(match.exact, true);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      equation,
    );
  });

  test('matches Unicode and composite math symbols to the same source', () => {
    const source = String.raw`\mathcal M,s\models t_1=t_2 &\iff \llbracket t_1\rrbracket^{\mathcal M}_s`;
    for (const selection of ['M,s⊨t1=t2⇔⟦t1⟧Ms', 'M,s|=t1=t2⇐⇒Jt1KMs']) {
      const match = findLatexSourceMatch(source, selection, 1, 1);
      assert.ok(match?.exact);
      assert.strictEqual(
        source.slice(match.startOffset, match.endOffset),
        source,
      );
    }
  });

  test('does not treat ordinary J and K as double brackets', () => {
    assert.strictEqual(findLatexSourceMatch('JabcK', '⟦abc⟧', 1, 1), undefined);
  });

  test('ignores commented delimiters and handles nested math environments', () => {
    const source = [
      String.raw`\begin{equation}`,
      String.raw`\begin{split}`,
      String.raw`x+y &= z % \end{equation}`,
      ...Array<string>(25).fill(String.raw`a &= b,\\`),
      String.raw`\end{split}`,
      String.raw`\end{equation}`,
    ].join('\n');
    const anchor = source.split('\n').length;
    const match = findLatexSourceMatch(source, 'x+y=z', anchor, anchor);
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      'x+y &= z',
    );
  });

  test('does not expand a search into a commented-out environment', () => {
    const source = [
      String.raw`% \begin{align*}`,
      'uniqueselectedtext',
      ...Array<string>(30).fill('other text'),
      String.raw`\end{align*}`,
    ].join('\n');
    const anchor = source.split('\n').length;
    assert.strictEqual(
      findLatexSourceMatch(source, 'uniqueselectedtext', anchor, anchor),
      undefined,
    );
  });

  const satisfactionRows = String.raw`\newcommand{\M}{\mathcal M}\begin{align*}
\M,s\models (\varphi\lor\psi)
  &\iff \M,s\models\varphi\text{ or }\M,s\models\psi,\\
\M,s\models (\varphi\to\psi)
  &\iff \M,s\not\models\varphi\text{ or }\M,s\models\psi,\\
\end{align*}`;
  const implication = String.raw`\M,s\models (\varphi\to\psi)
  &\iff \M,s\not\models\varphi\text{ or }\M,s\models\psi`;

  test('copies the implication selected in PDF.js instead of two neighboring half-rows', () => {
    // Actual PDF.js text from first_order_logic_prerequisites.pdf, page 17.
    const selected = 'M, s |= (φ → ψ) ⇐⇒ M, s ̸ |= φ or M, s |= ψ,';
    for (const anchor of [3, 4, 6]) {
      const match = findLatexSourceMatch(
        satisfactionRows,
        selected,
        anchor,
        anchor,
      );
      assert.ok(match?.exact);
      assert.strictEqual(
        satisfactionRows.slice(match.startOffset, match.endOffset),
        implication + ',',
      );
    }
  });

  test('recognizes Unicode and overlay encodings without losing negation', () => {
    for (const symbol of ['⊭', '⊭', '̸⊨', '|≠', '̸ |=']) {
      const match = findLatexSourceMatch(
        satisfactionRows,
        `M,s⊨(φ→ψ)⇔M,s${symbol}φ or M,s⊨ψ`,
        3,
        4,
      );
      assert.ok(match?.exact, symbol);
      assert.strictEqual(
        satisfactionRows.slice(match.startOffset, match.endOffset),
        implication,
      );
    }
    assert.notStrictEqual(
      normalizePdfSelection('M,s⊨φ'),
      normalizePdfSelection('M,s⊭φ'),
    );
  });

  test('uses symbol order to recover a row with a minor PDF extraction error', () => {
    const match = findLatexSourceMatch(
      satisfactionRows,
      'M,s|=(φ→ψ)⇐⇒M,s̸|=φ or M,s|=ϑ,',
      3,
      4,
    );
    assert.ok(match);
    assert.strictEqual(match.exact, false);
    assert.strictEqual(
      satisfactionRows.slice(match.startOffset, match.endOffset),
      implication + String.raw`,\\`,
    );
  });

  test('rejects reordered text that shares the same bigrams', () => {
    assert.strictEqual(
      findLatexSourceMatch('abcXdefXghiXjklX', 'ghiXjklXabcXdefX', 1, 1),
      undefined,
    );
  });

  test('still matches a selection covering multiple complete equation rows', () => {
    const match = findLatexSourceMatch(
      satisfactionRows,
      'M,s|=(φ∨ψ)⇐⇒M,s|=φ or M,s|=ψ,\nM,s|=(φ→ψ)⇐⇒M,s̸|=φ or M,s|=ψ,',
      3,
      4,
    );
    assert.ok(match?.exact);
    assert.strictEqual(
      satisfactionRows.slice(match.startOffset, match.endOffset),
      satisfactionRows.slice(
        satisfactionRows.indexOf('\\M,s'),
        satisfactionRows.lastIndexOf(',') + 1,
      ),
    );
  });

  test('keeps positive satisfaction on the disjunction row', () => {
    const match = findLatexSourceMatch(
      satisfactionRows,
      'M,s⊨(φ∨ψ)⇔M,s⊨φ or M,s⊨ψ,',
      4,
      5,
    );
    assert.ok(match?.exact);
    assert.strictEqual(
      satisfactionRows.slice(match.startOffset, match.endOffset),
      String.raw`\M,s\models (\varphi\lor\psi)
  &\iff \M,s\models\varphi\text{ or }\M,s\models\psi,`,
    );
  });

  test('includes the not command when selecting a negated relation', () => {
    const source = String.raw`\newcommand{\M}{\mathcal M} a \not= b; \M,s\not\models\varphi`;
    for (const selected of ['M,s⊭φ', 'M,s|̸=φ']) {
      const match = findLatexSourceMatch(source, selected, 1, 1);
      assert.ok(match?.exact);
      assert.strictEqual(
        source.slice(match.startOffset, match.endOffset),
        String.raw`\M,s\not\models\varphi`,
      );
    }
    const match = findLatexSourceMatch(source, 'a≠b', 1, 1);
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`a \not= b`,
    );
  });
});

suite('Display math structure', () => {
  test('stays in display math after an aligned block', () => {
    const source = String.raw`\[
\begin{aligned}x&=y\end{aligned}\qquad a^*
\]`;
    const match = findLatexSourceMatch(source, 'x = y a∗', 3, 3);
    assert.ok(match?.exact, JSON.stringify(match));
  });

  test('searches a whole \\[...\\] display attributed to its closing line', () => {
    const rows = Array.from({ length: 30 }, (_, row) => `+ x_{${row}}`);
    const source = [
      'Text.',
      String.raw`\[`,
      String.raw`q = \sum_k z_k`,
      ...rows,
      String.raw`\]`,
    ].join('\n');
    const closing = source.split('\n').length;
    const match = findLatexSourceMatch(source, 'q = ∑k zk', closing, closing);
    assert.ok(match?.exact, JSON.stringify(match));
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`q = \sum_k z_k`,
    );
  });

  test('does not render blockarray column specifications', () => {
    const source = String.raw`$A=\begin{blockarray}{cc}x&y\\\begin{block}{(cc)}1&2\\\end{block}\end{blockarray}$`;
    const match = findLatexSourceMatch(source, 'A = x y', 1, 1);
    assert.ok(match?.exact, JSON.stringify(match));
  });
});
