import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveSourceReferences, formatSourceReferences } from '../../synctex';

suite('PDF source copy integration', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-source-copy-'));
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function fixture(source: string): string {
    const input = path.join(root, 'logic.tex');
    const pdf = path.join(root, 'logic.pdf');
    const line = source.split('\n').length;
    fs.writeFileSync(input, source);
    fs.writeFileSync(
      path.join(root, 'logic.synctex'),
      [
        `Input:1:${input}`,
        '{1',
        `[1,${line}:0,0:1000,1000,0`,
        `h1,${line}:100,100:100`,
        ']',
        '}1',
      ].join('\n'),
    );
    return pdf;
  }

  test('resolves the reported numbered matroid passage to one exact source range', async () => {
    const fixtures = path.resolve(__dirname, '../../../../src/test/fixtures');
    const source = fs.readFileSync(
      path.join(fixtures, 'matroid-selection.tex'),
      'utf8',
    );
    const { selected } = JSON.parse(
      fs.readFileSync(path.join(fixtures, 'matroid-selection.json'), 'utf8'),
    ) as { selected: string };
    const refs = await resolveSourceReferences(
      fixture(source),
      [{ page: 1, x: 0, y: 0 }],
      [root],
      undefined,
      selected,
    );
    assert.strictEqual(refs.length, 1);
    assert.strictEqual(refs[0].matchKind, 'exact');
    assert.strictEqual(refs[0].startLine, 2);
    assert.strictEqual(refs[0].endLine, 6);
    assert.strictEqual(
      formatSourceReferences(refs),
      `${source.split('\n').slice(1, 6).join('\n')}\nlogic.tex:2-6`,
    );
  });

  test('position navigation opens a complete diagram without requiring selectable text', async () => {
    const source = String.raw`Introduction.
\begin{tikzpicture}
\node {syntax};
\draw (0,0) -- (1,1);
\end{tikzpicture}`;
    const refs = await resolveSourceReferences(
      fixture(source),
      [{ page: 1, x: 0, y: 0 }],
      [root],
      undefined,
      undefined,
      'position',
    );
    assert.strictEqual(refs[0].matchKind, 'diagram');
    assert.strictEqual(refs[0].startLine, 2);
    assert.strictEqual(refs[0].endLine, 5);
    assert.strictEqual(refs[0].excerpt, source.split('\n').slice(1).join('\n'));
  });

  test('copies the equation and its range instead of the closing delimiter', async () => {
    const equation = String.raw`\M,s\models t_1=t_2
  &\iff \llbracket t_1\rrbracket^\M_s=\llbracket t_2\rrbracket^\M_s`;
    const pdf = fixture(
      [
        String.raw`\newcommand{\M}{\mathcal{M}}`,
        String.raw`\begin{align*}`,
        equation + String.raw`,\\`,
        ...Array<string>(24).fill(String.raw`a &= b,\\`),
        String.raw`\end{align*}`,
      ].join('\n'),
    );
    const refs = await resolveSourceReferences(
      pdf,
      [{ page: 1, x: 0, y: 0 }],
      [root],
      undefined,
      'M, s |= t1 = t2 ⇐⇒ Jt1KM\ns = Jt2KM\ns',
    );
    assert.strictEqual(refs[0].matchKind, 'exact');
    assert.strictEqual(
      formatSourceReferences(refs),
      `${equation}\nlogic.tex:3-4`,
    );
  });

  test('rejects a delimiter-only mapping when text refinement fails', async () => {
    const pdf = fixture(String.raw`\begin{align*}
x &= y
\end{align*}`);
    await assert.rejects(
      resolveSourceReferences(
        pdf,
        [{ page: 1, x: 0, y: 0 }],
        [root],
        undefined,
        'unrecognizable selection',
      ),
      /environment boundary/u,
    );
  });

  test('identifies ordinary line-level fallbacks as approximate', async () => {
    const pdf = fixture('Unrecognized macro output.');
    const refs = await resolveSourceReferences(
      pdf,
      [{ page: 1, x: 0, y: 0 }],
      [root],
      undefined,
      'x',
    );
    assert.strictEqual(refs[0].matchKind, 'line');
    assert.strictEqual(refs[0].excerpt, 'Unrecognized macro output.');
  });

  test('copies the selected implication with the correct source line range', async () => {
    const equation = String.raw`\M,s\models (\varphi\to\psi)
  &\iff \M,s\not\models\varphi\text{ or }\M,s\models\psi`;
    const pdf = fixture(
      [
        String.raw`\newcommand{\M}{\mathcal M}\begin{align*}`,
        String.raw`\M,s\models (\varphi\lor\psi)`,
        String.raw`  &\iff \M,s\models\varphi\text{ or }\M,s\models\psi,\\`,
        equation + String.raw`,\\`,
        String.raw`\end{align*}`,
      ].join('\n'),
    );
    const refs = await resolveSourceReferences(
      pdf,
      [{ page: 1, x: 0, y: 0 }],
      [root],
      undefined,
      'M, s |= (φ → ψ) ⇐⇒ M, s ̸ |= φ or M, s |= ψ,',
    );
    assert.strictEqual(refs[0].matchKind, 'exact');
    assert.strictEqual(
      formatSourceReferences(refs),
      `${equation},\nlogic.tex:4-5`,
    );
  });
});
