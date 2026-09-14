/* Test doubles intentionally infer their return types. */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import type { PdfFreshnessStatus } from '../../pdfFreshness';
import type { SourceReference } from '../../synctex';

interface PreviewMethods {
  updateFreshness(): Promise<boolean>;
  openSourceReference(
    reference: SourceReference,
    generation?: number,
  ): Promise<void>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function productionMethods(vscode: object): PreviewMethods {
  const exported = {} as { PdfPreview: { prototype: PreviewMethods } };
  vm.runInNewContext(
    fs.readFileSync(path.resolve(__dirname, '../../pdfPreview.js'), 'utf8'),
    {
      exports: exported,
      require: (name: string) => {
        if (name === 'vscode') {
          return vscode;
        }
        if (name === './disposable') {
          return { Disposable: class {} };
        }
        return {};
      },
    },
  );
  return exported.PdfPreview.prototype;
}

function freshness(
  state: PdfFreshnessStatus['state'],
  reason?: string,
): PdfFreshnessStatus {
  return {
    state,
    reason,
    changedPaths: [],
    savedChangedPaths:
      state === 'stale' && !reason?.includes('unsaved')
        ? ['/workspace/main.tex']
        : [],
    dependencyPaths: ['/workspace/main.tex'],
  };
}

suite('PDF preview asynchronous lifecycle', () => {
  function freshnessHarness() {
    const pending: ReturnType<typeof deferred<PdfFreshnessStatus>>[] = [];
    const messages: { state: string; message: string; stale: boolean }[] = [];
    const checks: string[][] = [];
    const methods = productionMethods({
      workspace: {
        textDocuments: [
          { uri: { fsPath: '/workspace/main.tex' }, isDirty: true },
          { uri: { fsPath: '/workspace/clean.tex' }, isDirty: false },
        ],
      },
    });
    const preview = {
      _freshnessRequest: 0,
      _sourceGeneration: 0,
      _freshnessInitialized: false,
      _previewState: 'Visible',
      _pdfTemporarilyUnavailable: false,
      _freshness: {
        check(dirty: string[]) {
          checks.push(dirty);
          const next = deferred<PdfFreshnessStatus>();
          pending.push(next);
          return next.promise;
        },
      },
      webviewEditor: {
        webview: {
          postMessage: (message: (typeof messages)[number]) =>
            messages.push(message),
        },
      },
    };
    return {
      preview,
      pending,
      messages,
      checks,
      update: () => methods.updateFreshness.call(preview),
    };
  }

  test('a slow older clean check cannot clear the newer stale warning', async () => {
    const h = freshnessHarness();
    const older = h.update();
    const newer = h.update();
    h.pending[1].resolve(freshness('stale'));
    assert.strictEqual(await newer, true);
    h.pending[0].resolve(freshness('fresh'));
    assert.strictEqual(await older, false);
    assert.strictEqual(h.messages.length, 1);
    assert.strictEqual(h.messages[0].state, 'stale');
    assert.strictEqual(h.messages[0].message, 'Recompile the document !');
    assert.strictEqual(h.preview._freshnessInitialized, true);
    assert.deepStrictEqual(Array.from(h.checks[0]), ['/workspace/main.tex']);
  });

  test('unsaved changes block source copying without showing a recompile warning', async () => {
    const h = freshnessHarness();
    const check = h.update();
    h.pending[0].resolve(
      freshness('stale', 'The LaTeX project has unsaved source changes.'),
    );
    assert.strictEqual(await check, true);
    assert.strictEqual(h.messages[0].stale, false);
    assert.strictEqual(h.messages[0].message, '');
  });

  test('source changes invalidate a pending check before first initialization', async () => {
    const h = freshnessHarness();
    const result = h.update();
    h.preview._sourceGeneration += 1;
    h.pending[0].resolve(freshness('fresh'));
    await result;
    assert.deepStrictEqual(h.messages, []);
    assert.strictEqual(h.preview._freshnessInitialized, false);
  });

  test('a disposed panel receives no late freshness result', async () => {
    const h = freshnessHarness();
    const result = h.update();
    h.preview._previewState = 'Disposed';
    h.pending[0].resolve(freshness('stale'));
    await result;
    assert.deepStrictEqual(h.messages, []);
  });

  test('temporary PDF unavailability prevents source copy even with clean inputs', async () => {
    const h = freshnessHarness();
    h.preview._pdfTemporarilyUnavailable = true;
    const result = h.update();
    h.pending[0].resolve(freshness('fresh'));
    assert.strictEqual(await result, true);
    assert.match(h.messages[0].message, /PDF unavailable/u);
  });

  function navigationHarness() {
    const opened = deferred<{
      lineCount: number;
      lineAt(line: number): { text: string };
    }>();
    const shown: {
      selection: {
        startLine: number;
        startColumn: number;
        endLine: number;
        endColumn: number;
      };
    }[] = [];
    const methods = productionMethods({
      workspace: { openTextDocument: () => opened.promise },
      Uri: { file: (fsPath: string) => ({ fsPath }) },
      Range: class {
        constructor(
          public startLine: number,
          public startColumn: number,
          public endLine: number,
          public endColumn: number,
        ) {}
      },
      window: {
        showTextDocument: (
          _document: unknown,
          options: (typeof shown)[number],
        ) => {
          shown.push(options);
          return Promise.resolve();
        },
      },
    });
    const preview = { _sourceGeneration: 3, webviewEditor: { viewColumn: 2 } };
    const document = {
      lineCount: 2,
      lineAt(line: number) {
        assert.ok(
          line === 0 || line === 1,
          `Attempted out-of-bounds line ${line}`,
        );
        return { text: line === 0 ? 'first' : 'end' };
      },
    };
    const reference: SourceReference = {
      filePath: '/workspace/main.tex',
      displayPath: 'main.tex',
      startLine: 209,
      endLine: 217,
      startColumn: 100,
      endColumn: 200,
      excerpt: 'old document text',
      matchKind: 'approximate',
    };
    return {
      opened,
      shown,
      preview,
      document,
      reference,
      open: () => methods.openSourceReference.call(preview, reference, 3),
    };
  }

  test('navigation clamps an old source span beyond the end of a shortened document', async () => {
    const h = navigationHarness();
    const opening = h.open();
    h.opened.resolve(h.document);
    await opening;
    const selection = h.shown[0].selection;
    assert.deepStrictEqual(
      [
        selection.startLine,
        selection.startColumn,
        selection.endLine,
        selection.endColumn,
      ],
      [1, 3, 1, 3],
    );
  });

  test('navigation clamps negative source positions to the beginning', async () => {
    const h = navigationHarness();
    h.reference.startLine = -2;
    h.reference.endLine = -1;
    h.reference.startColumn = -3;
    h.reference.endColumn = -4;
    const opening = h.open();
    h.opened.resolve(h.document);
    await opening;
    const selection = h.shown[0].selection;
    assert.deepStrictEqual(
      [
        selection.startLine,
        selection.startColumn,
        selection.endLine,
        selection.endColumn,
      ],
      [0, 0, 0, 0],
    );
  });

  test('source edits while openTextDocument awaits cancel navigation', async () => {
    const h = navigationHarness();
    const opening = h.open();
    h.preview._sourceGeneration += 1;
    h.opened.resolve(h.document);
    await assert.rejects(opening, /source changed while opening/u);
    assert.deepStrictEqual(h.shown, []);
  });
});
