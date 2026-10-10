import * as assert from 'assert';
import {
  enclosingDiagram,
  enclosingDisplay,
  isDelimiterOnlySource,
} from '../../sourceStructure';

suite('Diagram source ranges', () => {
  test('includes the entire diagram when SyncTeX points at its closing line', () => {
    const source = String.raw`Before.
\begin{tikzpicture}
  \node {syntax};
  \draw (0,0) -- (1,1);
\end{tikzpicture}
After.`;
    for (const line of [2, 3, 4, 5]) {
      assert.deepStrictEqual(enclosingDiagram(source, line), {
        startLine: 2,
        endLine: 5,
      });
    }
    assert.strictEqual(enclosingDiagram(source, 6), undefined);
  });

  test('ignores commented and escaped delimiters', () => {
    const source = String.raw`% \begin{tikzpicture}
\\begin{tikzpicture}
ordinary text
% \end{tikzpicture}`;
    assert.strictEqual(enclosingDiagram(source, 3), undefined);
  });

  test('finds the smallest complete enclosing diagram', () => {
    const source = String.raw`\begin{picture}(1,1)
\begin{tikzpicture}
\node {text};
\end{tikzpicture}
\end{picture}`;
    assert.deepStrictEqual(enclosingDiagram(source, 3), {
      startLine: 2,
      endLine: 4,
    });
  });

  test('does not invent a range for an unclosed environment', () => {
    assert.strictEqual(
      enclosingDiagram(
        String.raw`\begin{tikzpicture}
\node {text};`,
        2,
      ),
      undefined,
    );
  });
});

suite('Display formula ranges', () => {
  test('finds the outermost display around a line', () => {
    const source = String.raw`Text.
\[
  A=\begin{pmatrix}a\\b\end{pmatrix}
\]
$$x$$
\begin{align*}
x&=y
\end{align*}`;
    for (const line of [2, 3, 4]) {
      assert.deepStrictEqual(enclosingDisplay(source, line), {
        startLine: 2,
        endLine: 4,
      });
    }
    assert.deepStrictEqual(enclosingDisplay(source, 5), {
      startLine: 5,
      endLine: 5,
    });
    assert.deepStrictEqual(enclosingDisplay(source, 8), {
      startLine: 6,
      endLine: 8,
    });
    assert.strictEqual(enclosingDisplay(source, 1), undefined);
  });

  test('ignores row breaks, escaped dollars, comments and unclosed displays', () => {
    const source = String.raw`a\\[2pt] b \$$ c
% \[
\[ unclosed`;
    for (const line of [1, 2, 3]) {
      assert.strictEqual(enclosingDisplay(source, line), undefined);
    }
  });

  test('recognizes lines containing only delimiters', () => {
    for (const line of [
      String.raw`\]`,
      '$$',
      String.raw`  \end{pmatrix}.`,
      String.raw`\end{blockarray}\]`,
      String.raw`\begin{block}{c(ccc)} % rows`,
      String.raw`\end{align*}` + '\n' + String.raw`\]`,
    ]) {
      assert.ok(isDelimiterOnlySource(line), line);
    }
    for (const line of [
      String.raw`x\]`,
      String.raw`\end{cases} + y`,
      'Text.',
      '',
    ]) {
      assert.ok(!isDelimiterOnlySource(line), line);
    }
  });
});
