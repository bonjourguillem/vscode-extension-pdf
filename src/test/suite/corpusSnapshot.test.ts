import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

interface SnapshotConfiguration {
  documents: {
    pdf: string;
    roots: string[];
    originalPdf: string;
    snapshot: {
      sourceSha256: string;
      sourceFiles: number;
      stableDuringCopy: boolean;
      newerSourceFiles: string[];
    };
  }[];
}

suite('Frozen PDF corpus snapshots', () => {
  let root: string;
  let project: string;
  let output: string;
  let config: string;
  const script = path.resolve(
    __dirname,
    '../../../../scripts/snapshot-pdf-corpus.cjs',
  );
  const baseline = new Date('2026-01-01T12:00:00Z');

  function put(relative: string, data: string, seconds = -10): string {
    const file = path.join(project, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    const time = new Date(baseline.getTime() + seconds * 1000);
    fs.utimesSync(file, time, time);
    return file;
  }

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-corpus-snapshot-test-'));
    project = path.join(root, 'original');
    output = path.join(root, 'snapshot');
    config = path.join(root, 'input.json');
    put('main.pdf', '%PDF-1.5\nfixture\n%%EOF\n', 0);
    put('main.synctex', 'SyncTeX Version:1\nInput:1:./main.tex\nContent:\n', 0);
    put('main.tex', 'Original source.');
    put('style.sty', 'Local style.', 10);
    fs.writeFileSync(
      config,
      JSON.stringify({
        documents: [
          {
            name: 'fixture',
            pdf: path.join(project, 'main.pdf'),
            roots: [project],
          },
        ],
      }),
    );
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));

  function run(preload?: string): ReturnType<typeof spawnSync> {
    const args = [
      ...(preload ? ['--require', preload] : []),
      script,
      '--config',
      config,
      '--directory',
      output,
    ];
    return spawnSync(process.execPath, args, {
      encoding: 'utf8',
      timeout: 15_000,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
  }

  function readSnapshot(): SnapshotConfiguration {
    return JSON.parse(
      fs.readFileSync(path.join(output, 'corpus.json'), 'utf8'),
    ) as SnapshotConfiguration;
  }

  function assertNoPartialSnapshot(): void {
    assert.ok(!fs.existsSync(path.join(output, 'fixture')));
    assert.ok(!fs.existsSync(path.join(output, 'corpus.json')));
    assert.ok(
      !fs.readdirSync(output).some((name) => name.startsWith('.snapshot-')),
    );
  }

  test('copies stable PDF/source bytes, preserves source timestamps, and hashes copied input files', () => {
    const originalFiles = ['main.pdf', 'main.synctex', 'main.tex', 'style.sty'];
    const originals = originalFiles.map((name) => ({
      name,
      data: fs.readFileSync(path.join(project, name)),
      mtime: fs.statSync(path.join(project, name)).mtimeMs,
    }));
    const originalConfig = fs.readFileSync(config, 'utf8');
    const result = run();
    assert.strictEqual(result.status, 0, String(result.stderr));
    const [document] = readSnapshot().documents;
    const destination = path.join(output, 'fixture');
    assert.strictEqual(document.originalPdf, path.join(project, 'main.pdf'));
    assert.strictEqual(document.pdf, path.join(destination, 'main.pdf'));
    assert.deepStrictEqual(document.roots, [destination]);
    assert.strictEqual(document.snapshot.stableDuringCopy, true);
    assert.strictEqual(document.snapshot.sourceFiles, 2);
    assert.deepStrictEqual(document.snapshot.newerSourceFiles, ['style.sty']);
    const expectedHash = crypto.createHash('sha256');
    for (const name of ['main.tex', 'style.sty']) {
      expectedHash
        .update(name)
        .update('\0')
        .update(fs.readFileSync(path.join(destination, name)));
    }
    assert.strictEqual(
      document.snapshot.sourceSha256,
      expectedHash.digest('hex'),
    );
    for (const original of originals) {
      assert.deepStrictEqual(
        fs.readFileSync(path.join(destination, original.name)),
        original.data,
      );
      assert.deepStrictEqual(
        fs.readFileSync(path.join(project, original.name)),
        original.data,
      );
      assert.strictEqual(
        fs.statSync(path.join(project, original.name)).mtimeMs,
        original.mtime,
      );
      assert.strictEqual(
        fs.statSync(path.join(destination, original.name)).mtimeMs,
        original.mtime,
      );
    }
    assert.strictEqual(fs.readFileSync(config, 'utf8'), originalConfig);
  });

  test('rejects a nonempty destination instead of retaining obsolete source files', () => {
    const destination = path.join(output, 'fixture');
    fs.mkdirSync(destination, { recursive: true });
    fs.writeFileSync(
      path.join(destination, 'obsolete.tex'),
      'keep this existing file',
    );
    const result = run();
    assert.notStrictEqual(result.status, 0);
    assert.match(String(result.stderr), /destination is not empty/u);
    assert.deepStrictEqual(fs.readdirSync(destination), ['obsolete.tex']);
    assert.strictEqual(
      fs.readFileSync(path.join(destination, 'obsolete.tex'), 'utf8'),
      'keep this existing file',
    );
    assert.ok(!fs.existsSync(path.join(output, 'corpus.json')));
  });

  test('does not publish an incomplete PDF and cleans failed attempts', () => {
    put('main.pdf', '%PDF-1.5\ntruncated during compilation', 0);
    const result = run();
    assert.notStrictEqual(result.status, 0);
    assert.match(String(result.stderr), /retry after compilation/u);
    assertNoPartialSnapshot();
  });

  test('retries a changed inventory without retaining a source deleted after its first copy', () => {
    const removed = put('removed.tex', 'disappears during copy');
    const trigger = path.join(project, 'style.sty');
    const preload = path.join(root, 'delete-during-copy.cjs');
    fs.writeFileSync(
      preload,
      `const fs=require('fs');const original=fs.copyFileSync;let changed=false;
fs.copyFileSync=function(source,target,...options){const result=original.call(this,source,target,...options);if(!changed&&source===${JSON.stringify(trigger)}){changed=true;fs.unlinkSync(${JSON.stringify(removed)});}return result;};`,
    );
    const result = run(preload);
    assert.strictEqual(result.status, 0, String(result.stderr));
    const [document] = readSnapshot().documents;
    assert.strictEqual(document.snapshot.sourceFiles, 2);
    assert.ok(!fs.existsSync(path.join(output, 'fixture', 'removed.tex')));
    assert.ok(
      !fs.readdirSync(output).some((name) => name.startsWith('.snapshot-')),
    );
  });

  test('a source removed before its copied timestamp is read fails without publishing partial files', () => {
    const removed = put('removed.tex', 'removed immediately after copying');
    const preload = path.join(root, 'remove-before-stat.cjs');
    fs.writeFileSync(
      preload,
      `const fs=require('fs');const original=fs.copyFileSync;let changed=false;
fs.copyFileSync=function(source,target,...options){const result=original.call(this,source,target,...options);if(!changed&&source===${JSON.stringify(removed)}){changed=true;fs.unlinkSync(source);}return result;};`,
    );
    const result = run(preload);
    assert.notStrictEqual(result.status, 0);
    assert.match(String(result.stderr), /ENOENT/u);
    assertNoPartialSnapshot();
  });

  test('includes a source added during copying only after a stable retry', () => {
    const trigger = path.join(project, 'main.tex');
    const added = path.join(project, 'added.tex');
    const preload = path.join(root, 'add-during-copy.cjs');
    fs.writeFileSync(
      preload,
      `const fs=require('fs');const original=fs.copyFileSync;let changed=false;
fs.copyFileSync=function(source,target,...options){const result=original.call(this,source,target,...options);if(!changed&&source===${JSON.stringify(trigger)}){changed=true;fs.writeFileSync(${JSON.stringify(added)},'new source');}return result;};`,
    );
    const result = run(preload);
    assert.strictEqual(result.status, 0, String(result.stderr));
    assert.strictEqual(readSnapshot().documents[0].snapshot.sourceFiles, 3);
    assert.strictEqual(
      fs.readFileSync(path.join(output, 'fixture', 'added.tex'), 'utf8'),
      'new source',
    );
  });
});
