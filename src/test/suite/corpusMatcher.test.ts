import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { findLatexSourceMatch } from '../../latexSourceMatcher';

suite('Real-PDF corpus matcher regressions', () => {
  const fixtures = path.resolve(__dirname, '../../../../src/test/fixtures');
  test('matches the complete second matroid passage extracted from the lecture PDF', () => {
    const { source, selected } = JSON.parse(
      fs.readFileSync(path.join(fixtures, 'matroid-axioms.json'), 'utf8'),
    ) as { source: string; selected: string };
    const match = findLatexSourceMatch(source, selected, 1, 9);
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      source,
    );
  });
  test('recognizes independently compiled arrows, negation, math stars and text accents', () => {
    const cases = JSON.parse(
      fs.readFileSync(path.join(fixtures, 'corpus-glyphs.json'), 'utf8'),
    ) as { source: string; selected: string; expectedExact?: boolean }[];
    assert.strictEqual(cases.length, 24);
    for (const fixture of cases) {
      const exact =
        findLatexSourceMatch(fixture.source, fixture.selected, 1, 1)?.exact ??
        false;
      assert.strictEqual(exact, fixture.expectedExact ?? true, fixture.source);
    }
  });
  test('does not merge distinct literal operators or discard negation', () => {
    assert.ok(
      !findLatexSourceMatch(String.raw`q\Longrightarrow z`, 'q⇒z', 1, 1)?.exact,
    );
    assert.ok(!findLatexSourceMatch(String.raw`q\notin z`, 'q∈z', 1, 1)?.exact);
    assert.ok(
      !findLatexSourceMatch(String.raw`q=\Rightarrow z`, 'q⟹z', 1, 1)?.exact,
    );
    assert.ok(
      !findLatexSourceMatch(
        String.raw`q\Longrightarrow z
q=\Rightarrow z`,
        'q=⇒z',
        1,
        1,
      )?.exact,
    );
    assert.ok(!findLatexSourceMatch('a*b', 'a∗b', 1, 1)?.exact);
  });
  test('expands project styles and declared operators while returning the child-file invocation', () => {
    const preamble = String.raw`\newcommand{\fullbf}[1]{{\boldmath\textbf{#1}}}
\newcommand{\important}[1]{\textcolor{blue}{\fullbf{#1}}}
\providecommand{\ket}[1]{\left|#1\right\rangle}
\DeclareMathOperator{\Tr}{Tr}`;
    const source = String.raw`The \important{trace} is $\Tr(\ket{v})$.`;
    const match = findLatexSourceMatch(
      source,
      'The trace is Tr(|v⟩).',
      1,
      1,
      undefined,
      preamble,
    );
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      source,
    );
    assert.ok(
      !findLatexSourceMatch(source, 'The trace is Tr(|v⟩).', 1, 1)?.exact,
    );
  });
  test('handles layout parameters in boxed project macros', () => {
    const source = String.raw`\newcommand{\idea}[2]{\par\begingroup\setlength{\fboxsep}{9pt}\fcolorbox{blue}{white}{\parbox{\dimexpr\linewidth-2\fboxsep\relax}{\textcolor{blue}{\textbf{#1}}\par\smallskip #2}}\endgroup}
\idea{Important idea}{Its explanation.}`;
    const match = findLatexSourceMatch(
      source,
      'Important idea\nIts explanation.',
      2,
      2,
    );
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      String.raw`\idea{Important idea}{Its explanation.}`,
    );
  });
  test('recognizes ordinary itemize bullets without guessing custom labels', () => {
    const source = String.raw`\begin{itemize}
\item first fact
\item second fact
\end{itemize}`;
    assert.ok(
      findLatexSourceMatch(source, '• first fact\n• second fact', 2, 3)?.exact,
    );
    assert.ok(
      !findLatexSourceMatch(
        source.replace('{itemize}', '{itemize}[label=--]'),
        '• first fact',
        2,
        2,
      )?.exact,
    );
  });
  test('recognizes locally declared environment and tcolorbox titles', () => {
    const source = String.raw`\newenvironment{parag}[1]{\noindent\textbf{#1}\quad\ignorespaces}{\par}
\newtcolorbox{definitionbox}[1]{colback=white,title={Definition: #1},fonttitle=\bfseries}
\begin{parag}{Some facts}The text.\end{parag}
\begin{definitionbox}{signature}A set.\end{definitionbox}`;
    assert.ok(
      findLatexSourceMatch(source, 'Some facts The text.', 3, 3)?.exact,
    );
    assert.ok(
      findLatexSourceMatch(source, 'Definition: signature A set.', 4, 4)?.exact,
    );
  });
  test('preserves literal code punctuation and supports windows beginning inside listings', () => {
    const source = String.raw`\begin{lstlisting}[language=Python]
for e_i in E:
    if S + e_i is acyclic:
        S = S + e_i
\end{lstlisting}`;
    for (const [line, selected] of [
      [2, 'for e_i in E:'],
      [3, 'if S + e_i is acyclic:'],
      [4, 'S = S + e_i'],
    ] as const) {
      assert.ok(
        findLatexSourceMatch(source, selected, line, line, 0)?.exact,
        selected,
      );
    }
    assert.ok(
      findLatexSourceMatch(
        String.raw`Code \verb|x_y| is literal.`,
        'Code x_y is literal.',
        1,
        1,
      )?.exact,
    );
  });
  test('only joins discretionary hyphens at observed PDF line breaks', () => {
    assert.ok(
      findLatexSourceMatch('This is a mixture.', 'This is a mix-\nture.', 1, 1)
        ?.exact,
    );
    assert.ok(
      !findLatexSourceMatch('This is a mixture.', 'This is a mix-ture.', 1, 1)
        ?.exact,
    );
    assert.ok(
      !findLatexSourceMatch(
        'This is a mix-ture.\nThis is a mixture.',
        'This is a mix-\nture.',
        1,
        1,
      )?.exact,
    );
  });
  test('preserves imported code as literal source', () => {
    const source = 'if S + e_i is acyclic:';
    const match = findLatexSourceMatch(
      source,
      source,
      1,
      1,
      undefined,
      '',
      'literal',
    );
    assert.ok(match?.exact);
    assert.strictEqual(
      source.slice(match.startOffset, match.endOffset),
      source,
    );
  });
  test('expands a table closing-line anchor to find distant cell text', () => {
    const source =
      String.raw`\begin{tabular}{ll}
A uniquely selected cell & something else \\
` +
      Array(30)
        .fill(String.raw`x & y \\`)
        .join('\n') +
      String.raw`
\end{tabular}`;
    assert.ok(
      findLatexSourceMatch(
        source,
        'A uniquely selected cell',
        source.split('\n').length,
        source.split('\n').length,
      )?.exact,
    );
  });
  test('does not copy a partial macro or formatting expansion as its whole source', () => {
    for (const source of [
      String.raw`\newcommand{\hello}{abcdef}
\hello`,
      String.raw`\verb|abcdef|`,
    ]) {
      assert.ok(
        !findLatexSourceMatch(
          source,
          'abc',
          source.split('\n').length,
          source.split('\n').length,
        )?.exact,
        source,
      );
      assert.ok(
        !findLatexSourceMatch(
          source,
          'bcd',
          source.split('\n').length,
          source.split('\n').length,
        )?.exact,
        source,
      );
      assert.ok(
        findLatexSourceMatch(
          source,
          'abcdef',
          source.split('\n').length,
          source.split('\n').length,
        )?.exact,
        source,
      );
    }
  });
  test('maps partial built-in formatting to the exact selected argument substring', () => {
    for (const source of [
      String.raw`\textbf{abcdef}`,
      String.raw`\textcolor{red}{abcdef}`,
      String.raw`\href{https://example.test}{abcdef}`,
    ]) {
      const part = findLatexSourceMatch(source, 'abc', 1, 1);
      assert.ok(part?.exact, source);
      assert.strictEqual(source.slice(part.startOffset, part.endOffset), 'abc');
      const whole = findLatexSourceMatch(source, 'abcdef', 1, 1);
      assert.ok(whole?.exact, source);
      assert.strictEqual(
        source.slice(whole.startOffset, whole.endOffset),
        source,
      );
    }
  });
  test('preserves literal leading braces and never deletes code hyphens', () => {
    const source = String.raw`\begin{verbatim}{alpha} beta\end{verbatim}`;
    assert.ok(findLatexSourceMatch(source, '{alpha} beta', 1, 1, 0)?.exact);
    assert.ok(!findLatexSourceMatch(source, 'alpha beta', 1, 1, 0)?.exact);
    assert.ok(
      !findLatexSourceMatch('ABC', 'A-\nBC', 1, 1, 0, '', 'literal')?.exact,
    );
    const partialCode = findLatexSourceMatch(
      'call({})',
      'call({',
      1,
      1,
      0,
      '',
      'literal',
    );
    assert.ok(partialCode?.exact);
    assert.strictEqual(
      'call({})'.slice(partialCode.startOffset, partialCode.endOffset),
      'call({',
    );
    assert.ok(
      !findLatexSourceMatch(
        String.raw`\begin{verbatim}ABC\end{verbatim}`,
        'A-\nBC',
        1,
        1,
        0,
      )?.exact,
    );
  });
  test('does not invent a suppressed box title or render macro definitions', () => {
    const source = String.raw`\newtcolorbox{foo}{title={NEGATIVE},notitle}
\begin{foo}XYZ\end{foo}`;
    assert.ok(!findLatexSourceMatch(source, 'NEGATIVEXYZ', 2, 2, 0)?.exact);
    assert.ok(
      !findLatexSourceMatch(
        String.raw`\newcommand{\unused}{NEGATIVE}
XYZ`,
        'NEGATIVE',
        2,
        2,
      )?.exact,
    );
  });
  test('treats conflicting imported definitions as unverified', () => {
    const preamble = String.raw`\newcommand{\mark}{\neg}
\renewcommand{\mark}{}`;
    assert.ok(
      !findLatexSourceMatch(String.raw`$\mark XYZ$`, '¬XYZ', 1, 1, 0, preamble)
        ?.exact,
    );
  });
  test('recognizes styled Arabic enumerate labels with layout options', () => {
    const source = String.raw`\begin{enumerate}[label=\textbf{\arabic*.},leftmargin=8mm]
\item First fact.
\item Second fact.
\end{enumerate}`;
    assert.ok(
      findLatexSourceMatch(source, '1. First fact.\n2. Second fact.', 2, 3)
        ?.exact,
    );
    assert.ok(!findLatexSourceMatch(source, '2. First fact.', 2, 2)?.exact);
  });
  test('recognizes PDF superscript-before-subscript order without dropping a script', () => {
    assert.ok(
      findLatexSourceMatch(String.raw`$x_i^*=y_j^+$`, 'x∗i=y+j', 1, 1)?.exact,
    );
    assert.ok(
      !findLatexSourceMatch(String.raw`$x_i^*=y_j^+$`, 'x∗=y+', 1, 1)?.exact,
    );
  });
  test('preserves explicit argument offsets in transparent custom wrappers', () => {
    const declaration = String.raw`\newcommand{\idea}[2]{\begingroup\setlength{\fboxsep}{9pt}\fcolorbox{blue}{white}{\parbox{\dimexpr\linewidth-2\fboxsep\relax}{\textcolor{blue}{\textbf{#1}}\par #2}}\endgroup}`;
    const source =
      declaration +
      String.raw`
\idea{Heading}{A long explanation has several selected words.}`;
    const part = findLatexSourceMatch(source, 'several selected words.', 2, 2);
    assert.ok(part?.exact);
    assert.strictEqual(
      source.slice(part.startOffset, part.endOffset),
      'several selected words.',
    );
    const whole = findLatexSourceMatch(
      source,
      'Heading A long explanation has several selected words.',
      2,
      2,
    );
    assert.ok(whole?.exact);
    assert.strictEqual(
      source.slice(whole.startOffset, whole.endOffset),
      String.raw`\idea{Heading}{A long explanation has several selected words.}`,
    );
  });
  test('does not project generated, duplicated, reordered or unknown macro output onto arguments', () => {
    for (const body of ['Prefix #1', '#1#1', String.raw`\unknown{#1}`]) {
      const source =
        String.raw`\newcommand{\wrapper}[1]{` +
        body +
        String.raw`}
\wrapper{abcdef}`;
      assert.ok(!findLatexSourceMatch(source, 'abc', 2, 2)?.exact, body);
    }
    const reordered = String.raw`\newcommand{\swap}[2]{#2#1}
\swap{abcdef}{ghijkl}`;
    assert.ok(!findLatexSourceMatch(reordered, 'ghi', 2, 2)?.exact);
  });
  test('only removes a PDF layout hyphen inside a contiguous source word', () => {
    assert.ok(!findLatexSourceMatch('foo bar', 'foo-\nbar', 1, 1)?.exact);
    assert.ok(
      !findLatexSourceMatch(String.raw`$foobar$`, 'foo-\nbar', 1, 1)?.exact,
    );
    const source = 'This is a computational problem.';
    const part = findLatexSourceMatch(source, 'This is a computa-', 1, 1);
    assert.ok(part?.exact);
    assert.strictEqual(
      source.slice(part.startOffset, part.endOffset),
      'This is a computa',
    );
    assert.ok(
      !findLatexSourceMatch(String.raw`$computation$`, 'computa-', 1, 1)?.exact,
    );
    const literal = findLatexSourceMatch(
      'This is a real-time system.',
      'This is a real-',
      1,
      1,
    );
    assert.ok(literal?.exact);
    assert.strictEqual(
      'This is a real-time system.'.slice(
        literal.startOffset,
        literal.endOffset,
      ),
      'This is a real-',
    );
  });
  test('invalidates cached source metadata when definitions change', () => {
    const source = String.raw`q\local z`;
    assert.ok(
      findLatexSourceMatch(
        source,
        'qαz',
        1,
        1,
        undefined,
        String.raw`\newcommand{\local}{\alpha}`,
      )?.exact,
    );
    assert.ok(
      !findLatexSourceMatch(
        source,
        'qαz',
        1,
        1,
        undefined,
        String.raw`\newcommand{\local}{\beta}`,
      )?.exact,
    );
    assert.ok(
      findLatexSourceMatch(
        source,
        'qβz',
        1,
        1,
        undefined,
        String.raw`\newcommand{\local}{\beta}`,
      )?.exact,
    );
  });
});
