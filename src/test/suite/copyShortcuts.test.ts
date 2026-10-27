/* Browser doubles intentionally infer their return types. */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';

suite('PDF copy shortcuts', () => {
  function harness() {
    const listeners = new Map<string, (event: unknown) => void>();
    const messages: { action: string; selectionText: string }[] = [];
    let selected = true;
    const rect = {
      left: 50,
      right: 200,
      top: 100,
      bottom: 112,
      width: 150,
      height: 12,
    };
    const pageRect = { left: 0, right: 600, top: 0, bottom: 800 };
    const element = () => ({
      setAttribute() {},
      append() {},
      addEventListener() {},
      classList: { add() {}, remove() {}, toggle() {} },
      style: {},
      getBoundingClientRect: () => rect,
    });
    const pageElement = { dataset: { pageNumber: '1' } };
    const context = vm.createContext({
      acquireVsCodeApi: () => ({
        postMessage: (message: (typeof messages)[number]) =>
          messages.push(message),
      }),
      NodeFilter: { SHOW_TEXT: 4 },
      Node: { TEXT_NODE: 3 },
      document: {
        createTreeWalker: () => ({ nextNode: () => false }),
        createElement: element,
        body: { append() {} },
        addEventListener: (name: string, listener: (event: unknown) => void) =>
          listeners.set(name, listener),
        querySelectorAll: () => [
          { ...pageElement, getBoundingClientRect: () => pageRect },
        ],
      },
      window: {
        addEventListener() {},
        innerWidth: 1000,
        innerHeight: 1000,
        getSelection: () => ({
          isCollapsed: !selected,
          rangeCount: selected ? 1 : 0,
          toString: () => (selected ? 'M, s |= t1 = t2' : ''),
          getRangeAt: () => ({
            commonAncestorContainer: { nodeType: 1 },
            getClientRects: () => [rect],
          }),
        }),
      },
      PdfSelectionProbes: {
        groupSelectionRects: () => [
          { ...rect, page: { element: pageElement } },
        ],
        sampleEvenly: (values: unknown[]) => values,
      },
      CanvasRenderingContext2D: class {
        fillText() {}
        strokeText() {}
      },
      PDFViewerApplication: {
        load() {},
        pdfViewer: {
          getPageView: () => ({
            div: {
              querySelector: () => ({ getBoundingClientRect: () => pageRect }),
            },
            pdfPage: { view: [0, 0, 600, 800] },
            getPagePoint: (x: number, y: number) => [x, 800 - y],
          }),
        },
      },
    });
    const script = fs.readFileSync(
      path.resolve(__dirname, '../../../../lib/main.js'),
      'utf8',
    );
    // Expose the actual installer within its closure, without starting PDF.js.
    vm.runInContext(
      script.replace(
        '}());',
        'globalThis.install = installLatexSourceActions; }());',
      ),
      context,
    );
    const handleMessage = vm.runInContext('install()', context) as (
      message: unknown,
    ) => boolean;
    return {
      messages,
      complete: () => {
        const message = messages[messages.length - 1];
        handleMessage({
          ...message,
          type: 'latex-source-action-result',
          ok: true,
        });
      },
      deselect: () => {
        selected = false;
      },
      press(
        shiftKey = false,
        ctrlKey = false,
        editable = false,
        repeat = false,
      ) {
        let prevented = false;
        listeners.get('keydown')?.({
          metaKey: !ctrlKey,
          ctrlKey,
          shiftKey,
          altKey: false,
          key: shiftKey ? 'C' : 'c',
          repeat,
          target: { closest: () => editable, isContentEditable: false },
          preventDefault: () => {
            prevented = true;
          },
          stopImmediatePropagation() {},
        });
        return prevented;
      },
    };
  }

  test('Cmd+C copies source and Cmd+Shift+C copies rendered text', () => {
    const h = harness();
    assert.ok(h.press());
    assert.strictEqual(h.messages[0].action, 'copy');
    h.complete();
    assert.ok(h.press(true));
    assert.strictEqual(h.messages[1].action, 'copy-text');
    assert.strictEqual(h.messages[1].selectionText, 'M, s |= t1 = t2');
  });

  test('Ctrl shortcuts use the same actions', () => {
    const h = harness();
    assert.ok(h.press(false, true));
    h.complete();
    assert.ok(h.press(true, true));
    assert.deepStrictEqual(
      h.messages.map((message) => message.action),
      ['copy', 'copy-text'],
    );
  });

  test('leaves input fields and absent PDF selections alone', () => {
    const h = harness();
    assert.strictEqual(h.press(false, false, true), false);
    h.deselect();
    assert.strictEqual(h.press(), false);
    assert.strictEqual(h.messages.length, 0);
  });

  test('suppresses key repeats without accidentally performing a normal copy', () => {
    const h = harness();
    assert.ok(h.press(false, false, false, true));
    assert.strictEqual(h.messages.length, 0);
  });

  test('prevents duplicate requests while a source copy is still running', () => {
    const h = harness();
    assert.ok(h.press());
    assert.ok(h.press());
    assert.strictEqual(h.messages.length, 1);
    h.complete();
    assert.ok(h.press());
    assert.strictEqual(h.messages.length, 2);
  });

  test('rendered-text copy bypasses SyncTeX and preserves long selections', async () => {
    const copied: string[] = [];
    const results: boolean[] = [];
    const exported = {} as {
      PdfPreview: {
        prototype: { handleLatexSourceAction(message: unknown): Promise<void> };
      };
    };
    const script = fs.readFileSync(
      path.resolve(__dirname, '../../pdfPreview.js'),
      'utf8',
    );
    vm.runInNewContext(script, {
      exports: exported,
      require: (name: string) => {
        if (name === 'vscode') {
          return {
            env: {
              clipboard: {
                writeText: (value: string) => {
                  copied.push(value);
                  return Promise.resolve();
                },
              },
            },
          };
        }
        if (name === './disposable') {
          return { Disposable: class {} };
        }
        // No filesystem, workspace, or SyncTeX service is available here.
        return {};
      },
    });
    const preview = {
      isPdfSourceProbe: () => true,
      postSourceActionResult: (_id: string, ok: boolean) => {
        results.push(ok);
      },
    };
    const selectionText = 'PDF text\n'.repeat(3000);
    await exported.PdfPreview.prototype.handleLatexSourceAction.call(preview, {
      requestId: 'text-copy',
      action: 'copy-text',
      selectionText,
      probes: [{ page: 1, x: 10, y: 10 }],
    });
    assert.deepStrictEqual(copied, [selectionText]);
    assert.deepStrictEqual(results, [true]);
  });
});
