import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

interface Entry {
  name: string;
  pdf: string;
  roots: string[];
  snapshot?: { sourceSha256?: string; sourceFiles?: number };
}

interface InputState {
  pdf: { sha256: string };
  synctex: { sha256: string };
  sourceSha256: string;
  sourceFiles: number;
}

const helper =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../../../scripts/audit-input-state.cjs') as {
    captureAuditInputs(entry: Entry): InputState;
    verifyAuditInputs(entry: Entry, before: InputState): InputState;
  };
const configurationHelper =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../../../../scripts/corpus-files.cjs') as {
    readCorpusConfig(filename: string): { documents: Entry[] };
  };

suite('Corpus input stability', () => {
  let root: string;
  let source: string;
  let synctex: string;
  let entry: Entry;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-corpus-inputs-'));
    source = path.join(root, 'fixture.tex');
    synctex = path.join(root, 'fixture.synctex');
    entry = {
      name: 'fixture',
      pdf: path.join(root, 'fixture.pdf'),
      roots: [root],
    };
    fs.writeFileSync(source, 'original source');
    fs.writeFileSync(entry.pdf, '%PDF-1.4 original PDF %%EOF');
    fs.writeFileSync(synctex, 'original SyncTeX');
  });

  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test('records actual source, PDF and SyncTeX hashes and verifies unchanged inputs', () => {
    const before = helper.captureAuditInputs(entry);
    assert.match(before.sourceSha256, /^[0-9a-f]{64}$/u);
    assert.match(before.pdf.sha256, /^[0-9a-f]{64}$/u);
    assert.match(before.synctex.sha256, /^[0-9a-f]{64}$/u);
    assert.notStrictEqual(before.pdf.sha256, before.synctex.sha256);
    entry.snapshot = {
      sourceSha256: before.sourceSha256,
      sourceFiles: before.sourceFiles,
    };
    assert.deepStrictEqual(helper.captureAuditInputs(entry), before);
    assert.deepStrictEqual(helper.verifyAuditInputs(entry, before), before);
  });

  test('resolves corpus paths relative to configuration instead of the process directory', () => {
    const configuration = path.join(root, 'corpus.json');
    fs.writeFileSync(
      configuration,
      JSON.stringify({
        documents: [{ name: 'fixture', pdf: 'fixture.pdf', roots: ['.'] }],
      }),
    );
    const loaded =
      configurationHelper.readCorpusConfig(configuration).documents[0];
    assert.strictEqual(loaded.pdf, entry.pdf);
    assert.deepStrictEqual(loaded.roots, [root]);
  });

  test('rejects source edits before audit even if configuration still claims the original hash', () => {
    entry.snapshot = {
      sourceSha256: helper.captureAuditInputs(entry).sourceSha256,
    };
    fs.writeFileSync(source, 'changed source');
    assert.throws(
      () => helper.captureAuditInputs(entry),
      /configured snapshot/u,
    );
  });

  test('rejects a forged source file inventory in configuration', () => {
    entry.snapshot = { sourceFiles: 200 };
    assert.throws(() => helper.captureAuditInputs(entry), /inventory/u);
  });

  test('detects same-length source changes with restored timestamps during audit', () => {
    const before = helper.captureAuditInputs(entry);
    const stat = fs.statSync(source);
    fs.writeFileSync(source, 'modified source');
    fs.utimesSync(source, stat.atime, stat.mtime);
    assert.throws(
      () => helper.verifyAuditInputs(entry, before),
      /Sources changed/u,
    );
  });

  test('detects added and removed source files', () => {
    const before = helper.captureAuditInputs(entry);
    const added = path.join(root, 'extra.sty');
    fs.writeFileSync(added, 'new style');
    assert.throws(
      () => helper.verifyAuditInputs(entry, before),
      /Sources changed/u,
    );
    fs.rmSync(added);
    fs.rmSync(source);
    assert.throws(
      () => helper.verifyAuditInputs(entry, before),
      /Sources changed/u,
    );
  });

  for (const kind of ['PDF', 'SyncTeX']) {
    test(`detects changed ${kind} bytes even with the same size and restored timestamps`, () => {
      const filename = kind === 'PDF' ? entry.pdf : synctex;
      const before = helper.captureAuditInputs(entry);
      const stat = fs.statSync(filename);
      const bytes = fs.readFileSync(filename);
      bytes[bytes.length - 1] ^= 1;
      fs.writeFileSync(filename, bytes);
      fs.utimesSync(filename, stat.atime, stat.mtime);
      assert.throws(
        () => helper.verifyAuditInputs(entry, before),
        new RegExp(`${kind} changed`, 'u'),
      );
    });
  }

  test('detects replacement of the preferred SyncTeX sidecar', () => {
    const before = helper.captureAuditInputs(entry);
    fs.writeFileSync(`${synctex}.gz`, 'new compressed SyncTeX');
    assert.throws(
      () => helper.verifyAuditInputs(entry, before),
      /SyncTeX changed/u,
    );
  });

  test('requires a SyncTeX sidecar before auditing', () => {
    fs.rmSync(synctex);
    assert.throws(() => helper.captureAuditInputs(entry), /No SyncTeX/u);
  });
});
