import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { findLatexSourceMatch } from '../../latexSourceMatcher';

suite('Headings, generated list labels, and PDF math text', () => {
  test('matches the complete reported matroid axioms with two composite long arrows', () => {
    const source = String.raw`For these feasible sets to define a matroid, $I$ must satisfy:
\begin{enumerate}
    \item \textbf{Downward closure: deleting elements is safe.}
    \[Y\in I,\ X\subseteq Y\quad\Longrightarrow\quad X\in I.\]
    \item \textbf{Extension: a larger independent set can help a smaller one grow.}
    \[X,Y\in I,\ |X|<|Y|\quad\Longrightarrow\quad
      \exists e\in Y\setminus X:\ X+e\in I.\]
\end{enumerate}
Here $X+e=X\cup\{e\}$. Non-emptiness and downward closure imply $\emptyset\in I$.`;
    const selected =
      'For these feasible sets to define a matroid, I must satisfy:\n' +
      '1. Downward closure: deleting elements is safe.\nY ∈ I, X ⊆ Y =⇒ X ∈ I.\n' +
      '2. Extension: a larger independent set can help a smaller one grow.\n' +
      'X, Y ∈ I, |X| < |Y | =⇒ ∃e ∈ Y \\ X : X + e ∈ I.\n' +
      'Here X + e = X ∪ {e}. Non-emptiness and downward closure imply ∅ ∈ I.';
    const match = findLatexSourceMatch(source, selected, 1, 9);
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      source,
    );
  });
  const fixtureRoot = path.resolve(__dirname, '../../../../src/test/fixtures');
  const source = fs.readFileSync(
    path.join(fixtureRoot, 'matroid-selection.tex'),
    'utf8',
  );
  // Extracted with the bundled PDF.js from the PDF shown in the bug report.
  const { selected } = JSON.parse(
    fs.readFileSync(path.join(fixtureRoot, 'matroid-selection.json'), 'utf8'),
  ) as { selected: string };

  test('resolves the complete original matroid selection exactly', () => {
    const match = findLatexSourceMatch(source, selected, 2, 6);
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      source.split('\n').slice(1, 6).join('\n'),
    );
  });

  test('recognizes layout commands in a custom heading', () => {
    const match = findLatexSourceMatch(
      source,
      'Insight: the two properties used in the proof',
      2,
      2,
    );
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      source.split('\n')[1],
    );
  });

  test('recognizes an individual numbered item and rejects an incorrect number', () => {
    const selection = selected.split('\n')[2];
    const match = findLatexSourceMatch(source, selection, 5, 5);
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      source.split('\n')[4].trim(),
    );
    assert.ok(
      !findLatexSourceMatch(source, selection.replace('1.', '7.'), 5, 5)?.exact,
    );
  });

  test('retains matching when the selection excludes list numbers', () => {
    const match = findLatexSourceMatch(
      source,
      selected.replace(/^\d+\. /gmu, ''),
      2,
      6,
    );
    assert.ok(match?.exact);
  });

  test('counts items outside the matching window and ignores commented items', () => {
    const list = [
      String.raw`\begin{enumerate}`,
      ...Array.from({ length: 25 }, (_, i) => `\\item Entry ${i + 1}.`),
      String.raw`% \item Invisible`,
      String.raw`\item Final entry.`,
      String.raw`\end{enumerate}`,
    ].join('\n');
    const match = findLatexSourceMatch(list, '26. Final entry.', 28, 28, 0);
    assert.ok(match?.exact);
    assert.strictEqual(
      list.slice(match.startOffset, match.endOffset),
      String.raw`\item Final entry.`,
    );
  });

  test('supports explicit literal labels without consuming their brackets as text', () => {
    const list = String.raw`\begin{enumerate}
\item[Fact A.] First fact.
\item Second fact.
\end{enumerate}`;
    assert.ok(
      findLatexSourceMatch(list, 'Fact A. First fact. 1. Second fact.', 2, 3)
        ?.exact,
    );
    assert.ok(findLatexSourceMatch(list, 'First fact.', 2, 2)?.exact);
  });

  test('does not count items inside unexpanded macro declarations', () => {
    const list = String.raw`\begin{enumerate}
\item First fact.
\newcommand{\unused}{\item Hidden fact.}
\item Second fact.
\end{enumerate}`;
    assert.ok(findLatexSourceMatch(list, '2. Second fact.', 4, 4)?.exact);
    assert.ok(!findLatexSourceMatch(list, '3. Second fact.', 4, 4)?.exact);
  });

  test('does not guess numbering after a counter change or custom list options', () => {
    for (const prefix of [
      String.raw`\begin{enumerate}[start=5]`,
      String.raw`\begin{enumerate}\setcounter{enumi}{4}`,
    ]) {
      const list = `${prefix}\n\\item Test item.\n\\end{enumerate}`;
      assert.ok(!findLatexSourceMatch(list, '1. Test item.', 2, 2)?.exact);
    }
  });

  test('recognizes math primes with both Unicode and PDF set-difference glyphs', () => {
    const formula = String.raw`$B''\subseteq A\setminus B'$`;
    for (const selection of ['B″⊆A∖B′', 'B′′⊆A\\B′']) {
      assert.ok(
        findLatexSourceMatch(formula, selection, 1, 1)?.exact,
        selection,
      );
    }
    assert.ok(!findLatexSourceMatch(formula, 'B⊆A\\B', 1, 1)?.exact);
  });

  test('does not reinterpret prose apostrophes as mathematical primes', () => {
    assert.ok(
      !findLatexSourceMatch("A student's book", 'A student′s book', 1, 1)
        ?.exact,
    );
    assert.ok(
      findLatexSourceMatch("A student's book", 'A student’s book', 1, 1)?.exact,
    );
  });

  test('still rejects unknown commands inside a heading macro', () => {
    const unknown = source.replace('\\addvspace{9pt}', '\\unknownlayout{9pt}');
    assert.ok(
      !findLatexSourceMatch(
        unknown,
        'Insight: the two properties used in the proof',
        2,
        2,
      )?.exact,
    );
  });
});
