import * as assert from 'assert';
import {
  findSourceBlocks,
  SourceBlock,
  sourceBlockExcerpt,
} from '../../sourceStructure';

function summary(
  source: string,
  paragraphs = false,
): [string, number, number][] {
  return findSourceBlocks(source)
    .filter((block) => paragraphs === (block.kind === 'paragraph'))
    .map((block) => [block.name, block.startLine, block.endLine]);
}

const display = (source: string): SourceBlock =>
  findSourceBlocks(source).find(
    (block) => block.kind === 'display',
  ) as SourceBlock;

suite('Source blocks', () => {
  test('treats a displayed formula as one block, whatever it contains', () => {
    const source = String.raw`Written out, the objective is
\[
  w^{\mathsf T}x=
  \underbrace{\begin{blockarray}{cccc}
    e_1 & e_2 & \cdots & e_m\\
    \begin{block}{(cccc)}
      w_{e_1}&w_{e_2}&\cdots&w_{e_m}\\
    \end{block}
  \end{blockarray}}_{w^{\mathsf T}:\,1\times m}
  \underbrace{\begin{pmatrix}
    x_{e_1}\\\vdots\\x_{e_m}
  \end{pmatrix}}_{x:\,m\times1}.
\]
Each edge contributes.`;
    assert.deepStrictEqual(summary(source), [['\\[', 2, 13]]);
  });

  test('gives statement boxes and the formulas inside them buttons', () => {
    const source = String.raw`\begin{exercise}{Greedy}{greedy}
Prove that
\[S_\ell=\{s_1,\ldots,s_\ell\}.\]
\begin{itemize}
  \item $\begin{pmatrix}1\end{pmatrix}$ and $$x$$
\end{itemize}
\end{exercise}`;
    assert.deepStrictEqual(summary(source), [
      ['exercise', 1, 7],
      ['\\[', 3, 3],
      ['$$', 5, 5],
    ]);
  });

  test('offers proofs, lists, and wrappers only through the blocks inside', () => {
    const source = String.raw`\begin{proofsteps}
\proofstep{Step}
Text.
\[a=b\]
\end{proofsteps}
\begin{itemize}
  \item Item.
\end{itemize}
\begin{solution}
\begin{tabular}{cc} $x$ & \begin{tabular}{c}y\end{tabular} \end{tabular}
\end{solution}
\begin{figure}
\begin{linearprogram}{Maximise}{$x$}
$x\leq1$
\end{linearprogram}
\end{figure}`;
    assert.deepStrictEqual(summary(source), [
      ['proofstep', 2, 2],
      ['\\[', 4, 4],
      ['tabular', 10, 10],
      ['linearprogram', 13, 15],
    ]);
  });

  test('makes block macros leaves and looks inside layout wrappers', () => {
    const source = String.raw`\notetheorem{Title}{thm:x}{Statement
\[
x
\]
}
\begin{center}
\begin{tikzpicture}
\node {$a$};
\end{tikzpicture}
\end{center}`;
    assert.deepStrictEqual(summary(source), [
      ['notetheorem', 1, 5],
      ['tikzpicture', 7, 9],
    ]);
  });

  test('ignores the preamble, comments, verbatim text, and escapes', () => {
    const source = String.raw`\documentclass{article}
\newenvironment{steps}{\begin{enumerate}}{\end{enumerate}}
\begin{document}
% \[ commented \]
a\\[2pt] b \$ c \verb|\[| d
\begin{lstlisting}
\begin{itemize}
\end{lstlisting}
\end{document}`;
    assert.deepStrictEqual(summary(source), [['lstlisting', 6, 8]]);
  });

  test('finds paragraphs and list items as TeX sets them', () => {
    const source = String.raw`\notehead{Idea}
\label{idea}
First paragraph line one
continues here
\[
a=b
\]
and ends.

Second paragraph.
\begin{itemize}
  \item First item
  spans two lines.
  \item Second item.
\end{itemize}
\begin{center}
\begin{tikzpicture}
\node {x};
\end{tikzpicture}
\end{center}
% comment only

\[x\]

\textbf{Bold lead.} Text.`;
    assert.deepStrictEqual(summary(source, true), [
      ['paragraph', 3, 8],
      ['part', 3, 7],
      ['part', 8, 8],
      ['paragraph', 10, 10],
      ['item', 12, 13],
      ['item', 14, 14],
      ['paragraph', 25, 25],
    ]);
    const paragraph = findSourceBlocks(source).find(
      (block) => block.kind === 'paragraph',
    ) as SourceBlock;
    assert.strictEqual(
      sourceBlockExcerpt(source, paragraph, 25).text,
      'First paragraph line one\ncontinues here\n\\[\na=b\n\\]\nand ends.',
    );
  });

  test('splits a paragraph with formulas into parts', () => {
    const source = String.raw`Intro text leads to
\[a\]
then more text before
\[b\]
and a tail.`;
    assert.deepStrictEqual(summary(source, true), [
      ['paragraph', 1, 5],
      ['part', 1, 2],
      ['part', 3, 4],
      ['part', 5, 5],
    ]);
  });

  test('treats a line holding only one command as a heading', () => {
    const source = String.raw`\lecture{1}{}{Matroids}{}
\lecturetocentry{2}{Matchings}{}
\textbf{Bold lead.} Text.`;
    assert.deepStrictEqual(summary(source, true), [['paragraph', 3, 3]]);
  });

  test('makes displayed headings blocks of their own', () => {
    const source = String.raw`\subsubsection*[Short]{The Hungarian
algorithm} \label{sec:steps}
\notehead{When is $e^{-1}$ tight?} % comment
\lecture{1}{}{Matroids}{}
\paragraph{Run-in} Text.
\notehead{Remark} It is believed
that this holds.`;
    assert.deepStrictEqual(summary(source), [
      ['subsubsection', 1, 2],
      ['notehead', 3, 3],
      ['lecture', 4, 4],
    ]);
    assert.strictEqual(
      findSourceBlocks(source)[0].endOffset,
      source.indexOf(' \\label'),
    );
    // A heading set with text on its line starts that paragraph.
    assert.deepStrictEqual(summary(source, true), [
      ['paragraph', 5, 5],
      ['paragraph', 6, 7],
    ]);
  });

  test('does not let a stray dollar sign hide later blocks', () => {
    assert.deepStrictEqual(summary('Price: $5.\n\n\\[x\\]'), [['\\[', 3, 3]]);
  });
});

suite('Source block excerpts', () => {
  test('copies a short block whole, keeping its indentation', () => {
    const source = 'Text.\n  \\[\n    a+b\n  \\]\nMore.';
    const block = display(source);
    assert.deepStrictEqual(sourceBlockExcerpt(source, block, 25), {
      text: '  \\[\n    a+b\n  \\]',
      startLine: 2,
      startColumn: 0,
      endLine: 4,
      endColumn: 4,
      omittedLines: 0,
    });
  });

  test('starts at the block when text precedes it on its line', () => {
    const source = 'We have \\[x=1\\] here.';
    const block = display(source);
    const excerpt = sourceBlockExcerpt(source, block, 25);
    assert.strictEqual(excerpt.text, '\\[x=1\\]');
    assert.strictEqual(excerpt.startColumn, 8);
  });

  test('keeps the first and last lines of a long block', () => {
    const rows = Array.from({ length: 38 }, (_, i) => `  ${i + 1} & x\\\\`);
    const source = ['\\begin{tabular}{cc}', ...rows, '\\end{tabular}'].join(
      '\n',
    );
    const [block] = findSourceBlocks(source);
    const excerpt = sourceBlockExcerpt(source, block, 25);
    const lines = excerpt.text.split('\n');
    assert.strictEqual(lines.length, 25);
    assert.deepStrictEqual(lines.slice(11, 14), [
      '  11 & x\\\\',
      '  % ... 16 lines omitted ...',
      '  28 & x\\\\',
    ]);
    assert.strictEqual(lines[24], '\\end{tabular}');
    assert.strictEqual(excerpt.omittedLines, 16);
    assert.strictEqual(excerpt.endLine, 40);
    assert.strictEqual(
      sourceBlockExcerpt(source, block, 0).text.split('\n').length,
      40,
    );
  });
});
