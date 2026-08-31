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
    const source = String.raw`  h(c^\A)&=c^{\mathcal B},\\`;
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
});
