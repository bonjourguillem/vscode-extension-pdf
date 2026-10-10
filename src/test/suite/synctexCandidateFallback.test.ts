import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveSourceReferences } from '../../synctex';

suite('SyncTeX alternate text candidate verification', () => {
  let root: string;
  let pdfPath: string;
  const selected = 'in different connected components.';
  const probe = { page: 1, x: 100, y: 95 };

  setup(() => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-candidate-fallback-')),
    );
    pdfPath = path.join(root, 'main.pdf');
    fs.writeFileSync(pdfPath, '%PDF-1.5\n%%EOF');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  function fixture(
    files: {
      name: string;
      source: string;
      line: number;
      x?: number;
      page?: number;
    }[],
  ): void {
    const scale = (value: number): number => Math.round(value * 65_781.76);
    files.forEach((file) => {
      const destination = path.join(root, file.name);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, file.source);
    });
    const pages = [...new Set(files.map((file) => file.page ?? 1))];
    const content = [
      'SyncTeX Version:1',
      ...files.map(
        (file, index) => `Input:${index + 1}:${path.join(root, file.name)}`,
      ),
      'Output:pdf',
      'Content:',
      ...pages.flatMap((page) => [
        `{${page}`,
        `(1,1:${scale(100)},${scale(100)}:${scale(100)},${scale(10)},0`,
        ...files
          .map((file, index) => ({ file, index }))
          .filter(({ file }) => (file.page ?? 1) === page)
          .map(
            ({ file, index }) =>
              `x${index + 1},${file.line}:${scale(file.x ?? 100 + index * 2)},${scale(100)}`,
          ),
        ')',
        `}${page}`,
      ]),
    ].join('\n');
    fs.writeFileSync(path.join(root, 'main.synctex'), content);
  }

  function sourceAt(line: number, content: string): string {
    return [
      ...Array.from({ length: line - 1 }, () => 'Unrelated placeholder.'),
      content,
    ].join('\n');
  }

  test('a lower-ranked source file can uniquely verify the full selection', async () => {
    fixture([
      { name: 'kruskal.code', source: 'for each edge: process(edge)', line: 1 },
      {
        name: 'Lecture01/lecture01.tex',
        source: sourceAt(46, selected),
        line: 46,
      },
    ]);
    const [reference] = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.strictEqual(reference.matchKind, 'exact');
    assert.strictEqual(
      reference.filePath,
      path.join(root, 'Lecture01/lecture01.tex'),
    );
    assert.strictEqual(reference.startLine, 46);
    assert.strictEqual(reference.excerpt, selected);
  });

  test('a primary environment boundary error can recover a unique alternate', async () => {
    fixture([
      { name: 'wrong.tex', source: String.raw`\end{itemize}`, line: 1 },
      { name: 'right.tex', source: selected, line: 1 },
    ]);
    const [reference] = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.strictEqual(reference.matchKind, 'exact');
    assert.strictEqual(reference.filePath, path.join(root, 'right.tex'));
  });

  test('competing exact candidates in different files remain approximate', async () => {
    fixture([
      { name: 'wrong.code', source: 'unrelated code', line: 1 },
      { name: 'first.tex', source: selected, line: 1 },
      { name: 'second.tex', source: selected, line: 1 },
    ]);
    const references = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.ok(references.every((reference) => reference.matchKind !== 'exact'));
    assert.strictEqual(references[0].filePath, path.join(root, 'wrong.code'));
  });

  test('verifies a geometrically returned alternate neighborhood in the same file', async () => {
    const source = sourceAt(100, selected);
    fixture([
      { name: 'chapter.tex', source, line: 1 },
      { name: 'chapter.tex', source, line: 100 },
    ]);
    const [reference] = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.strictEqual(reference.matchKind, 'exact');
    assert.strictEqual(reference.startLine, 100);
  });

  test('distinct exact spans in the same candidate file remain ambiguous', async () => {
    const lines = Array.from({ length: 300 }, () => 'Unrelated placeholder.');
    lines[99] = selected;
    lines[299] = selected;
    const source = lines.join('\n');
    fixture([
      { name: 'chapter.tex', source, line: 1 },
      { name: 'chapter.tex', source, line: 100 },
      { name: 'chapter.tex', source, line: 300 },
    ]);
    const references = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.ok(references.every((reference) => reference.matchKind !== 'exact'));
  });

  test('primary exact matches retain their existing geometric preference', async () => {
    fixture([
      { name: 'primary.tex', source: selected, line: 1 },
      { name: 'alternate.tex', source: selected, line: 1 },
    ]);
    const [reference] = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.strictEqual(reference.matchKind, 'exact');
    assert.strictEqual(reference.filePath, path.join(root, 'primary.tex'));
  });

  test('position actions keep diagram mapping and do not search text alternatives', async () => {
    fixture([
      {
        name: 'diagram.tex',
        source:
          String.raw`\begin{tikzpicture}` +
          '\n' +
          String.raw`\draw (0,0)--(1,1);` +
          '\n' +
          String.raw`\end{tikzpicture}`,
        line: 2,
      },
      { name: 'text.tex', source: selected, line: 1 },
    ]);
    const [reference] = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
      'position',
    );
    assert.strictEqual(reference.matchKind, 'diagram');
    assert.strictEqual(reference.filePath, path.join(root, 'diagram.tex'));
  });

  test('printed literal source code containing a diagram environment stays a line location', async () => {
    fixture([
      {
        name: 'example.code',
        source:
          String.raw`\begin{tikzpicture}` +
          '\n' +
          String.raw`\draw (0,0)--(1,1);` +
          '\n' +
          String.raw`\end{tikzpicture}`,
        line: 2,
      },
    ]);
    const [reference] = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      undefined,
      'position',
    );
    assert.strictEqual(reference.matchKind, 'line');
    assert.strictEqual(reference.startLine, 2);
    assert.strictEqual(reference.endLine, 2);
  });

  test('does not search unmatched files or distant unanchored source content', async () => {
    fixture([
      { name: 'wrong.code', source: 'unrelated code', line: 1 },
      { name: 'large.tex', source: sourceAt(1000, selected), line: 1 },
    ]);
    fs.writeFileSync(path.join(root, 'not-in-synctex.tex'), selected);
    const references = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.ok(references.every((reference) => reference.matchKind !== 'exact'));
  });

  test('too many candidate files cannot silently truncate competing evidence', async () => {
    fixture([
      { name: 'wrong.code', source: 'unrelated code', line: 1 },
      { name: 'one.tex', source: selected, line: 1 },
      { name: 'two.tex', source: 'unrelated', line: 1 },
      { name: 'three.tex', source: 'unrelated', line: 1 },
      { name: 'four.tex', source: selected, line: 1 },
    ]);
    const references = await resolveSourceReferences(
      pdfPath,
      [probe],
      [root],
      undefined,
      selected,
    );
    assert.ok(references.every((reference) => reference.matchKind !== 'exact'));
  });

  test('preserves real transitions across source files on separate selected pages', async () => {
    fixture([
      { name: 'one.tex', source: 'First selected sentence.', line: 1, page: 1 },
      {
        name: 'two.tex',
        source: 'Second selected sentence.',
        line: 1,
        page: 2,
      },
    ]);
    const references = await resolveSourceReferences(
      pdfPath,
      [probe, { ...probe, page: 2 }],
      [root],
      undefined,
      'First selected sentence. Second selected sentence.',
    );
    assert.strictEqual(references.length, 2);
    assert.ok(references.every((reference) => reference.matchKind !== 'exact'));
    assert.deepStrictEqual(
      references.map((reference) => path.basename(reference.filePath)),
      ['one.tex', 'two.tex'],
    );
  });
});

suite('SyncTeX alternates and partial short-selection context', () => {
  let root: string;
  let pdfPath: string;
  setup(() => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-partial-fallback-')),
    );
    pdfPath = path.join(root, 'main.pdf');
    fs.writeFileSync(pdfPath, '%PDF-1.5\n%%EOF');
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  const unknown = String.fromCharCode(0xe000);
  async function resolve(
    lines: Record<number, string>,
    candidates: number[],
    context = `${unknown}a+b=c`,
  ): Promise<string[]> {
    const content = Array.from(
      { length: 300 },
      (_, index) => lines[index + 1] ?? 'Unrelated placeholder.',
    );
    const file = path.join(root, 'chapter.tex');
    fs.writeFileSync(file, content.join('\n'));
    const scale = (value: number): number => Math.round(value * 65_781.76);
    fs.writeFileSync(
      path.join(root, 'main.synctex'),
      [
        'SyncTeX Version:1',
        `Input:1:${file}`,
        'Output:pdf',
        'Content:',
        '{1',
        `(1,1:${scale(100)},${scale(100)}:${scale(100)},${scale(10)},0`,
        ...candidates.map(
          (line, index) => `x1,${line}:${scale(100 + index * 2)},${scale(100)}`,
        ),
        ')',
        '}1',
      ].join('\n'),
    );
    const start = context.indexOf('a');
    const references = await resolveSourceReferences(
      pdfPath,
      [{ page: 1, x: 100, y: 95 }],
      [root],
      undefined,
      'a',
      'text',
      undefined,
      { text: context, start, end: start + 1 },
    );
    return references.map(
      (reference) => `${reference.matchKind}:${reference.startLine}`,
    );
  }

  test('partial context verifies an occurrence in the primary SyncTeX window', async () => {
    assert.deepStrictEqual(await resolve({ 1: String.raw`$za+b=c$` }, [1]), [
      'exact:1',
    ]);
  });

  test('an alternate window cannot verify partial context the primary found ambiguous', async () => {
    const kinds = await resolve(
      {
        1: String.raw`$xa+b=c$ or $ya+b=c$`,
        100: String.raw`$za+b=c$`,
      },
      [1, 100],
    );
    assert.ok(
      kinds.every((kind) => !kind.startsWith('exact')),
      JSON.stringify(kinds),
    );
  });

  test('a complete neighborhood in an alternate window outranks partial context', async () => {
    const kinds = await resolve(
      { 1: String.raw`$xa+b=q$`, 100: String.raw`$Ka+b=c$` },
      [1, 100],
      'Ka+b=c',
    );
    assert.deepStrictEqual(kinds, ['exact:100']);
  });

  test('ambiguous complete neighborhoods prevent a partial match elsewhere', async () => {
    const kinds = await resolve(
      { 1: String.raw`$Ka+b=c$ or $Ka+b=c$`, 100: String.raw`$xa+b=c$` },
      [1, 100],
      'Ka+b=c',
    );
    assert.ok(
      kinds.every((kind) => !kind.startsWith('exact')),
      JSON.stringify(kinds),
    );
  });

  test('partial context is compared across all SyncTeX neighborhoods', async () => {
    const kinds = await resolve(
      { 1: String.raw`$xa+b=d$`, 100: String.raw`$ya+b=c+d$` },
      [1, 100],
      `${unknown}a+b=c+d`,
    );
    assert.deepStrictEqual(kinds, ['exact:100']);
  });
});
