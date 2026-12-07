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

  test('starts a paragraph at text after spacing, delimiters, or a run-in heading', () => {
    const source = String.raw`Before.
\par\medskip\noindent\textbf{Lemma.}
The support is finite.

\textbf{Proof.} Fix $y$.
\paragraph{Convexity.}
Jensen's inequality.
\begin{quote}\small A quoted line.\end{quote}
\vspace{1em}
\begin{center}
After.`;
    assert.deepStrictEqual(
      findSourceBlocks(source).map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
      ]),
      [
        ['paragraph', 'paragraph', 1, 1],
        ['statement', 'lemma', 2, 3],
        ['paragraph', 'paragraph', 5, 5],
        ['paragraph', 'paragraph', 6, 7],
        ['paragraph', 'paragraph', 8, 8],
        ['paragraph', 'paragraph', 11, 11],
      ],
    );
  });

  test('makes a headed statement one block through its lists', () => {
    const source = String.raw`\par\medskip\noindent\textbf{Definition 1.1 (Secrecy).}
The following are equivalent:
\begin{itemize}

 \item $X$ and $Y$ are independent.
 \item The mutual information is zero.
\end{itemize}
Then the scheme is perfectly secret.
% A comment.

In other words, it hides everything.`;
    const blocks = findSourceBlocks(source);
    assert.deepStrictEqual(
      blocks.map((block) => [
        block.name,
        block.startLine,
        block.endLine,
        block.within,
      ]),
      [
        ['definition', 1, 8, undefined],
        // The first paragraph stands in for a statement too tall to offer.
        ['paragraph', 1, 2, 0],
        ['item', 5, 5, undefined],
        ['item', 6, 6, undefined],
        ['paragraph', 8, 8, undefined],
        ['paragraph', 11, 11, undefined],
      ],
    );
    assert.ok(
      sourceBlockExcerpt(source, blocks[0], 25).text.endsWith('secret.'),
    );
  });

  test('ends a headed statement at a proof or an enclosing environment', () => {
    const source = String.raw`\begin{solution}
\textbf{Theorem 2.} Every $x$ works,
\[x=x,\]
as claimed.
\textbf{Proof.} Trivial.
\end{solution}
\begin{itemize}
\item \textbf{Claim.} Item text.
\end{itemize}`;
    assert.deepStrictEqual(
      findSourceBlocks(source).map((block) => [
        block.name,
        block.startLine,
        block.endLine,
        block.within,
      ]),
      [
        // The paragraph runs on into the proof; the statement does not.
        ['paragraph', 2, 5, undefined],
        ['theorem', 2, 4, undefined],
        ['part', 2, 3, 17],
        ['\\[', 3, 3, undefined],
        ['part', 4, 5, 17],
        ['item', 8, 8, undefined],
      ],
    );
  });

  test('makes captions paragraphs of their own', () => {
    const source = String.raw`\begin{figure}
\begin{tikzpicture}
\node {x};
\end{tikzpicture}
\caption[Short]{A $3\times3$
grid.}\label{fig:grid}
\end{figure}
Text after.`;
    assert.deepStrictEqual(
      findSourceBlocks(source).map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
      ]),
      [
        ['diagram', 'tikzpicture', 2, 4],
        ['paragraph', 'caption', 5, 6],
        ['paragraph', 'paragraph', 8, 8],
      ],
    );
  });

  test('does not let a stray dollar sign hide later blocks', () => {
    assert.deepStrictEqual(summary('Price: $5.\n\n\\[x\\]'), [['\\[', 3, 3]]);
  });

  test('makes parag and subparag statements with inner fallback paragraphs', () => {
    const source = String.raw`\begin{parag}{Definition: Reduction}
  Let $A, B \subseteq \Sigma^*$ be languages.

  $f$ is a reduction if:
  \[w \in A \iff f(w) \in B.\]

  \begin{subparag}{Intuition}
    Reductions compare hardness.
  \end{subparag}
\end{parag}`;
    const blocks = findSourceBlocks(source);
    const paragStart = source.indexOf('\\begin{parag}');
    const subparagStart = source.indexOf('\\begin{subparag}');
    assert.deepStrictEqual(
      blocks.map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
        block.within,
      ]),
      [
        ['statement', 'parag', 1, 10, undefined],
        ['paragraph', 'paragraph', 1, 2, paragStart],
        ['paragraph', 'paragraph', 4, 5, paragStart],
        ['display', '\\[', 5, 5, undefined],
        ['statement', 'subparag', 7, 9, undefined],
        ['paragraph', 'paragraph', 7, 8, subparagStart],
      ],
    );
  });

  test('recognizes 3-argument lecture headings and resizebox-wrapped diagrams and tables', () => {
    const source = String.raw`\lecture{2}{Reductions}{
\begin{itemize}
  \item Summary item.
\end{itemize}
}
\resizebox{\textwidth}{!}{%
\begin{tikzpicture}
  \node {A};
\end{tikzpicture}%
}
\scalebox{0.9}{
\begin{tabular}{cc}
  a & b
\end{tabular}
}
Inline \resizebox{1cm}{!}{word} stays in a paragraph.`;
    assert.deepStrictEqual(
      findSourceBlocks(source).map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
      ]),
      [
        ['heading', 'lecture', 1, 5],
        ['diagram', 'tikzpicture', 6, 10],
        ['table', 'tabular', 11, 15],
        ['paragraph', 'paragraph', 16, 16],
      ],
    );
  });

  test('keeps math-only and single-token list items and inline-math paragraphs', () => {
    const source = String.raw`We notice the following propositions are equivalent:
\begin{itemize}
  \item $M_i\left(\left\langle M_i \right\rangle\right) = 1$.
  \item $\alpha = \beta$.
  \item \(\emptyset\).
  \item 42.
  \item Since $M_i$ decides $L$, $\langle M_i \rangle \in L$.
\end{itemize}

$P + \mathcal{O} = P$.

\qed`;
    assert.deepStrictEqual(summary(source, true), [
      ['paragraph', 1, 1],
      ['item', 3, 3],
      ['item', 4, 4],
      ['item', 5, 5],
      ['item', 6, 6],
      ['item', 7, 7],
      ['paragraph', 10, 10],
    ]);
  });

  test('ignores escaped dollars, empty inline math, and standalone qed', () => {
    const source = String.raw`\$
$  $
\(\)
\qed
\begin{itemize}
  \item
\end{itemize}`;
    assert.deepStrictEqual(findSourceBlocks(source), []);
  });

  test('discovers custom block and inline macros from the preamble', () => {
    const source = String.raw`\documentclass{article}
\newcommand{\cvsection}[1]{\par\vspace{3pt}\textbf{#1}\par}
\newcommand{\cventry}[2]{%
  \par\vspace{2.5pt}%
  \textbf{#1}\par
  #2\par
}
\newcommand{\cvnote}[2][Note]{\par\textbf{#1:} #2\par}
\newcommand{\link}[1]{\href{#1}{\underline{\textbf{link}}}}
\newcommand{\tocnote}[2]{\addcontentsline{toc}{section}{#2}}
\NewDocumentCommand{\xcard}{o m m}{\par\textbf{#2}\par #3\par}
\begin{document}
\cvsection{Experience}

\cventry{Co-Founder, in charge of IT and web}
  {Backyard Ultra Lausanne \sep February 2026 - Present \sep
   \href{https://example.com}{\underline{example.com}}}
\begin{itemize}
  \item Built the site and live dashboard.
        \link{https://example.com/live}
\end{itemize}

\cvnote[Tip]{Optional first argument works too.}
\xcard[2026]{Title}
  {Subtitle line.}

\tocnote{1}{Hidden TOC entry}
Prose after a metadata macro stays separate.
\end{document}`;
    assert.deepStrictEqual(
      findSourceBlocks(source).map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
      ]),
      [
        ['macro', 'cvsection', 13, 13],
        ['macro', 'cventry', 15, 17],
        ['paragraph', 'item', 19, 20],
        ['macro', 'cvnote', 23, 23],
        ['macro', 'xcard', 24, 25],
        ['macro', 'tocnote', 27, 27],
        ['paragraph', 'paragraph', 28, 28],
      ],
    );
    const entry = findSourceBlocks(source).find(
      (block) => block.name === 'cventry',
    ) as SourceBlock;
    assert.ok(
      sourceBlockExcerpt(source, entry, 25).text.startsWith(
        '\\cventry{Co-Founder, in charge of IT and web}\n  {Backyard Ultra Lausanne',
      ),
    );
  });

  test('keeps unseen multi-line class macros whole and preserves indented item continuations', () => {
    const source = String.raw`\cventry{Co-Founder, in charge of IT and web}
  {Backyard Ultra Lausanne \sep February 2026 - Present \sep
   \href{https://example.com}{\underline{example.com}}}
\begin{itemize}
  \item Built the platform.
        \extlink{https://example.com}
\end{itemize}
\cvproject{Single-line project}{Personal \sep 2026}`;
    assert.deepStrictEqual(
      findSourceBlocks(source).map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
      ]),
      [
        ['macro', 'cventry', 1, 3],
        ['paragraph', 'item', 5, 6],
        ['macro', 'cvproject', 8, 8],
      ],
    );
  });

  test('does not split a paragraph around an inline use of a block-like macro', () => {
    const source = String.raw`\newcommand{\mybox}[1]{\parbox{2cm}{#1}}
\begin{document}
Before \mybox{inside} after.
\end{document}`;
    assert.deepStrictEqual(
      findSourceBlocks(source).map((block) => [
        block.kind,
        block.name,
        block.startLine,
        block.endLine,
      ]),
      [['paragraph', 'paragraph', 3, 3]],
    );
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
