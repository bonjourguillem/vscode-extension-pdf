import * as assert from 'assert';
import { findSourceBlocks, sourceBlockExcerpt } from '../../sourceStructure';

function summary(source: string): [string, number, number][] {
  return findSourceBlocks(source).map((block) => [
    block.name,
    block.startLine,
    block.endLine,
  ]);
}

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

  test('gives text environments and the blocks inside them buttons', () => {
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
      ['itemize', 4, 6],
      ['$$', 5, 5],
    ]);
  });

  test('makes block macros leaves and layout wrappers transparent', () => {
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

  test('does not let a stray dollar sign hide later blocks', () => {
    assert.deepStrictEqual(summary('Price: $5.\n\n\\[x\\]'), [['\\[', 3, 3]]);
  });
});

suite('Source block excerpts', () => {
  test('copies a short block whole, keeping its indentation', () => {
    const source = 'Text.\n  \\[\n    a+b\n  \\]\nMore.';
    const [block] = findSourceBlocks(source);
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
    const [block] = findSourceBlocks(source);
    const excerpt = sourceBlockExcerpt(source, block, 25);
    assert.strictEqual(excerpt.text, '\\[x=1\\]');
    assert.strictEqual(excerpt.startColumn, 8);
  });

  test('keeps the first and last lines of a long block', () => {
    const items = Array.from({ length: 38 }, (_, i) => `  \\item ${i + 1}`);
    const source = ['\\begin{itemize}', ...items, '\\end{itemize}'].join('\n');
    const [block] = findSourceBlocks(source);
    const excerpt = sourceBlockExcerpt(source, block, 25);
    const lines = excerpt.text.split('\n');
    assert.strictEqual(lines.length, 25);
    assert.deepStrictEqual(lines.slice(11, 14), [
      '  \\item 11',
      '  % ... 16 lines omitted ...',
      '  \\item 28',
    ]);
    assert.strictEqual(lines[24], '\\end{itemize}');
    assert.strictEqual(excerpt.omittedLines, 16);
    assert.strictEqual(excerpt.endLine, 40);
    assert.strictEqual(
      sourceBlockExcerpt(source, block, 0).text.split('\n').length,
      40,
    );
  });
});
