/* Browser regression checks using the shipped PDF.js viewer and extension HTML.
 * npm install --no-save playwright; then node scripts/test-webview.cjs
 * PLAYWRIGHT_MODULE_PATH / BROWSER_EXECUTABLE may select existing installations.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { AsyncLocalStorage } = require('node:async_hooks');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');

const root = path.resolve(__dirname, '..');
const backend = path.join(root, 'out/src/pdfPreview.js');
const defaults = {
  'default.cursor': 'select',
  'default.scale': '1.0',
  'default.sidebar': false,
  'default.scrollMode': 'vertical',
  'default.spreadMode': 'none',
};
const uri = (value) => ({ path: value, fsPath: value, toString: () => value });
const sourceRequests = new AsyncLocalStorage();
const vscode = {
  Uri: { file: uri },
  workspace: { getConfiguration: () => ({ get: (key, fallback) => defaults[key] ?? fallback }) },
  env: { clipboard: { writeText: async (value) => { sourceRequests.getStore().clipboardText = value; } } },
  window: { setStatusBarMessage() {} },
};
const exported = {};
const backendRequire = createRequire(backend);
vm.runInNewContext(fs.readFileSync(backend, 'utf8'), {
  exports: exported,
  Error,
  require: (name) => name === 'vscode' ? vscode :
    name === './latexBuild' ? {} :
    name === './disposable' ? { Disposable: class {} } : backendRequire(name),
});

function fixturePdf(pageCount, revision) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pageCount} /Kids [${Array.from({ length: pageCount }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let i = 0; i < pageCount; i++) {
    const stream = `BT /F1 16 Tf 50 700 Td (Selected source text. Page ${i + 1}. Revision ${revision}.) Tj ET 200 520 m 300 520 l 300 570 l S`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 ${i % 2 ? 900 : 800}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  return serializePdf(objects, revision);
}

// Lines of Courier glyphs, each turned by its own small angle that varies
// smoothly along the line, as in LaTeX documents styled as handwriting.
function turnedGlyphPdf(text, lines) {
  let stream = '';
  for (let line = 0; line < lines; line++) {
    let x = 40;
    const y = 740 - line * 16;
    for (const char of text) {
      if (char !== ' ') {
        const angle = 0.03 * Math.sin(x / 7 + line);
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)].map(value => value.toFixed(5));
        stream += `q ${cos} ${sin} ${-sin} ${cos} ${x} ${y} cm BT /F1 10 Tf 0 0 Td (${char}) Tj ET Q\n`;
      }
      x += 6;
    }
  }
  return serializePdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [4 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ], 1);
}

function serializePdf(objects, revision) {
  let output = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(output));
    output += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) output += `${String(offset).padStart(10, '0')} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /ID [<${String(revision).padStart(32, '0')}> <${String(revision).padStart(32, '0')}>] >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(output);
}

(async () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-webview-source-'));
  const fixtureSource = path.join(fixtureRoot, 'fixture.tex');
  const sourceText = String.raw`\textbf{Selected source text. Page 1. Revision 1.}

\begin{tikzpicture}
\draw (0,0) -- (1,0) -- (1,1);
\end{tikzpicture}`;
  fs.writeFileSync(fixtureSource, sourceText);
  fs.writeFileSync(path.join(fixtureRoot, 'fixture.pdf'), fixturePdf(5, 1));
  const unit = value => Math.round(value * 65781.76);
  fs.writeFileSync(path.join(fixtureRoot, 'fixture.synctex'), [
    `Input:1:${fixtureSource}`,
    '{1',
    `[1,1:0,0:${unit(600)},${unit(16)},0`,
    `h1,1:${unit(50)},${unit(100)}:${unit(450)}`,
    ']',
    `[1,5:0,0:${unit(600)},${unit(50)},0`,
    `h1,5:${unit(200)},${unit(280)}:${unit(100)}`,
    ']',
    '}1',
    // Page 2 draws the same text and path; its line box and packaged picture
    // box locate the paragraph and the diagram blocks. The line box stays
    // under a third of the tiny 50pt body box found on page 1.
    '{2',
    `[1,5:0,0:${unit(600)},${unit(900)},0`,
    `(1,1:${unit(50)},${unit(200)}:${unit(350)},${unit(8)},${unit(2)}`,
    `x1,1:${unit(50)},${unit(200)}`,
    ')',
    `(1,5:${unit(200)},${unit(380)}:${unit(100)},${unit(50)},0`,
    ')',
    ']',
    '}2',
  ].join('\n'));
  vscode.workspace.workspaceFolders = [{ uri: uri(fixtureRoot) }];
  // Use the production backend, SyncTeX parser, source matcher, and formatting.
  // Only the VS Code host transport, editor UI, and native clipboard are adapted.
  const preview = Object.assign(Object.create(exported.PdfPreview.prototype), {
    resource: uri(path.join(fixtureRoot, 'fixture.pdf')),
    _sourceSelections: new Map(),
    _sourceGeneration: 0,
    _sourceBlocks: [],
    isPdfSourceProbe: value => value && Number.isFinite(value.page) && value.page >= 1 && Number.isFinite(value.x) && Number.isFinite(value.y),
    webviewEditor: { webview: { postMessage: message => sourceRequests.getStore().messages.push(message) } },
    openSourceReference: async reference => { sourceRequests.getStore().openedSource = reference; },
  });
  let externalPdf;
  let revision = 1;
  let pageCount = 5;
  let unavailable = false;
  let origin;
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    response.setHeader('Cache-Control', 'no-store');
    if ((pathname === '/source-action' || pathname === '/source-block') && request.method === 'POST') {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        const result = { messages: [] };
        sourceRequests.run(result, async () => {
          try {
            if (pathname === '/source-block') await preview.copySourceBlock(JSON.parse(body));
            else await preview.handleLatexSourceAction(JSON.parse(body));
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify(result));
          } catch (error) {
            response.writeHead(500).end(String(error));
          }
        });
      });
    } else if (pathname === '/') {
      const html = exported.PdfPreview.prototype.getWebviewContents.call({
        extensionRoot: uri(root),
        resource: uri('/fixture.pdf'),
        webviewEditor: { webview: {
          cspSource: origin,
          asWebviewUri: (value) => uri(origin + (value.path.startsWith(root) ? value.path.slice(root.length) : value.path)),
        } },
      });
      response.setHeader('Content-Type', 'text/html');
      response.end(html);
    } else if (pathname === '/fixture.pdf') {
      if (unavailable) {
        response.writeHead(503).end('PDF is being rebuilt'); return;
      }
      response.setHeader('Content-Type', 'application/pdf');
      response.end(externalPdf || fixturePdf(pageCount, revision));
    } else if (pathname.startsWith('/lib/')) {
      const filename = path.resolve(root, '.' + pathname);
      if (!filename.startsWith(root + path.sep) || !fs.existsSync(filename)) {
        response.writeHead(404).end(); return;
      }
      const type = { '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(filename)];
      if (type) response.setHeader('Content-Type', type);
      fs.createReadStream(filename).pipe(response);
    } else response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE || undefined });
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('PAGE ERROR', error); });
    await page.addInitScript(() => {
      window.sentMessages = [];
      window.receivedMessages = [];
      window.acquireVsCodeApi = () => ({
        getState: () => JSON.parse(sessionStorage.getItem('webview-state') || 'null'),
        setState: value => sessionStorage.setItem('webview-state', JSON.stringify(value)),
        postMessage: message => {
          window.sentMessages.push(message);
          if (message.type !== 'latex-source-action' && message.type !== 'copy-source-block') return;
          fetch(message.type === 'copy-source-block' ? '/source-block' : '/source-action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message) })
            .then(response => response.json())
            .then(async result => {
              if (Object.hasOwn(result, 'clipboardText')) await navigator.clipboard.writeText(result.clipboardText);
              if (result.openedSource) window.openedSource = result.openedSource;
              for (const response of result.messages) {
                window.receivedMessages.push(response);
                window.postMessage(response);
              }
            }).catch(error => { throw error; });
        },
      });
    });
    await page.goto(origin);
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    assert.equal(await page.evaluate(() => PDFViewerApplication.pdfViewer.currentScale), 1,
      'The configured default scale 1.0 must render at 100%');
    await page.waitForFunction(() => [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span:not(.markedContent)')]
      .some(span => span.textContent.includes('Selected source text')));
    await page.evaluate(() => {
      const text = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span:not(.markedContent)')]
        .find(span => span.textContent.includes('Selected source text'));
      const range = document.createRange();
      range.selectNodeContents(text);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      text.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.getByRole('button', { name: 'Copy source', exact: true }).click();
    await page.waitForFunction(() => receivedMessages.some(message => message.ok));
    const expectedSourceCopy = sourceText.split('\n')[0] + '\nfixture.tex:1';
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expectedSourceCopy);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Copy source');
    console.log('PASS actual Copy source button resolves through backend and copies LaTeX plus source path');

    const completedCopies = await page.evaluate(() => receivedMessages.length);
    await page.keyboard.press('Meta+c');
    await page.waitForFunction(count => receivedMessages.length === count + 1, completedCopies);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expectedSourceCopy);
    await page.getByRole('button', { name: 'Copy source', exact: true }).click();
    await page.waitForFunction(count => receivedMessages.length === count + 2, completedCopies);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expectedSourceCopy);
    console.log('PASS Cmd+C and repeated Copy source button clicks return the identical verified excerpt');

    const copied = await page.evaluate(() => sentMessages.filter(message => message.action === 'copy').length);
    await page.evaluate(() => document.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true })));
    await page.waitForFunction((count) => receivedMessages.filter(message => message.ok).length === count + 1, copied);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expectedSourceCopy);
    console.log('PASS native Copy event uses the same source-copy action');

    fs.writeFileSync(fixtureSource, 'Completely unrelated source content.');
    preview.invalidateSourceSelections();
    const beforeApproximateCopy = await page.evaluate(() => receivedMessages.length);
    await page.keyboard.press('Meta+c');
    await page.waitForFunction(count => receivedMessages.length === count + 1, beforeApproximateCopy);
    assert.equal(await page.evaluate(() => receivedMessages.at(-1).ok), true);
    assert.equal(await page.evaluate(() => receivedMessages.at(-1).message), 'Copied approximate source: fixture.tex, line 1. Check before using.');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Completely unrelated source content.\nfixture.tex:1');
    await page.keyboard.press('Meta+Shift+c');
    await page.waitForFunction(count => receivedMessages.length === count + 2, beforeApproximateCopy);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Selected source text. Page 1. Revision 1.');
    fs.writeFileSync(fixtureSource, sourceText);
    preview.invalidateSourceSelections();
    console.log('PASS Cmd+C copies approximate source with a warning; explicit PDF-text copy still works');

    await page.evaluate(() => {
      const request = sentMessages.filter(message => message.action === 'copy').at(-1);
      window.postMessage({ type: 'latex-source-action-result', requestId: request.requestId, ok: false, message: 'The selected text could not be verified. '.repeat(15) });
    });
    await page.waitForTimeout(50);
    const popupBounds = await page.locator('#latexSourceActions').boundingBox();
    assert.ok(popupBounds.x >= 0 && popupBounds.x + popupBounds.width <= 1200);
    assert.ok(popupBounds.y >= 0 && popupBounds.y + popupBounds.height <= 900);
    const statusBounds = await page.locator('.latexSourceActionsStatus').boundingBox();
    const buttonBounds = await page.getByRole('button', { name: 'Copy source', exact: true }).boundingBox();
    assert.ok(statusBounds.y >= buttonBounds.y + buttonBounds.height);
    assert.ok(statusBounds.width > popupBounds.width * 0.9);
    await page.screenshot({ path: path.join(os.tmpdir(), 'pdf-source-popup-fixed.png') });
    console.log('PASS long source-action errors use a full-width row below the buttons');

    await page.evaluate(() => window.postMessage({ type: 'pdf-freshness', stale: true, canRecompile: true, message: 'Recompile the document !', detail: 'A saved source file is newer than the PDF.' }));
    await page.locator('#pdfFreshnessStatus').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#pdfFreshnessStatus').textContent(), 'Recompile the document !');
    await page.evaluate(() => window.postMessage({ type: 'pdf-freshness', stale: false }));
    await page.locator('#pdfFreshnessStatus').waitFor({ state: 'hidden' });
    console.log('PASS source freshness warning appears and clears in actual toolbar');
    assert.equal(await page.locator('#recompile').isVisible(), false);
    await page.evaluate(() => window.postMessage({ type: 'pdf-freshness', stale: false, canRecompile: false, message: '', detail: 'Unsaved edits only.' }));
    assert.equal(await page.locator('#recompile').isVisible(), false);
    await page.evaluate(() => window.postMessage({ type: 'pdf-freshness', stale: true, canRecompile: true, message: 'Recompile the document !' }));
    await page.waitForFunction(() => !document.getElementById('recompile').hidden);
    const iconBounds = await page.locator('#recompile').boundingBox();
    assert.ok(iconBounds.width <= 32 && iconBounds.height <= 32, JSON.stringify(iconBounds));
    assert.equal(await page.locator('#recompile span').isVisible(), false);
    await page.locator('#toolbarViewerRight').screenshot({ path: '/tmp/pdf-build-icon-toolbar.png' });
    await page.locator('#recompile').click();
    assert.equal(await page.evaluate(() => window.sentMessages.at(-1).type), 'recompile');
    assert.equal(await page.locator('#recompile').isDisabled(), true);
    await page.evaluate(() => window.postMessage({ type: 'recompile-state', pending: true }));
    await page.waitForFunction(() => document.getElementById('recompile').getAttribute('aria-busy') === 'true');
    await page.evaluate(() => window.postMessage({ type: 'recompile-state', pending: false }));
    await page.waitForFunction(() => !document.getElementById('recompile').disabled);
    assert.equal(await page.locator('#recompile').getAttribute('title'), 'Recompile saved sources');
    await page.evaluate(() => window.postMessage({ type: 'pdf-freshness', stale: false, canRecompile: false }));
    await page.waitForFunction(() => document.getElementById('recompile').hidden);
    console.log('PASS Recompile button requests a build and recovers after the host responds');


    await page.locator('.page[data-page-number="1"] .textLayer').click({ position: { x: 300, y: 350 }, modifiers: ['Alt'] });
    await page.waitForFunction(() => sentMessages.some(message => message.action === 'go-to-source' && !message.selectionText));
    await page.waitForFunction(() => window.openedSource);
    const probe = await page.evaluate(() => sentMessages.find(message => message.action === 'go-to-source' && !message.selectionText).probes[0]);
    assert.equal(probe.page, 1);
    assert.ok(probe.x > 0 && probe.y > 0);
    assert.equal(await page.evaluate(() => openedSource.matchKind), 'diagram');
    assert.equal(await page.evaluate(() => openedSource.excerpt), sourceText.split('\n').slice(2).join('\n'));
    console.log('PASS Alt+click resolves the complete diagram through production SyncTeX backend');

    const blockMessages = { messages: [] };
    sourceRequests.run(blockMessages, () => preview.sendSourceBlocks());
    const [sourceBlocks] = blockMessages.messages;
    assert.deepEqual(sourceBlocks.blocks.map(block => [block.label, block.rects]), [
      ['fixture.tex:1', [{ page: 2, left: 48, top: 190, right: 402, bottom: 204 }]],
      ['fixture.tex:3-5', [{ page: 2, left: 198, top: 328, right: 302, bottom: 382 }]],
    ]);
    await page.evaluate(message => window.postMessage(message), sourceBlocks);
    await page.evaluate(() => { PDFViewerApplication.pdfViewer.currentPageNumber = 2; });
    await page.waitForTimeout(300);
    // Point at the drawn path's corner; no text is needed.
    const corner = await page.evaluate(() => {
      const pageView = PDFViewerApplication.pdfViewer.getPageView(1);
      const box = pageView.div.querySelector('.canvasWrapper').getBoundingClientRect();
      const [x, y] = pageView.viewport.convertToViewportPoint(290, 560);
      return { x: box.left + x, y: box.top + y };
    });
    await page.mouse.move(corner.x, corner.y, { steps: 3 });
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#latexBlockLayer').isVisible(), false, 'Blocks must stay hidden without Shift');
    await page.keyboard.down('Shift');
    await page.locator('.latexBlockRegion.current').waitFor();
    const region = await page.locator('.latexBlockRegion.current').boundingBox();
    assert.ok(region.x < corner.x && corner.x < region.x + region.width, JSON.stringify({ region, corner }));
    fs.writeFileSync(path.join(fixtureRoot, 'fixture.pdf'), fixturePdf(5, 1));
    await page.evaluate(() => { window.getSelection().removeAllRanges(); });
    await page.mouse.click(corner.x, corner.y);
    await page.waitForFunction(() => receivedMessages.at(-1)?.type === 'source-block-result');
    assert.equal(await page.evaluate(() => receivedMessages.at(-1).message), 'Copied');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
      sourceText.split('\n').slice(2).join('\n') + '\nfixture.tex:3-5');
    const copiedStatus = await page.locator('#latexBlockStatus').boundingBox();
    assert.ok(Math.abs(copiedStatus.x - corner.x - 12) < 2 && Math.abs(copiedStatus.y - corner.y - 12) < 2,
      JSON.stringify({ copiedStatus, corner }));
    assert.equal(await page.evaluate(() => window.getSelection().isCollapsed), true);
    console.log('PASS holding Shift outlines blocks; Shift+click copies a diagram source and path');

    const newer = new Date(Date.now() + 5000);
    fs.utimesSync(fixtureSource, newer, newer);
    await page.evaluate(() => navigator.clipboard.writeText('unchanged'));
    await page.mouse.click(corner.x, corner.y);
    await page.waitForFunction(() => receivedMessages.at(-1)?.type === 'source-block-result' && !receivedMessages.at(-1).ok);
    assert.match(await page.evaluate(() => receivedMessages.at(-1).message), /^Recompile the document ! fixture\.tex changed/);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'unchanged');
    fs.writeFileSync(path.join(fixtureRoot, 'fixture.pdf'), fixturePdf(5, 1));
    fs.utimesSync(path.join(fixtureRoot, 'fixture.pdf'), new Date(Date.now() + 10000), new Date(Date.now() + 10000));
    console.log('PASS a block whose source is newer than the PDF is not copied');

    await page.keyboard.up('Shift');
    await page.waitForFunction(() => !document.getElementById('latexBlockLayer').classList.contains('visible'));
    const copyRequests = await page.evaluate(() => sentMessages.filter(message => message.type === 'copy-source-block').length);
    await page.mouse.click(corner.x, corner.y);
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => sentMessages.filter(message => message.type === 'copy-source-block').length), copyRequests,
      'A click without Shift must not copy a block');
    await page.mouse.move(10, 10);
    console.log('PASS releasing Shift hides the blocks; a plain click copies nothing');

    // Shift+drag from the text to the diagram copies both and what is between.
    const text = await page.evaluate(() => {
      const pageView = PDFViewerApplication.pdfViewer.getPageView(1);
      const box = pageView.div.querySelector('.canvasWrapper').getBoundingClientRect();
      const [x, y] = pageView.viewport.convertToViewportPoint(120, 705);
      return { x: box.left + x, y: box.top + y };
    });
    await page.mouse.move(text.x, text.y);
    await page.keyboard.down('Shift');
    await page.locator('.latexBlockRegion.current').waitFor();
    await page.mouse.down();
    await page.mouse.move(corner.x, corner.y, { steps: 8 });
    assert.equal(await page.locator('.latexBlockRegion.current').count(), 2,
      'Both blocks in the dragged range are highlighted');
    const rangeResults = await page.evaluate(() => receivedMessages.length);
    await page.mouse.up();
    await page.waitForFunction(count => receivedMessages.length === count + 1, rangeResults);
    assert.equal(await page.evaluate(() => receivedMessages.at(-1).message), 'Copied');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), sourceText + '\nfixture.tex:1-5');
    assert.deepEqual(await page.evaluate(() => {
      const request = sentMessages.filter(message => message.type === 'copy-source-block').at(-1);
      return [request.blockId === undefined, request.toBlockId === undefined];
    }), [false, false]);
    // Releasing on the block where the drag started copies that block only.
    await page.mouse.move(text.x, text.y);
    await page.mouse.down();
    await page.mouse.move(text.x + 30, text.y, { steps: 3 });
    await page.mouse.up();
    await page.waitForFunction(count => receivedMessages.length === count + 2, rangeResults);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), sourceText.split('\n')[0] + '\nfixture.tex:1');
    await page.keyboard.up('Shift');
    await page.mouse.move(10, 10);
    console.log('PASS Shift+drag across blocks copies the source range; a short drag copies one block');

    // The Tools menu keeps full-width items above the block outlines, and
    // Shift+clicking an item over a block runs the item instead of copying.
    await page.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '2'; });
    await page.waitForTimeout(200);
    await page.evaluate(() => window.postMessage({ type: 'source-blocks', blocks: [{
      id: 'page', label: 'fixture.tex:1-5', file: 'fixture.tex', start: 1, end: 5,
      rects: [{ page: 2, left: 0, top: 0, right: 600, bottom: 900 }],
    }] }));
    await page.locator('#secondaryToolbarToggleButton').click();
    await page.locator('#secondaryToolbar').waitFor({ state: 'visible' });
    const menuItem = await page.locator('#firstPage').boundingBox();
    assert.ok(menuItem.width > 150 && menuItem.height >= 20, JSON.stringify(menuItem));
    assert.equal(await page.locator('#firstPage span').evaluate(span => span.getClientRects().length), 1,
      'A menu label must stay on one line');
    assert.equal(await page.locator('#pageRotateCw').isVisible(), false);
    assert.equal(await page.locator('#pageRotateCcw').isVisible(), false);
    await page.keyboard.down('Shift');
    await page.locator('.latexBlockRegion').first().waitFor();
    assert.ok(Number(await page.locator('#latexBlockLayer').evaluate(layer => getComputedStyle(layer).zIndex)) <
      Number(await page.locator('.toolbar').evaluate(toolbar => getComputedStyle(toolbar).zIndex)),
      'Block outlines must stay below the toolbar menus');
    await page.locator('#viewerContainer').screenshot({ path: path.join(os.tmpdir(), 'pdf-tools-menu.png') });
    const menuCopies = await page.evaluate(() => sentMessages.filter(message => message.type === 'copy-source-block').length);
    await page.mouse.click(menuItem.x + menuItem.width / 2, menuItem.y + menuItem.height / 2);
    await page.waitForFunction(() => PDFViewerApplication.page === 1);
    assert.equal(await page.evaluate(() => sentMessages.filter(message => message.type === 'copy-source-block').length), menuCopies,
      'Shift+clicking a menu item must not copy the block beneath it');
    await page.keyboard.up('Shift');
    await page.evaluate(message => window.postMessage(message), sourceBlocks);
    console.log('PASS Tools menu shows full-width items above block outlines, without rotation');

    // Find bar stays compact, keeps the selected match uncovered, and ignores
    // Chromium's benign ResizeObserver loop notifications without wiping the viewer.
    await page.click('#viewFindButton');
    await page.fill('#findInput', 'page');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#viewer .textLayer .highlight.selected'));
    await page.waitForTimeout(200);
    const wideFind = await page.evaluate(() => {
      const bar = document.getElementById('findbar').getBoundingClientRect();
      const match = document.querySelector('#viewer .textLayer .highlight.selected').getBoundingClientRect();
      return { barHeight: bar.height, barBottom: bar.bottom, matchTop: match.top };
    });
    assert.ok(wideFind.barHeight <= 34, `Wide findbar too tall: ${JSON.stringify(wideFind)}`);
    assert.ok(wideFind.matchTop >= wideFind.barBottom, `Findbar covered match: ${JSON.stringify(wideFind)}`);
    await page.setViewportSize({ width: 460, height: 900 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.onerror('ResizeObserver loop completed with undelivered notifications.', '', 0, 0, null);
    });
    const narrowFind = await page.evaluate(() => {
      const bar = document.getElementById('findbar').getBoundingClientRect();
      const match = document.querySelector('#viewer .textLayer .highlight.selected').getBoundingClientRect();
      return {
        viewerAlive: Boolean(document.getElementById('outerContainer')),
        barHeight: bar.height,
        barBottom: bar.bottom,
        matchTop: match.top,
      };
    });
    assert.equal(narrowFind.viewerAlive, true, 'ResizeObserver error wiped the viewer');
    assert.ok(narrowFind.barHeight <= 60, `Narrow findbar too tall: ${JSON.stringify(narrowFind)}`);
    assert.ok(narrowFind.matchTop >= narrowFind.barBottom, `Narrow findbar covered match: ${JSON.stringify(narrowFind)}`);
    await page.click('#viewFindButton');
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.waitForTimeout(200);
    console.log('PASS Find bar stays compact, keeps matches visible, and survives ResizeObserver notifications');

    // R and Shift+R reach PDF.js's keyboard handler but leave pages upright.
    await page.mouse.click(10, 300);
    await page.keyboard.press('h');
    await page.waitForFunction(() => PDFViewerApplication.pdfCursorTools.activeTool === 1);
    for (const key of ['r', 'Shift+R']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => PDFViewerApplication.pdfViewer.pagesRotation), 0, `${key} rotated the pages`);
    }
    await page.keyboard.press('s');
    await page.waitForFunction(() => PDFViewerApplication.pdfCursorTools.activeTool === 0);
    console.log('PASS R and Shift+R do not rotate pages');

    await page.evaluate(() => {
      const viewer = PDFViewerApplication.pdfViewer;
      viewer.currentScaleValue = '1.25';
      viewer.currentPageNumber = 4;
      viewer.container.scrollTop += 120;
      viewer.update();
    });
    await page.waitForTimeout(200);
    const capture = () => page.evaluate(() => {
      const viewer = PDFViewerApplication.pdfViewer;
      const element = viewer.getPageView(viewer.currentPageNumber - 1).div;
      return { page: viewer.currentPageNumber, scale: viewer.currentScale, scaleValue: viewer.currentScaleValue, y: (viewer.container.scrollTop - element.offsetTop) / element.clientHeight };
    });
    const before = await capture();
    assert.equal(before.scale, 1.25, 'The reload fixture must start at an actual 125% zoom');
    revision++;
    await page.evaluate(() => window.postMessage({ type: 'reload' }));
    await page.waitForFunction((value) => PDFViewerApplication.pdfDocument?.fingerprints[0] === String(value).padStart(32, '0'), revision);
    await page.waitForTimeout(700);
    const after = await capture();
    assert.equal(after.page, before.page);
    assert.equal(after.scale, before.scale);
    assert.equal(after.scaleValue, before.scaleValue);
    assert.ok(Math.abs(after.y - before.y) < 0.005, JSON.stringify({ before, after }));
    console.log('PASS changed-fingerprint, mixed-page-size PDF reload preserves page/zoom/scroll');

    await page.reload();
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    await page.waitForTimeout(700);
    const recreated = await capture();
    assert.equal(recreated.page, before.page);
    assert.equal(recreated.scale, before.scale);
    assert.equal(recreated.scaleValue, before.scaleValue);
    assert.ok(Math.abs(recreated.y - before.y) < 0.005, JSON.stringify({ before, recreated }));
    console.log('PASS webview recreation restores persisted page/zoom/scroll');

    unavailable = true;
    await page.evaluate(() => window.postMessage({ type: 'reload' }));
    await page.waitForFunction(() => !PDFViewerApplication.pdfDocument && !document.getElementById('refresh').disabled);
    unavailable = false;
    revision++;
    await page.evaluate(() => window.postMessage({ type: 'reload' }));
    await page.waitForFunction((value) => PDFViewerApplication.pdfDocument?.fingerprints[0] === String(value).padStart(32, '0'), revision);
    await page.waitForTimeout(700);
    const recovered = await capture();
    assert.equal(recovered.page, before.page);
    assert.equal(recovered.scale, before.scale);
    assert.equal(recovered.scaleValue, before.scaleValue);
    assert.ok(Math.abs(recovered.y - before.y) < 0.005, JSON.stringify({ before, recovered }));
    console.log('PASS transient failed reload retains the last valid reading position for recovery');

    pageCount = 2;
    revision++;
    await page.evaluate(() => window.postMessage({ type: 'reload' }));
    await page.waitForFunction((value) => PDFViewerApplication.pdfDocument?.fingerprints[0] === String(value).padStart(32, '0'), revision);
    await page.waitForTimeout(700);
    assert.equal((await capture()).page, 2);
    console.log('PASS shorter rebuilt PDF clamps the restored page to the last page');

    for (const scaleValue of ['1', '2', 'page-width']) {
      await page.evaluate(value => {
        PDFViewerApplication.pdfViewer.currentScaleValue = value;
      }, scaleValue);
      await page.waitForTimeout(200);
      const expectedView = await capture();
      if (scaleValue !== 'page-width') assert.equal(expectedView.scale, Number(scaleValue));
      revision++;
      await page.evaluate(() => window.postMessage({ type: 'reload' }));
      await page.waitForFunction(value => PDFViewerApplication.pdfDocument?.fingerprints[0] === String(value).padStart(32, '0'), revision);
      await page.waitForTimeout(700);
      const refreshedView = await capture();
      // Named fit modes recompute their scale from page dimensions and can
      // differ by floating-point rounding after a reload.
      assert.ok(Math.abs(refreshedView.scale - expectedView.scale) < 1e-12,
        `Refresh changed the actual ${scaleValue} scale: ${expectedView.scale} -> ${refreshedView.scale}`);
      assert.equal(refreshedView.scaleValue, scaleValue, 'Refresh must preserve named zoom modes and numeric factors');
    }
    console.log('PASS refresh preserves actual 100%, 200%, and page-width zoom');

    // A rotation saved by version 1.6.11 or PDF.js's view history is undone on
    // recreation. The listener runs after the viewer saves its state.
    await page.evaluate(() => {
      PDFViewerApplication.pdfViewer.pagesRotation = 90;
      window.addEventListener('pagehide', () => {
        const state = JSON.parse(sessionStorage.getItem('webview-state'));
        state.view.rotation = 90;
        sessionStorage.setItem('webview-state', JSON.stringify(state));
      });
    });
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => PDFViewerApplication.pdfViewer.pagesRotation), 0);
    console.log('PASS webview recreation shows pages upright after a stored rotation');

    // Dark mode toggle, hue-preserving filter, persistence across reloads,
    // command message toggling, and live VS Code theme syncing.
    await page.evaluate(() => sessionStorage.removeItem('webview-state'));
    await page.goto(origin);
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    await page.waitForSelector('.page[data-page-number="1"] .canvasWrapper canvas');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pdf-dark-mode')), false);
    assert.equal(await page.locator('#darkModeToggle').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.evaluate(() => document.querySelector('meta[name="color-scheme"]').content), 'light dark');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.page[data-page-number="1"] .canvasWrapper')).filter), 'none');

    await page.locator('#darkModeToggle').click();
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pdf-dark-mode')), true);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('is-dark')), true);
    assert.equal(await page.locator('#darkModeToggle').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.querySelector('meta[name="color-scheme"]').content), 'dark');
    const darkStyle = await page.evaluate(() => ({
      canvasFilter: getComputedStyle(document.querySelector('.page[data-page-number="1"] .canvasWrapper')).filter,
      textLayerFilter: getComputedStyle(document.querySelector('.page[data-page-number="1"] .textLayer')).filter,
      pageBg: getComputedStyle(document.querySelector('.page[data-page-number="1"]')).backgroundColor,
    }));
    assert.match(darkStyle.canvasFilter, /invert\(/);
    assert.match(darkStyle.canvasFilter, /hue-rotate\(180deg\)/);
    assert.equal(darkStyle.textLayerFilter, 'none');
    assert.equal(darkStyle.pageBg, 'rgb(24, 24, 24)');

    // Persists across webview recreation and toggles back via command message.
    await page.reload();
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pdf-dark-mode')), true);
    assert.equal(await page.locator('#darkModeToggle').getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => window.postMessage({ type: 'toggle-dark-mode' }));
    await page.waitForFunction(() => !document.documentElement.classList.contains('pdf-dark-mode'));
    assert.equal(await page.locator('#darkModeToggle').getAttribute('aria-pressed'), 'false');

    // Live auto mode follows VS Code theme changes while preserving explicit overrides.
    await page.evaluate(() => window.postMessage({ type: 'dark-mode-config', defaultMode: 'auto', vscodeTheme: 'dark' }));
    await page.waitForFunction(() => document.documentElement.classList.contains('pdf-dark-mode'));
    await page.evaluate(() => window.postMessage({ type: 'dark-mode-config', defaultMode: 'auto', vscodeTheme: 'light' }));
    await page.waitForFunction(() => !document.documentElement.classList.contains('pdf-dark-mode'));
    await page.locator('#darkModeToggle').click();
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pdf-dark-mode')), true);
    await page.evaluate(() => window.postMessage({ type: 'dark-mode-config', defaultMode: 'auto', vscodeTheme: 'dark' }));
    await page.evaluate(() => window.postMessage({ type: 'dark-mode-config', defaultMode: 'auto', vscodeTheme: 'light' }));
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pdf-dark-mode')), true,
      'An explicit dark-mode pin must survive host theme cycles');
    await page.evaluate(() => window.postMessage({ type: 'dark-mode-config', defaultMode: 'off', vscodeTheme: 'light' }));
    await page.waitForFunction(() => !document.documentElement.classList.contains('pdf-dark-mode'));
    console.log('PASS dark mode toolbar toggle, hue-preserving filter, persistence, and live theme syncing');

    const animationSource = String.raw`\documentclass{article}
\usepackage[paperwidth=7cm,paperheight=4cm,margin=5mm]{geometry}
\usepackage{animate}
\usepackage{tikz}
\pagestyle{empty}
\begin{document}
\begin{animateinline}[autoplay,loop]{8}
  \multiframe{8}{rFrame=0+1}{
    \begin{tikzpicture}
      \useasboundingbox (0,0) rectangle (5.5,2.5);
      \draw (0,0) rectangle (5.5,2.5);
      \fill ({0.5+0.64*\rFrame},1.25) circle (3mm);
    \end{tikzpicture}
  }
\end{animateinline}
\end{document}
`;
    const animationTex = path.join(fixtureRoot, 'animation.tex');
    fs.writeFileSync(animationTex, animationSource);
    execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', animationTex], {
      cwd: fixtureRoot,
      stdio: 'pipe',
    });
    execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', animationTex], {
      cwd: fixtureRoot,
      stdio: 'pipe',
    });
    externalPdf = fs.readFileSync(path.join(fixtureRoot, 'animation.pdf'));
    await page.evaluate(() => sessionStorage.removeItem('webview-state'));
    await page.goto(origin);
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    await page.locator('.page[data-page-number="1"] .annotationLayer section').first().waitFor();
    const animationFrames = new Set();
    for (let frame = 0; frame < 12; frame++) {
      animationFrames.add(await page.evaluate(() => [...document.querySelectorAll('.page[data-page-number="1"] .annotationLayer section')]
        .filter(section => getComputedStyle(section).visibility !== 'hidden')
        .map(section => section.dataset.annotationId)
        .sort()
        .join(',')));
      await page.waitForTimeout(90);
    }
    assert.ok(animationFrames.size > 1, 'The animate PDF remained on one rendered frame');
    await page.locator('#darkModeToggle').click();
    const animateCanvasFilter = await page.evaluate(() => {
      const canvas = document.querySelector('.page[data-page-number="1"] .annotationLayer canvas.annotationContent');
      return canvas ? getComputedStyle(canvas).filter : null;
    });
    if (animateCanvasFilter !== null) {
      assert.match(animateCanvasFilter, /invert\(/);
      assert.match(animateCanvasFilter, /hue-rotate\(180deg\)/);
    }
    await page.locator('#darkModeToggle').click();
    console.log('PASS LaTeX animate PDF changes rendered frames during autoplay and supports dark mode');

    const turnedText = 'Turned glyphs in handwritten notes stay readable';
    externalPdf = turnedGlyphPdf(turnedText, 12);
    await page.evaluate(() => sessionStorage.removeItem('webview-state'));
    await page.goto(origin);
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    await page.waitForFunction(() => document.querySelector('.page[data-page-number="1"] .textLayer span'));
    await page.waitForTimeout(300);
    const turnedSpans = await page.evaluate(() => [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')]
      .map(span => span.textContent));
    assert.equal(turnedSpans.length, 12, JSON.stringify(turnedSpans));
    assert.ok(turnedSpans.every(text => text === turnedText), JSON.stringify(turnedSpans));
    // Snapped glyphs are drawn through setTransform; nearly equal turns share
    // a transform, so 12 lines of about 40 turned glyphs need only a few.
    const glyphMatrices = await page.evaluate(() => new Promise(resolve => {
      const proto = CanvasRenderingContext2D.prototype;
      const setTransform = proto.setTransform;
      const matrices = new Set();
      proto.setTransform = function (...args) {
        if (args.length === 6) matrices.add(args.slice(0, 4).join(','));
        return setTransform.apply(this, args);
      };
      PDFViewerApplication.eventBus.on('pagerendered', function rendered(event) {
        if (event.pageNumber !== 1) return;
        PDFViewerApplication.eventBus.off('pagerendered', rendered);
        proto.setTransform = setTransform;
        resolve(matrices.size);
      });
      PDFViewerApplication.pdfViewer.currentScaleValue = '2';
    }));
    assert.ok(glyphMatrices > 0 && glyphMatrices <= 40, `${glyphMatrices} glyph transforms`);
    console.log('PASS turned glyphs share snapped transforms and merge into one text span per line');

    if (process.env.TRACKING_FIXTURE_PDF) {
      const trackedPdf = process.env.TRACKING_FIXTURE_PDF;
      const sourceMap = JSON.parse(fs.readFileSync(trackedPdf.replace(/\.pdf$/, '.pdfsource.json'), 'utf8'));
      externalPdf = fs.readFileSync(trackedPdf);
      preview.resource = uri(trackedPdf);
      preview.invalidateSourceSelections();
      vscode.workspace.workspaceFolders = [{ uri: uri(sourceMap.root) }];
      await page.goto(origin);
      await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
      await page.locator('.markedContent[id] span').first().waitFor();
      const selectText = async (text, last = false) => page.evaluate(({text,last}) => {
        const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        const nodes=[]; let combined='';
        while(walker.nextNode()){nodes.push({node:walker.currentNode,start:combined.length});combined+=walker.currentNode.textContent;}
        const at=last?combined.lastIndexOf(text):combined.indexOf(text);
        if(at<0) throw new Error('Cannot find '+text+' in '+combined);
        const first=nodes.find(n=>n.start+n.node.textContent.length>at);
        const final=nodes.find(n=>n.start+n.node.textContent.length>=at+text.length);
        const range=document.createRange();range.setStart(first.node,at-first.start);range.setEnd(final.node,at+text.length-final.start);
        window.getSelection().removeAllRanges();window.getSelection().addRange(range);
        first.node.parentElement.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
      },{text,last});
      for (const [selection, expected, last] of [
        ['(vii)', '\\proofstep{Generated seven}', false],
        ['SECOND', 'SECOND', false],
        ['Diagram', 'Diagram $x^2$ label', false],
        ['Duplicate', 'Duplicate', true],
      ]) {
        await selectText(selection,last);
        const count=await page.evaluate(()=>receivedMessages.length);
        await page.getByRole('button',{name:'Copy source',exact:true}).click();
        await page.waitForFunction(count=>receivedMessages.length>count,count);
        assert.ok((await page.evaluate(()=>receivedMessages.at(-1))).ok);
        const clipboard=await page.evaluate(()=>navigator.clipboard.readText());
        assert.ok(clipboard.startsWith(expected+'\n'), clipboard);
        assert.ok((await page.evaluate(()=>sentMessages.filter(m=>m.action==='copy').at(-1))).compiledSelection.complete);
      }
      await page.screenshot({path:path.join(os.tmpdir(),'pdf-compiled-source-copy.png')});
      console.log('PASS compiled generated numbering, reordered arguments, and diagram labels through actual viewer and clipboard');
    }
    if (process.env.MIXED_SELECTION_PDFS) {
      const mixedRoot = process.env.MIXED_SELECTION_ROOT;
      const expected = fs.readFileSync(process.env.MIXED_SELECTION_EXPECTED || path.join(root, 'src/test/fixtures/mixed-selection/expected.tex'), 'utf8');
      const pageNumber = Number(process.env.MIXED_SELECTION_PAGE || 1);
      for (const pdf of JSON.parse(process.env.MIXED_SELECTION_PDFS)) {
        externalPdf = fs.readFileSync(pdf);
        preview.resource = uri(pdf);
        preview.invalidateSourceSelections();
        vscode.workspace.workspaceFolders = [{ uri: uri(mixedRoot) }];
        await page.goto(origin);
        await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
        await page.waitForTimeout(700);
        await page.evaluate(n => PDFViewerApplication.pdfViewer.scrollPageIntoView({pageNumber:n}), pageNumber);
        await page.locator(`.page[data-page-number="${pageNumber}"] .textLayer span`).first().waitFor({state: 'attached'});
        await page.waitForFunction(n => document.querySelector(`.page[data-page-number="${n}"] .textLayer`)?.textContent.includes('Greedy optimality implies'), pageNumber);
        const selection = await page.evaluate(n => {
          const layer = document.querySelector(`.page[data-page-number="${n}"] .textLayer`);
          const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
          const nodes = []; let combined = '';
          while (walker.nextNode()) { nodes.push({node: walker.currentNode, start: combined.length}); combined += walker.currentNode.textContent; }
          const at = combined.indexOf('1.6');
          const lastRow = combined.indexOf('0,', at);
          const until = combined.indexOf('T.', lastRow) + 2;
          if (at < 0 || lastRow < 0 || until < lastRow) throw new Error('Missing mixed selection in '+combined);
          const first = nodes.find(x => x.start+x.node.length > at);
          const last = nodes.find(x => x.start+x.node.length >= until);
          const range = document.createRange();
          range.setStart(first.node, at-first.start); range.setEnd(last.node, until-last.start);
          window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
          first.node.parentElement.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
          return window.getSelection().toString();
        }, pageNumber);
        const before = await page.evaluate(() => receivedMessages.length);
        await page.getByRole('button', {name:'Copy source', exact:true}).click();
        await page.waitForFunction(count => receivedMessages.length > count, before);
        const result = await page.evaluate(() => receivedMessages.at(-1));
        assert.ok(result.ok, JSON.stringify({pdf, selection, result}));
        const clipboard = await page.evaluate(() => navigator.clipboard.readText());
        assert.ok(clipboard.startsWith(expected+'\n'), clipboard);
        assert.ok(!clipboard.includes('Adjacent diagram'), clipboard);
        const request = await page.evaluate(() => sentMessages.filter(m => m.action === 'copy').at(-1));
        assert.equal(request.compiledSelection.complete, false);
        await page.getByRole('button', {name:'Go to source', exact:true}).click();
        await page.waitForFunction(() => window.openedSource);
        assert.equal((await page.evaluate(() => openedSource)).excerpt, expected);
        await page.screenshot({path:path.join(os.tmpdir(), `pdf-mixed-selection-${path.basename(pdf)}.png`)});
        console.log('PASS full mixed selection Copy source and Go to source: '+pdf);
      }
    }

    const shortTex = path.join(fixtureRoot, 'short-math-selection.tex');
    fs.copyFileSync(path.join(root, 'src/test/fixtures/short-math-selection.tex'), shortTex);
    execFileSync('lualatex', ['-synctex=1', '-interaction=nonstopmode', '-halt-on-error', shortTex], {
      cwd: fixtureRoot, stdio: 'pipe',
    });
    const shortCases = [{pdf: shortTex.replace(/\.tex$/, '.pdf'), root: fixtureRoot, page: 1, source: shortTex}];
    if (process.env.SHORT_SELECTION_PDF) shortCases.push({
      pdf: process.env.SHORT_SELECTION_PDF, root: process.env.SHORT_SELECTION_ROOT,
      page: Number(process.env.SHORT_SELECTION_PAGE || 1), source: process.env.SHORT_SELECTION_SOURCE,
    });
    for (const fixture of shortCases) {
      externalPdf = fs.readFileSync(fixture.pdf);
      preview.resource = uri(fixture.pdf);
      preview.invalidateSourceSelections();
      vscode.workspace.workspaceFolders = [{uri: uri(fixture.root)}];
      await page.evaluate(() => sessionStorage.removeItem('webview-state'));
      await page.goto(origin);
      await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
      await page.waitForTimeout(700);
      await page.evaluate(n => PDFViewerApplication.pdfViewer.scrollPageIntoView({pageNumber:n}), fixture.page);
      await page.waitForFunction(n => document.querySelector(`.page[data-page-number="${n}"] .textLayer`)?.textContent.includes('ψ'), fixture.page);
      // Allow PDF.js's saved-scale/initial-view pass to settle before selecting.
      await page.waitForTimeout(700);
      const source = fs.readFileSync(fixture.source, 'utf8');
      let offset = source.indexOf('\\ket{\\psi}');
      assert.ok(offset >= 0);
      for (let occurrence = 0; occurrence < 4; occurrence++) {
        offset = source.indexOf('\\psi', offset);
        const beforeSource = source.slice(0, offset);
        const line = beforeSource.split('\n').length;
        const column = offset - beforeSource.lastIndexOf('\n') - 1;
        offset += 4;
        await page.evaluate(({n, occurrence}) => {
          window.openedSource = undefined;
          const layer = document.querySelector(`.page[data-page-number="${n}"] .textLayer`);
          const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
          let seen = 0;
          while (walker.nextNode()) {
            const node = walker.currentNode;
            for (let i = 0; i < node.length; i++) {
              if (node.textContent[i] !== 'ψ' || seen++ !== occurrence) continue;
              const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i+1);
              window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
              node.parentElement.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
              return;
            }
          }
          throw new Error('Missing ψ occurrence '+occurrence);
        }, {n:fixture.page, occurrence});
        await page.waitForTimeout(100);
        const count = await page.evaluate(() => receivedMessages.length);
        if (occurrence === 3) await page.keyboard.press('Meta+c');
        else await page.getByRole('button', {name:'Copy source', exact:true}).click();
        await page.waitForFunction(count => receivedMessages.length > count, count);
        const result = await page.evaluate(() => receivedMessages.at(-1));
        const request = await page.evaluate(() => sentMessages.filter(m => m.action === 'copy').at(-1));
        assert.ok(result.ok, JSON.stringify({fixture, occurrence, result, request}));
        assert.equal(request.selectionText, 'ψ');
        assert.equal(request.selectionContext.text.slice(request.selectionContext.start, request.selectionContext.end), 'ψ');
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `\\psi\n${path.relative(fixture.root, fixture.source)}:${line}`);
        await page.getByRole('button', {name:'Go to source', exact:true}).click();
        await page.waitForFunction(() => window.openedSource);
        const opened = await page.evaluate(() => openedSource);
        assert.equal(opened.excerpt, '\\psi');
        assert.equal(opened.startLine, line);
        assert.equal(opened.startColumn, column);
        assert.equal(opened.endColumn, column+4);
      }
      await page.screenshot({path:path.join(os.tmpdir(), 'pdf-short-psi-selection.png')});
      console.log('PASS all four single ψ selections, Copy source, keyboard copy and exact Go to source: '+fixture.pdf);
    }

    // SyncTeX maps every glyph of this display to its closing \] line; the
    // A before a Computer Modern pmatrix must still resolve to its own source.
    const matrixTex = path.join(fixtureRoot, 'display-matrix-selection.tex');
    fs.copyFileSync(path.join(root, 'src/test/fixtures/display-matrix-selection.tex'), matrixTex);
    execFileSync('lualatex', ['-synctex=1', '-interaction=nonstopmode', '-halt-on-error', matrixTex], {
      cwd: fixtureRoot, stdio: 'pipe',
    });
    externalPdf = fs.readFileSync(matrixTex.replace(/\.tex$/, '.pdf'));
    preview.resource = uri(matrixTex.replace(/\.tex$/, '.pdf'));
    preview.invalidateSourceSelections();
    vscode.workspace.workspaceFolders = [{uri: uri(fixtureRoot)}];
    await page.evaluate(() => sessionStorage.removeItem('webview-state'));
    await page.goto(origin);
    await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
    await page.waitForFunction(() => document.querySelector('.page[data-page-number="1"] .textLayer')?.textContent.includes('Rows correspond'));
    await page.waitForTimeout(700);
    {
      const source = fs.readFileSync(matrixTex, 'utf8');
      const offset = source.indexOf('A=\\begin{pmatrix}');
      const line = source.slice(0, offset).split('\n').length;
      const column = offset - source.lastIndexOf('\n', offset) - 1;
      await page.evaluate(() => {
        window.openedSource = undefined;
        const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        const matches = [];
        while (walker.nextNode()) if (walker.currentNode.textContent === 'A') matches.push(walker.currentNode);
        // The second A precedes "=" and the matrix; the first is A_ij.
        const range = document.createRange(); range.selectNodeContents(matches[1]);
        window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
        matches[1].parentElement.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
      });
      await page.waitForTimeout(100);
      const count = await page.evaluate(() => receivedMessages.length);
      await page.getByRole('button', {name:'Copy source', exact:true}).click();
      await page.waitForFunction(count => receivedMessages.length > count, count);
      const result = await page.evaluate(() => receivedMessages.at(-1));
      assert.ok(result.ok, JSON.stringify(result));
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `A\ndisplay-matrix-selection.tex:${line}`);
      await page.getByRole('button', {name:'Go to source', exact:true}).click();
      await page.waitForFunction(() => window.openedSource);
      const opened = await page.evaluate(() => openedSource);
      assert.equal(opened.excerpt, 'A');
      assert.equal(opened.startLine, line);
      assert.equal(opened.startColumn, column);
      assert.equal(opened.endColumn, column + 1);
      await page.screenshot({path:path.join(os.tmpdir(), 'pdf-display-matrix-selection.png')});
      console.log('PASS single symbol beside a Computer Modern pmatrix copies and opens its own source, not \\]');
    }

    assert.deepEqual(errors, []);
    console.log('All browser checks passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
