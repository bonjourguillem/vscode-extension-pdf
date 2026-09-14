import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadProjectMacroPreamble } from '../../projectMacroPreamble';

suite('Project macro dependencies', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-macro-context-'));
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));
  test('loads master preamble and nested local styles for a child document', () => {
    fs.mkdirSync(path.join(root, 'chapter'));
    fs.writeFileSync(
      path.join(root, 'main.tex'),
      String.raw`\usepackage{style}
\newcommand{\frommaster}{master}
\begin{document}
\input{unrelated}
`,
    );
    fs.writeFileSync(
      path.join(root, 'style.sty'),
      String.raw`\input{symbols}\newcommand{\fromstyle}{style}`,
    );
    fs.writeFileSync(
      path.join(root, 'symbols.tex'),
      String.raw`\newcommand{\fromsymbols}{symbols}`,
    );
    fs.writeFileSync(
      path.join(root, 'unrelated.tex'),
      String.raw`\newcommand{\fromunrelated}{unrelated}`,
    );
    const child = path.join(root, 'chapter', 'child.tex');
    fs.writeFileSync(child, 'Some text.');
    const result = loadProjectMacroPreamble(
      child,
      path.join(root, 'main.pdf'),
      [root],
    );
    assert.ok(result.includes('frommaster'));
    assert.ok(result.includes('fromstyle'));
    assert.ok(result.includes('fromsymbols'));
    assert.ok(!result.includes('fromunrelated'));
  });
  test('reloads edited styles and ignores comments and escaped workspace paths', () => {
    const child = path.join(root, 'child.tex');
    fs.writeFileSync(
      child,
      String.raw`\usepackage{style}
%\usepackage{disabled}
\input{/etc/passwd}`,
    );
    const style = path.join(root, 'style.sty');
    fs.writeFileSync(style, String.raw`\newcommand{\value}{first}`);
    fs.writeFileSync(path.join(root, 'disabled.sty'), 'disabled content');
    const first = loadProjectMacroPreamble(
      child,
      path.join(root, 'child.pdf'),
      [root],
    );
    assert.ok(first.includes('first'));
    assert.ok(!first.includes('disabled content'));
    fs.writeFileSync(style, String.raw`\newcommand{\value}{second version}`);
    const second = loadProjectMacroPreamble(
      child,
      path.join(root, 'child.pdf'),
      [root],
    );
    assert.ok(second.includes('second version'));
    assert.ok(!second.includes('first'));
  });
  test('bounds cyclic imports', () => {
    const source = path.join(root, 'child.tex');
    fs.writeFileSync(source, String.raw`\input{a}`);
    fs.writeFileSync(
      path.join(root, 'a.tex'),
      String.raw`\input{b}\newcommand{\A}{a}`,
    );
    fs.writeFileSync(
      path.join(root, 'b.tex'),
      String.raw`\input{a}\newcommand{\B}{b}`,
    );
    const result = loadProjectMacroPreamble(
      source,
      path.join(root, 'child.pdf'),
      [root],
    );
    assert.strictEqual(result.match(/newcommand/g)?.length, 2);
  });
});
