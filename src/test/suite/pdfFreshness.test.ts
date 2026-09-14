import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { PdfFreshnessTracker } from '../../pdfFreshness';

suite('PDF freshness', () => {
  let root: string;
  let pdfPath: string;
  let sourcePath: string;
  let tracker: PdfFreshnessTracker;
  const baseline = new Date('2026-01-01T12:00:00Z');

  function put(relative: string, text: string, seconds = -10): string {
    const filePath = path.join(root, relative);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
    const timestamp = new Date(baseline.getTime() + seconds * 1000);
    fs.utimesSync(filePath, timestamp, timestamp);
    return filePath;
  }

  function synctex(inputs: string[], compressed = false): void {
    const text = [
      'SyncTeX Version:1',
      ...inputs.map((input, index) => `Input:${index + 1}:${input}`),
      'Output:pdf',
      'Content:',
      '{1',
      '}',
    ].join('\n');
    const filePath = put('main.synctex', text);
    if (compressed) {
      fs.writeFileSync(`${filePath}.gz`, zlib.gzipSync(text));
      fs.unlinkSync(filePath);
    }
  }

  setup(() => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-local-freshness-')),
    );
    pdfPath = put('main.pdf', '%PDF-1.5\n%%EOF', 0);
    sourcePath = put('main.tex', 'source');
    tracker = new PdfFreshnessTracker(pdfPath, [root]);
  });

  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test('detects a saved mapped source newer than the PDF and a rebuild', async () => {
    synctex(['./main.tex']);
    assert.strictEqual((await tracker.check()).state, 'fresh');
    put('main.tex', 'changed', 10);
    const stale = await tracker.check();
    assert.strictEqual(stale.state, 'stale');
    assert.deepStrictEqual(stale.changedPaths, [sourcePath]);
    assert.deepStrictEqual(stale.savedChangedPaths, [sourcePath]);
    put('main.pdf', '%PDF-1.5\nrebuilt\n%%EOF', 20);
    assert.strictEqual((await tracker.check()).state, 'fresh');
  });

  test('detects dirty mapped documents and ignores unrelated dirty documents', async () => {
    synctex(['./main.tex'], true);
    const unrelated = put('other.tex', 'other');
    assert.strictEqual((await tracker.check([unrelated])).state, 'fresh');
    assert.strictEqual((await tracker.check([sourcePath])).state, 'stale');
    assert.deepStrictEqual(
      (await tracker.check([sourcePath])).savedChangedPaths,
      [],
    );
    put('main.tex', 'saved change plus a dirty editor', 10);
    assert.deepStrictEqual(
      (await tracker.check([sourcePath])).savedChangedPaths,
      [sourcePath],
    );
    put('main.tex', 'source', -10);
    assert.strictEqual((await tracker.check()).state, 'fresh');
  });

  test('recorder includes graphics and local styles, ignores generated outputs', async () => {
    const graphic = put('images/diagram.pdf', 'graphic');
    put('main.aux', 'generated after PDF', 5);
    const style = put('styles/shared.sty', 'style');
    synctex(['./main.tex', './main.aux']);
    put(
      'main.fls',
      [
        `PWD ${root}`,
        'INPUT main.tex',
        'INPUT main.aux',
        'INPUT images/diagram.pdf',
        'INPUT styles/shared.sty',
        'OUTPUT main.aux',
        'OUTPUT main.pdf',
      ].join('\n'),
    );
    const initial = await tracker.check();
    assert.strictEqual(initial.state, 'fresh');
    assert.deepStrictEqual(
      initial.dependencyPaths.sort(),
      [sourcePath, graphic, style].sort(),
    );
    put('images/diagram.pdf', 'changed image', 10);
    assert.deepStrictEqual((await tracker.check()).changedPaths, [graphic]);
  });

  test('resolves recorder inputs from nested build directory and spaced PWD', async () => {
    const projectRoot = path.join(root, 'Project Name');
    const nestedSource = put('Project Name/chapter.tex', 'chapter');
    const nestedPdf = put('Project Name/build/main.pdf', '%PDF-1.5', 0);
    put(
      'Project Name/build/main.fls',
      `PWD ${projectRoot}\nINPUT chapter.tex\nOUTPUT build/main.pdf\n`,
    );
    const nestedTracker = new PdfFreshnessTracker(nestedPdf, [root]);
    assert.deepStrictEqual((await nestedTracker.check()).dependencyPaths, [
      nestedSource,
    ]);
  });

  test('ignores system and symlink-escaped inputs outside workspace roots', async () => {
    const outside = fs.mkdtempSync(
      path.join(os.tmpdir(), 'pdf-local-external-'),
    );
    try {
      const external = path.join(outside, 'external.sty');
      fs.writeFileSync(external, 'external');
      fs.symlinkSync(external, path.join(root, 'linked.sty'));
      synctex(['./main.tex', external, './linked.sty']);
      assert.deepStrictEqual((await tracker.check()).dependencyPaths, [
        sourcePath,
      ]);
      assert.strictEqual(tracker.isRelevantPath(external), false);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('refreshes dependency mappings when metadata changes', async () => {
    synctex(['./main.tex']);
    await tracker.check();
    const chapter = put('chapter.tex', 'new chapter', 10);
    synctex(['./main.tex', './chapter.tex']);
    const stale = await tracker.check();
    assert.deepStrictEqual(stale.changedPaths, [chapter]);
    assert.strictEqual(tracker.isRelevantPath(chapter), true);
    assert.strictEqual(
      tracker.isRelevantPath(path.join(root, 'main.synctex.gz')),
      true,
    );
  });

  test('missing PDF or missing/unreadable mapping is unknown rather than stale', async () => {
    assert.strictEqual((await tracker.check()).state, 'unknown');
    put('main.synctex.gz', 'not gzip');
    assert.strictEqual((await tracker.check()).state, 'unknown');
    fs.unlinkSync(path.join(root, 'main.synctex.gz'));
    synctex(['./main.tex']);
    await tracker.check();
    fs.unlinkSync(pdfPath);
    assert.strictEqual((await tracker.check()).state, 'unknown');
  });

  test('deleted mapped source is unknown and remains relevant for recreation', async () => {
    synctex(['./main.tex']);
    await tracker.check();
    fs.unlinkSync(sourcePath);
    assert.strictEqual((await tracker.check()).state, 'unknown');
    assert.strictEqual(tracker.isRelevantPath(sourcePath), true);
  });

  test('a source missing before first check does not produce a false fresh state', async () => {
    synctex(['./main.tex', './missing-chapter.tex']);
    const missing = path.join(root, 'missing-chapter.tex');
    assert.strictEqual((await tracker.check()).state, 'unknown');
    assert.strictEqual(tracker.isRelevantPath(missing), true);
    put('missing-chapter.tex', 'restored', 10);
    assert.deepStrictEqual((await tracker.check()).changedPaths, [missing]);
  });

  test('concurrent checks retain each caller dirty snapshot in request order', async () => {
    synctex(['./main.tex']);
    const dirty = [sourcePath];
    const first = tracker.check(dirty);
    dirty.length = 0;
    const second = tracker.check(dirty);
    const results = await Promise.all([first, second]);
    assert.deepStrictEqual(
      results.map((result) => result.state),
      ['stale', 'fresh'],
    );
    assert.strictEqual(tracker.isRelevantPath(sourcePath), true);
  });

  test('SyncTeX modification times alone are not evidence of stale PDF', async () => {
    synctex(['./main.tex']);
    const future = new Date(baseline.getTime() + 60_000);
    fs.utimesSync(path.join(root, 'main.synctex'), future, future);
    assert.strictEqual((await tracker.check()).state, 'fresh');
  });

  test('does not decompress the page contents to discover dependencies', async () => {
    const header = 'SyncTeX Version:1\nInput:1:./main.tex\nContent:\n';
    const largeMap = Buffer.concat([
      Buffer.from(header),
      Buffer.alloc(20 * 1024 * 1024, 'x'),
    ]);
    fs.writeFileSync(
      path.join(root, 'main.synctex.gz'),
      zlib.gzipSync(largeMap),
    );
    assert.deepStrictEqual((await tracker.check()).dependencyPaths, [
      sourcePath,
    ]);
  });
});
