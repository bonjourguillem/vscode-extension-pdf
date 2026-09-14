import * as assert from 'assert';
import {
  findLatexSourceMatch,
  LatexSourceMatch,
} from '../../latexSourceMatcher';

const preamble = String.raw`
\newcounter{proofsequence}
\newcounter{proofstep}[proofsequence]
\renewcommand{\theproofstep}{\roman{proofstep}}
\newenvironment{proofsteps}{\stepcounter{proofsequence}}{\par}
\newcommand{\proofstep}[1]{%
  \par\addvspace{9pt}\noindent
  \refstepcounter{proofstep}%
  \textbf{(\theproofstep) #1}\par\nobreak\@afterheading}
`;
const source = String.raw`\begin{proofsteps}
\proofstep{The output is independent}
Some proof text.
\proofstep{The output has maximum weight}
\end{proofsteps}`;
const match = (
  text: string,
  selection = '(ii) The output has maximum weight',
): LatexSourceMatch | undefined =>
  findLatexSourceMatch(text, selection, 4, 4, 30, preamble);

suite('Locally reset counter headings', () => {
  test('discovers differently named macros and counter formats from project definitions', () => {
    const rename = (value: string): string =>
      value
        .replace(/proofstep/gu, 'stage')
        .replace(/proofsequence/gu, 'sequence');
    for (const [format, label] of [
      ['roman', 'ii'],
      ['Roman', 'II'],
      ['arabic', '2'],
    ]) {
      assert.ok(
        findLatexSourceMatch(
          rename(source),
          `(${label}) The output has maximum weight`,
          4,
          4,
          30,
          rename(preamble).replace('\\roman', `\\${format}`),
        )?.exact,
      );
    }
  });
  test('copies the complete invocation for the reported Roman-numbered heading', () => {
    const result = match(source);
    assert.ok(result?.exact);
    assert.strictEqual(
      source.slice(result.startOffset, result.endOffset),
      String.raw`\proofstep{The output has maximum weight}`,
    );
    assert.ok(!match(source, '(iii) The output has maximum weight')?.exact);
  });
  test('counts earlier headings outside the matching window', () => {
    const text = source.replace('Some proof text.', '\n'.repeat(50));
    assert.ok(
      findLatexSourceMatch(
        text,
        '(ii) The output has maximum weight',
        54,
        54,
        0,
        preamble,
      )?.exact,
    );
  });
  test('resets at each new proof and ignores commented steps', () => {
    const text =
      source +
      '\n' +
      String.raw`\begin{proofsteps}
% \proofstep{Commented heading}
\proofstep{A fresh proof}
\end{proofsteps}`;
    assert.ok(match(text, '(i) A fresh proof')?.exact);
    assert.ok(!match(text, '(iii) A fresh proof')?.exact);
  });
  test('does not infer a value without a local reset', () => {
    assert.ok(!match(source.replace('\\begin{proofsteps}', ''))?.exact);
  });
  test('rejects counter changes, hidden mutations, and conditional steps', () => {
    for (const mutation of [
      String.raw`\setcounter{proofstep}{7}`,
      String.raw`\refstepcounter{proofstep}`,
      String.raw`\iftrue`,
      String.raw`\hidden`,
    ]) {
      const text = source.replace('Some proof text.', mutation);
      const extra = String.raw`\newcommand{\hidden}{\stepcounter{proofstep}}`;
      assert.ok(
        !findLatexSourceMatch(
          text,
          '(ii) The output has maximum weight',
          4,
          4,
          30,
          preamble + extra,
        )?.exact,
      );
    }
  });
});
