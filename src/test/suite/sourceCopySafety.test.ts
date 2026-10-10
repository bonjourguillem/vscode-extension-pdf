/* Test doubles intentionally infer their return types. */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { formatSourceReferences, SourceReference } from '../../synctex';

suite('Source clipboard confidence guard', () => {
  function harness(
    references: SourceReference[],
    options: { stale?: boolean; changeDuringCheck?: boolean } = {},
  ) {
    let clipboard = 'keep my existing clipboard';
    const results: { ok: boolean; text: string }[] = [];
    const opened: SourceReference[] = [];
    const statusMessages: string[] = [];
    const exported = {} as {
      PdfPreview: {
        prototype: { handleLatexSourceAction(message: unknown): Promise<void> };
      };
    };
    vm.runInNewContext(
      fs.readFileSync(path.resolve(__dirname, '../../pdfPreview.js'), 'utf8'),
      {
        exports: exported,
        require: (name: string) => {
          if (name === 'vscode') {
            return {
              window: {
                setStatusBarMessage: (text: string) =>
                  statusMessages.push(text),
              },
              env: {
                clipboard: {
                  writeText: (text: string) => {
                    clipboard = text;
                    return Promise.resolve();
                  },
                },
              },
            };
          }
          if (name === './disposable') {
            return { Disposable: class {} };
          }
          if (name === './synctex') {
            return { formatSourceReferences };
          }
          return {};
        },
      },
    );
    const preview = {
      _sourceGeneration: 0,
      _freshness:
        options.stale !== undefined || options.changeDuringCheck
          ? {}
          : undefined,
      updateFreshness: () => {
        if (options.changeDuringCheck) {
          preview._sourceGeneration += 1;
        }
        return Promise.resolve(options.stale ?? false);
      },
      _sourceSelections: new Map([['selection', references]]),
      isPdfSourceProbe: () => true,
      postSourceActionResult: (_id: string, ok: boolean, text: string) => {
        results.push({ ok, text });
      },
      describeReferences: () => 'logic.tex:1',
      pickSourceReference: () => Promise.resolve(references[0]),
      openSourceReference: (ref: SourceReference) => {
        opened.push(ref);
        return Promise.resolve();
      },
    };
    return {
      results,
      opened,
      statusMessages,
      clipboard: () => clipboard,
      run: (action: string, selectionText: string | undefined = 'x⊆y') =>
        exported.PdfPreview.prototype.handleLatexSourceAction.call(preview, {
          requestId: 'selection',
          action,
          selectionText,
          probes: [{ page: 1, x: 10, y: 10 }],
        }),
    };
  }
  function reference(matchKind: SourceReference['matchKind']): SourceReference {
    return {
      matchKind,
      filePath: '/workspace/logic.tex',
      displayPath: 'logic.tex',
      startLine: 1,
      startColumn: 0,
      endLine: 1,
      endColumn: 11,
      excerpt: String.raw`x\subseteq y`,
    };
  }

  test('copies a verified exact match', async () => {
    const h = harness([reference('exact')]);
    await h.run('copy');
    assert.strictEqual(
      h.clipboard(),
      String.raw`x\subseteq y` + '\nlogic.tex:1',
    );
    assert.strictEqual(h.results[0].ok, true);
  });

  test('does not copy a cached exact match after a source change', async () => {
    const h = harness([reference('exact')], { stale: true });
    await h.run('copy');
    assert.strictEqual(h.clipboard(), 'keep my existing clipboard');
    assert.match(h.results[0].text, /Recompile the document/u);
  });

  test('does not use a cached reference invalidated during freshness checking', async () => {
    const h = harness([reference('exact')], { changeDuringCheck: true });
    await h.run('copy');
    assert.strictEqual(h.clipboard(), 'keep my existing clipboard');
    assert.match(h.results[0].text, /source changed/u);
  });

  test('labels even exact text matches approximate when navigating an outdated PDF', async () => {
    const h = harness([reference('exact')], { stale: true });
    await h.run('go-to-source');
    assert.strictEqual(h.opened.length, 1);
    assert.match(h.results[0].text, /approximate/u);
  });

  test('labels positional diagram navigation without authorizing text copying', async () => {
    const h = harness([reference('diagram')]);
    await h.run('go-to-source');
    assert.match(h.results[0].text, /Opened diagram source/u);
    await h.run('copy');
    assert.strictEqual(h.clipboard(), 'keep my existing clipboard');
  });

  test('navigates to an environment boundary without authorizing text copying', async () => {
    const h = harness([reference('boundary')]);
    await h.run('copy');
    assert.strictEqual(h.clipboard(), 'keep my existing clipboard');
    assert.strictEqual(h.results[0].ok, false);
    assert.match(
      h.results[0].text,
      /environment boundary\. The clipboard was not changed/u,
    );
    await h.run('go-to-source');
    assert.strictEqual(h.opened.length, 1);
    assert.match(h.results[1].text, /approximate source location/u);
    assert.match(h.statusMessages[0], /surrounding environment/u);
  });

  for (const matchKind of ['approximate', 'line'] as const) {
    test(`copies ${matchKind} matches with a concise warning`, async () => {
      const h = harness([reference(matchKind)]);
      await h.run('copy');
      assert.strictEqual(
        h.clipboard(),
        String.raw`x\subseteq y` + '\nlogic.tex:1',
      );
      assert.strictEqual(h.results[0].ok, true);
      assert.strictEqual(
        h.results[0].text,
        'Copied approximate source: logic.tex:1. Check before using.',
      );
    });
    test(`still navigates to ${matchKind} matches`, async () => {
      const h = harness([reference(matchKind)]);
      await h.run('go-to-source');
      assert.strictEqual(h.opened.length, 1);
      assert.match(h.results[0].text, /approximate source location/u);
      assert.match(h.statusMessages[0], /Selected text could not be verified/u);
    });
  }

  test('navigation and copying use the same verified source span', async () => {
    const ref = reference('exact');
    const h = harness([ref]);
    await h.run('go-to-source');
    await h.run('copy');
    assert.strictEqual(h.opened[0], ref);
    assert.strictEqual(h.clipboard(), formatSourceReferences(h.opened));
    assert.strictEqual(h.results[0].ok, true);
    assert.doesNotMatch(h.results[0].text, /approximate/u);
    assert.deepStrictEqual(h.statusMessages, []);
  });

  test('copies mixed-confidence source blocks with a warning', async () => {
    const h = harness([reference('exact'), reference('line')]);
    await h.run('copy');
    assert.strictEqual(
      h.clipboard(),
      formatSourceReferences([reference('exact'), reference('line')]),
    );
    assert.strictEqual(h.results[0].ok, true);
    assert.match(h.results[0].text, /Copied approximate source/u);
  });

  test('rejects empty references and over-limit source selections', async () => {
    for (const h of [harness([]), harness([reference('exact')])]) {
      await h.run('copy', 'x'.repeat(20_001));
      assert.strictEqual(h.clipboard(), 'keep my existing clipboard');
      assert.strictEqual(h.results[0].ok, false);
    }
  });

  test('rendered text remains copyable when source recognition fails', async () => {
    const h = harness([reference('line')]);
    await h.run('copy-text', 'q�z');
    assert.strictEqual(h.clipboard(), 'q�z');
    assert.strictEqual(h.results[0].ok, true);
  });
});
