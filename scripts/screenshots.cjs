/* Regenerate the README screenshots in docs/images/ from the real viewer.
 *
 *   npm run compile && node scripts/screenshots.cjs
 *
 * Compiles scripts/screenshots/planar-graphs.tex with latexmk and SyncTeX in a
 * temporary folder, serves the extension's webview HTML and bundled PDF.js to
 * Chromium through Playwright, and answers the webview with the production
 * source-copy backend, as scripts/test-webview.cjs does. Only the VS Code host
 * is stubbed. Each capture checks what was actually copied. Arrows and labels
 * are drawn with ImageMagick 7 (`magick`); the GIF is encoded with ffmpeg.
 *
 * PLAYWRIGHT_MODULE_PATH and BROWSER_EXECUTABLE select other installations;
 * ANNOTATION_FONT and ANNOTATION_MONO_FONT select other font files.
 * KEEP_SCREENSHOT_WORKSPACE=1 keeps the raw captures.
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
const outputDir = path.join(root, 'docs/images');
const backend = path.join(root, 'out/src/pdfPreview.js');
const demoSource = path.join(__dirname, 'screenshots/planar-graphs.tex');
const font = process.env.ANNOTATION_FONT || '/System/Library/Fonts/Supplemental/Arial Bold.ttf';
const monoFont = process.env.ANNOTATION_MONO_FONT || '/System/Library/Fonts/Menlo.ttc';
const accent = '#E8590C';
const deviceScale = 2;
const finalWidth = 1400;
const toolbarHeight = 21; // CSS pixels, including its bottom border

// The production backend, loaded with a stub of the VS Code API.
const defaults = {
  'default.cursor': 'select',
  'default.scale': '1.2',
  'default.sidebar': false,
  'default.scrollMode': 'vertical',
  'default.spreadMode': 'none',
};
const uri = (value) => ({ path: value, fsPath: value, toString: () => value });
const requests = new AsyncLocalStorage();
const vscode = {
  Uri: { file: uri },
  workspace: { getConfiguration: () => ({ get: (key, fallback) => defaults[key] ?? fallback }) },
  env: { clipboard: { writeText: async (value) => { requests.getStore().clipboardText = value; } } },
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

// A pointer drawn into the page, since headless screenshots show none, and a
// Shift keycap and clipboard panel used only by the GIF.
function installDemoOverlays() {
  window.addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div');
    cursor.innerHTML = '<svg width="20" height="28" viewBox="0 0 20 28"><path d="M2 2v20l5-5 4 9 3.4-1.5-4-8.8H17z" fill="#000" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(cursor.style, { position: 'fixed', left: '-50px', top: '-50px', zIndex: 100001, pointerEvents: 'none', margin: '-2px 0 0 -2px' });
    document.body.append(cursor);
    document.addEventListener('mousemove', event => {
      cursor.style.left = event.clientX + 'px';
      cursor.style.top = event.clientY + 'px';
    }, true);
    window.demoCursor = cursor;
    const panel = (css) => {
      const element = document.createElement('div');
      element.hidden = true;
      element.style.cssText = 'position:fixed;z-index:100000;pointer-events:none;' + css;
      document.body.append(element);
      return element;
    };
    window.demoKeycap = panel('left:18px;top:40px;padding:6px 14px;border:2px solid #444;border-bottom-width:4px;border-radius:7px;background:#fff;color:#222;font:bold 18px system-ui,sans-serif;');
    window.demoKeycap.textContent = '⇧ Shift';
    window.demoClipboard = panel('padding:8px 12px;border:3px solid #E8590C;border-radius:7px;background:#1e1e1e;color:#f2f2f2;font:14px/1.45 Menlo,monospace;white-space:pre;');
    window.demoClipboard.innerHTML = '<div style="margin-bottom:4px;color:#E8590C;font:bold 13px system-ui,sans-serif">Clipboard</div><div></div>';
  });
}

function compileDemo(directory) {
  const notes = path.join(directory, 'notes');
  fs.mkdirSync(notes);
  const source = path.join(notes, 'planar-graphs.tex');
  fs.copyFileSync(demoSource, source);
  // LuaLaTeX: the Shift block outlines are located from SyncTeX box
  // geometry, which currently finds blocks in LuaTeX output only.
  execFileSync('latexmk', ['-lualatex', '-synctex=1', '-interaction=nonstopmode', '-halt-on-error', 'planar-graphs.tex'], {
    cwd: notes, stdio: 'pipe',
  });
  // Block copying refuses sources newer than the PDF.
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(source, past, past);
  return { source, pdf: path.join(notes, 'planar-graphs.pdf') };
}

function lineOf(text, needle) {
  const offset = text.indexOf(needle);
  assert.ok(offset >= 0, needle);
  return text.slice(0, offset).split('\n').length;
}

// --- ImageMagick annotation -------------------------------------------------

function magick(args) {
  return execFileSync('magick', args, { encoding: 'utf8' });
}

/** Render a label to its own PNG and return its path and pixel size. A code
 * label shows `text` in a dark box under an optional accent `title`.
 */
function renderLabel(work, name, { text, style, title, pointsize }) {
  const textFile = path.join(work, `${name}.txt`);
  fs.writeFileSync(textFile, text);
  const textPng = path.join(work, `${name}-text.png`);
  const code = style === 'code';
  magick(['-background', 'none', '-fill', code ? '#f2f2f2' : 'white', '-font', code ? monoFont : font,
    '-pointsize', String(pointsize ?? (code ? 20 : 25)), '-interline-spacing', code ? '5' : '3', `label:@${textFile}`, textPng]);
  if (title) {
    const titleFile = path.join(work, `${name}-title.txt`);
    fs.writeFileSync(titleFile, title);
    magick(['-background', 'none', '-fill', accent, '-font', font, '-pointsize', '19', `label:@${titleFile}`,
      '-gravity', 'South', '-splice', '0x8', textPng, '-gravity', 'West', '-append', textPng]);
  }
  const [w, h] = magick(['identify', '-format', '%w %h', textPng]).split(' ').map(Number);
  const [padX, padY] = code ? [16, 12] : [14, 9];
  const width = w + 2 * padX;
  const height = h + 2 * padY;
  const labelPng = path.join(work, `${name}.png`);
  magick(['-size', `${width + 6}x${height + 6}`, 'xc:none',
    '-fill', code ? '#1e1e1e' : accent, '-stroke', code ? accent : 'white', '-strokewidth', code ? '3' : '2.5',
    '-draw', `roundrectangle 3,3 ${width + 2},${height + 2} 9,9`,
    textPng, '-geometry', `+${padX + 3}+${padY + 3}`, '-composite', labelPng]);
  return { file: labelPng, width: width + 6, height: height + 6 };
}

function arrowDraw(from, to, color, lineWidth, headScale) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const length = 24 * headScale;
  const spread = 12 * headScale;
  const base = { x: to.x - length * Math.cos(angle), y: to.y - length * Math.sin(angle) };
  const left = { x: base.x + spread * Math.sin(angle), y: base.y - spread * Math.cos(angle) };
  const right = { x: base.x - spread * Math.sin(angle), y: base.y + spread * Math.cos(angle) };
  const p = (point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`;
  return ['-stroke', color, '-strokewidth', String(lineWidth), '-fill', color,
    '-draw', `line ${p(from)} ${p(base)}`,
    '-draw', `polygon ${p(to)} ${p(left)} ${p(right)}`];
}

/**
 * Crop a raw capture, scale it to `width`, and draw arrows and labels given
 * in CSS pixels of the page. A label's `at` point is its top-left corner
 * unless `align` ('right' or 'center') or `valign` ('bottom') say otherwise.
 * An arrow runs from `from` (or from the edge of label `fromLabel` facing its
 * target) to `to`. `extend` adds a plain band of that many CSS pixels below
 * the crop.
 */
function annotate(raw, output, { crop: area, width = finalWidth, extend = 0, arrows = [], labels = [] }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-annotate-'));
  const crop = Object.fromEntries(Object.entries(area).map(([key, value]) => [key, Math.round(value)]));
  const scale = width / crop.width;
  const height = Math.round((crop.height + extend) * scale);
  const point = ({ x, y }) => ({ x: (x - crop.x) * scale, y: (y - crop.y) * scale });
  const placed = labels.map((label, index) => {
    const rendered = renderLabel(work, `label${index}`, label);
    const at = point(label.at);
    const x = label.align === 'right' ? at.x - rendered.width : label.align === 'center' ? at.x - rendered.width / 2 : at.x;
    const y = label.valign === 'bottom' ? at.y - rendered.height : at.y;
    return { ...rendered, x: Math.round(x), y: Math.round(y) };
  });
  for (const box of placed) {
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height,
      `Label outside ${path.basename(output)}: ${JSON.stringify(box)}`);
  }
  const args = [raw, '-crop', `${crop.width * deviceScale}x${crop.height * deviceScale}+${crop.x * deviceScale}+${crop.y * deviceScale}`,
    '+repage', '-filter', 'Lanczos', '-resize', `${width}x`];
  if (extend) {
    // The viewer's own background colour.
    args.push('-background', 'rgb(212,212,215)', '-gravity', 'North', '-extent', `${width}x${height}`, '-gravity', 'NorthWest');
  }
  for (const arrow of arrows) {
    const to = point(arrow.to);
    let from;
    if (arrow.fromLabel !== undefined) {
      // Start at the middle of the label's edge facing the target.
      const box = placed[arrow.fromLabel];
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      const dx = to.x - cx;
      const dy = to.y - cy;
      const t = Math.min(Math.abs((box.width / 2) / (dx || 1e-9)), Math.abs((box.height / 2) / (dy || 1e-9)));
      from = { x: cx + dx * t, y: cy + dy * t };
    } else from = point(arrow.from);
    args.push(...arrowDraw(from, to, 'white', 9, 1.25));
    args.push(...arrowDraw(from, to, accent, 4.5, 1));
  }
  for (const box of placed) args.push(box.file, '-geometry', `+${box.x}+${box.y}`, '-composite');
  args.push('-strip', output);
  magick(args);
  fs.rmSync(work, { recursive: true, force: true });
}

// --- Capture ----------------------------------------------------------------

(async () => {
  for (const tool of ['latexmk', 'lualatex', 'magick', 'ffmpeg']) {
    execFileSync('which', [tool], { stdio: 'pipe' });
  }
  fs.mkdirSync(outputDir, { recursive: true });
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-screenshots-')));
  const raw = (name) => path.join(workspace, `${name}.png`);
  const { source, pdf } = compileDemo(workspace);
  const sourceText = fs.readFileSync(source, 'utf8');
  vscode.workspace.workspaceFolders = [{ uri: uri(workspace) }];
  const preview = Object.assign(Object.create(exported.PdfPreview.prototype), {
    resource: uri(pdf),
    _sourceSelections: new Map(),
    _sourceGeneration: 0,
    _sourceBlocks: [],
    isPdfSourceProbe: value => value && Number.isFinite(value.page) && value.page >= 1 && Number.isFinite(value.x) && Number.isFinite(value.y),
    webviewEditor: { webview: { postMessage: message => requests.getStore().messages.push(message) } },
    openSourceReference: async reference => { requests.getStore().openedSource = reference; },
  });

  let origin;
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    response.setHeader('Cache-Control', 'no-store');
    if ((pathname === '/source-action' || pathname === '/source-block') && request.method === 'POST') {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        const result = { messages: [] };
        requests.run(result, async () => {
          if (pathname === '/source-block') await preview.copySourceBlock(JSON.parse(body));
          else await preview.handleLatexSourceAction(JSON.parse(body));
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify(result));
        }).catch(error => response.writeHead(500).end(String(error)));
      });
    } else if (pathname === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end(exported.PdfPreview.prototype.getWebviewContents.call({
        extensionRoot: uri(root),
        resource: uri('/document.pdf'),
        webviewEditor: { webview: {
          cspSource: origin,
          asWebviewUri: (value) => uri(origin + (value.path.startsWith(root) ? value.path.slice(root.length) : value.path)),
        } },
      }));
    } else if (pathname === '/document.pdf') {
      response.setHeader('Content-Type', 'application/pdf');
      response.end(fs.readFileSync(pdf));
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
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;

  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE || undefined });
    const open = async (viewport, deviceScaleFactor = deviceScale) => {
      const context = await browser.newContext({ viewport, deviceScaleFactor, colorScheme: 'light', permissions: ['clipboard-read', 'clipboard-write'] });
      const page = await context.newPage();
      page.on('pageerror', error => console.error('PAGE ERROR', error));
      await page.addInitScript(installDemoOverlays);
      await page.addInitScript(() => {
        window.receivedMessages = [];
        window.acquireVsCodeApi = () => ({
          getState: () => null,
          setState() {},
          postMessage: message => {
            if (message.type !== 'latex-source-action' && message.type !== 'copy-source-block') return;
            fetch(message.type === 'copy-source-block' ? '/source-block' : '/source-action', { method: 'POST', body: JSON.stringify(message) })
              .then(response => response.json())
              .then(async result => {
                if (Object.hasOwn(result, 'clipboardText')) await navigator.clipboard.writeText(result.clipboardText);
                for (const reply of result.messages) {
                  window.receivedMessages.push(reply);
                  window.postMessage(reply);
                }
              });
          },
        });
      });
      await page.goto(origin);
      await page.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet);
      await page.waitForFunction(() => document.querySelector('.page[data-page-number="1"] .textLayer')?.textContent.includes('Consequences'));
      // Send the blocks the extension finds for this PDF and its SyncTeX data.
      const blockMessages = { messages: [] };
      requests.run(blockMessages, () => preview.sendSourceBlocks());
      const [blocks] = blockMessages.messages;
      assert.ok(blocks.blocks.length >= 8, JSON.stringify(blocks));
      await page.evaluate(message => window.postMessage(message), blocks);
      await page.waitForTimeout(800);
      return { page, blocks: blocks.blocks };
    };
    const clipboard = page => page.evaluate(() => navigator.clipboard.readText());
    const replies = page => page.evaluate(() => receivedMessages.length);
    /** A block's first rectangle in viewport coordinates. */
    const blockBox = (page, block) => page.evaluate(rect => {
      const pageView = PDFViewerApplication.pdfViewer.getPageView(rect.page - 1);
      const box = pageView.div.querySelector('.canvasWrapper').getBoundingClientRect();
      const height = pageView.pdfPage.view[3];
      const [left, top] = pageView.viewport.convertToViewportPoint(rect.left, height - rect.top);
      const [right, bottom] = pageView.viewport.convertToViewportPoint(rect.right, height - rect.bottom);
      return { left: box.left + left, top: box.top + top, right: box.left + right, bottom: box.top + bottom,
        x: box.left + (left + right) / 2, y: box.top + (top + bottom) / 2 };
    }, block.rects[0]);
    const pageBox = page => page.locator('.page[data-page-number="1"]').boundingBox();
    const findBlock = (blocks, needle) => {
      const line = lineOf(sourceText, needle);
      const matches = blocks.filter(block => {
        const [start, end = start] = block.label.split(':').at(-1).split('-').map(Number);
        return start <= line && line <= end;
      }).sort((a, b) => (a.end - a.start) - (b.end - b.start));
      assert.ok(matches.length, `No block contains line ${line}: ${needle}`);
      return matches[0];
    };

    // (a) A selection with the Copy source / Go to source popup.
    {
      const viewport = { width: 1100, height: 800 };
      const { page } = await open(viewport);
      await page.evaluate(() => {
        const container = PDFViewerApplication.pdfViewer.container;
        container.scrollTop = container.scrollHeight;
      });
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
        const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
        const nodes = []; let combined = '';
        while (walker.nextNode()) { nodes.push({ node: walker.currentNode, start: combined.length }); combined += walker.currentNode.textContent; }
        const at = combined.indexOf('The complete graph');
        const until = combined.indexOf('= 9.', at) + 4;
        if (at < 0 || until < at) throw new Error('Missing selection in ' + combined);
        const first = nodes.find(n => n.start + n.node.length > at);
        const last = nodes.find(n => n.start + n.node.length >= until);
        const range = document.createRange();
        range.setStart(first.node, at - first.start); range.setEnd(last.node, until - last.start);
        window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
        first.node.parentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      const copyButton = page.getByRole('button', { name: 'Copy source', exact: true });
      await copyButton.waitFor();
      const before = await replies(page);
      await copyButton.click();
      await page.waitForFunction(count => receivedMessages.length > count, before);
      const copied = await clipboard(page);
      const itemLine = lineOf(sourceText, '$K_5$ is not planar');
      assert.equal(copied, `The complete graph $K_5$ is not planar, since $E = 10 > 3V - 6 = 9$.\nnotes/planar-graphs.tex:${itemLine}`);
      await page.evaluate(() => { window.demoCursor.hidden = true; });
      await page.waitForTimeout(300);
      await page.screenshot({ path: raw('copy-source') });
      const copyBox = await copyButton.boundingBox();
      const goBox = await page.getByRole('button', { name: 'Go to source', exact: true }).boundingBox();
      const popup = await page.locator('#latexSourceActions').boundingBox();
      const selection = await page.evaluate(() => {
        const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
        return { x: rect.x, y: rect.y, bottom: rect.bottom };
      });
      const paper = await pageBox(page);
      const popupBottom = popup.y + popup.height;
      const crop = { x: paper.x - 30, y: selection.y - 190, width: viewport.width - (paper.x - 30), height: 0 };
      crop.height = Math.min(viewport.height, paper.y + paper.height + 12) - crop.y;
      annotate(raw('copy-source'), path.join(outputDir, 'copy-source.png'), {
        crop,
        labels: [
          { text: 'Copy source (or Cmd+C)', at: { x: popup.x - 24, y: popupBottom + 14 }, align: 'right' },
          { text: 'Go to source opens\nthe file at that span', at: { x: viewport.width - 8, y: popup.y - 18 }, align: 'right', valign: 'bottom' },
          { text: copied, title: 'Clipboard', style: 'code', at: { x: selection.x - 12, y: popupBottom + 66 } },
        ],
        arrows: [
          { fromLabel: 0, to: { x: popup.x - 2, y: copyBox.y + copyBox.height / 2 } },
          { fromLabel: 1, to: { x: goBox.x + goBox.width / 2, y: goBox.y - 2 } },
        ],
      });
      console.log('copy-source.png: copied ' + JSON.stringify(copied));
      await page.context().close();
    }

    // (b) Shift held: every block outlined, Shift+click copies one.
    {
      const viewport = { width: 1100, height: 1000 };
      const { page, blocks } = await open(viewport);
      // Point at the title bar: the text below it is a paragraph block nested
      // in the theorem.
      const theorem = await blockBox(page, findBlock(blocks, '\\begin{theorem}'));
      const titleBar = { x: theorem.x + 140, y: theorem.top + 16 };
      await page.mouse.move(titleBar.x, titleBar.y, { steps: 4 });
      await page.keyboard.down('Shift');
      await page.locator('.latexBlockRegion.current').waitFor();
      const before = await replies(page);
      await page.mouse.click(titleBar.x, titleBar.y);
      await page.waitForFunction(count => receivedMessages.at(-1)?.type === 'source-block-result' && receivedMessages.length > count, before);
      assert.equal(await page.evaluate(() => receivedMessages.at(-1).message), 'Copied');
      const copied = await clipboard(page);
      assert.match(copied, /^\\begin\{theorem\}\n[\s\S]*\\end\{theorem\}\nnotes\/planar-graphs\.tex:\d+-\d+$/);
      await page.waitForTimeout(200);
      await page.screenshot({ path: raw('block-copy') });
      const current = await page.locator('.latexBlockRegion.current').boundingBox();
      const diagram = await blockBox(page, findBlock(blocks, '\\begin{tikzpicture}'));
      const item = await blockBox(page, findBlock(blocks, 'Every planar graph has a vertex'));
      const paper = await pageBox(page);
      const crop = { x: 0, y: toolbarHeight, width: viewport.width, height: item.bottom + 260 - toolbarHeight };
      annotate(raw('block-copy'), path.join(outputDir, 'block-copy.png'), {
        crop,
        labels: [
          { text: 'Hold Shift:\nblocks are\noutlined', at: { x: paper.x / 2, y: diagram.top + 10 }, align: 'center' },
          { text: 'Shift+click\ncopies a block\nwith its\nfile:lines', at: { x: (paper.x + paper.width + viewport.width) / 2, y: current.y + current.height + 30 }, align: 'center' },
          { text: copied, title: 'Clipboard', style: 'code', pointsize: 18, at: { x: paper.x + paper.width / 2, y: item.bottom + 18 }, align: 'center' },
        ],
        arrows: [
          { fromLabel: 0, to: { x: diagram.left - 2, y: diagram.top + 40 } },
          { fromLabel: 1, to: { x: current.x + current.width + 2, y: current.y + current.height / 2 } },
        ],
      });
      console.log('block-copy.png: copied ' + JSON.stringify(copied));
      await page.keyboard.up('Shift');
      await page.context().close();
    }

    // (c) The toolbar after a source was saved: warning, Recompile, Refresh.
    {
      const viewport = { width: 1100, height: 800 };
      const { page } = await open(viewport);
      // The message the extension sends when a saved input is newer than the PDF.
      await page.evaluate(() => window.postMessage({ type: 'pdf-freshness', stale: true, canRecompile: true, message: 'Recompile the document !', detail: 'notes/planar-graphs.tex was saved after this PDF was built.' }));
      await page.locator('#recompile').waitFor();
      await page.evaluate(() => { window.demoCursor.hidden = true; });
      await page.waitForTimeout(200);
      await page.screenshot({ path: raw('toolbar') });
      const recompile = await page.locator('#recompile').boundingBox();
      const refresh = await page.locator('#refresh').boundingBox();
      const status = await page.locator('#pdfFreshnessStatus').boundingBox();
      const bottom = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height + 2 });
      // The toolbar's right-hand group, over a plain band for the labels.
      const crop = { x: 650, y: 0, width: viewport.width - 650, height: toolbarHeight };
      annotate(raw('toolbar'), path.join(outputDir, 'toolbar.png'), {
        crop,
        width: crop.width * deviceScale,
        extend: 150,
        labels: [
          { text: 'A saved source is newer than the PDF', at: { x: status.x + status.width - 30, y: 42 }, align: 'right' },
          { text: 'Recompile: run its build task', at: { x: recompile.x - 4, y: 88 }, align: 'right' },
          { text: 'Refresh (Cmd+R): keeps page, zoom, scroll', at: { x: viewport.width - 8, y: 134 }, align: 'right' },
        ],
        arrows: [
          { from: { x: status.x + status.width / 2 + 20, y: 42 }, to: bottom(status) },
          { from: { x: recompile.x - 12, y: 88 }, to: bottom(recompile) },
          { from: { x: refresh.x + refresh.width / 2 + 10, y: 134 }, to: bottom(refresh) },
        ],
      });
      console.log('toolbar.png');
      await page.context().close();
    }

    // GIF: hold Shift, move across blocks, Shift+click a formula.
    {
      const viewport = { width: 1100, height: 1000 };
      const { page, blocks } = await open(viewport);
      const frames = fs.mkdtempSync(path.join(workspace, 'frames-'));
      let frame = 0;
      const shoot = async (repeat = 1) => {
        const file = path.join(frames, `f${String(frame++).padStart(4, '0')}.png`);
        await page.screenshot({ path: file });
        for (let i = 1; i < repeat; i++) fs.copyFileSync(file, path.join(frames, `f${String(frame++).padStart(4, '0')}.png`));
      };
      const intro = await blockBox(page, findBlock(blocks, 'A graph is \\emph{planar}'));
      const theorem = await blockBox(page, findBlock(blocks, '\\begin{theorem}'));
      const diagram = await blockBox(page, findBlock(blocks, '\\begin{tikzpicture}'));
      const formula = await blockBox(page, findBlock(blocks, 'E \\le 3V - 6'));
      const item = await blockBox(page, findBlock(blocks, 'Every planar graph has a vertex'));
      const paper = await pageBox(page);
      let pointer = { x: intro.x + 120, y: intro.y };
      await page.mouse.move(pointer.x - 40, pointer.y + 30);
      await page.mouse.move(pointer.x, pointer.y, { steps: 3 });
      const glide = async (to, steps = 7) => {
        const from = pointer;
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const eased = t * t * (3 - 2 * t);
          await page.mouse.move(from.x + (to.x - from.x) * eased, from.y + (to.y - from.y) * eased);
          await page.waitForTimeout(30);
          await shoot();
        }
        pointer = to;
      };
      await shoot(8);
      await page.evaluate(() => { window.demoKeycap.hidden = false; });
      await page.keyboard.down('Shift');
      await page.locator('.latexBlockRegion.current').waitFor();
      await page.waitForTimeout(100);
      await shoot(10);
      for (const target of [{ x: theorem.x + 140, y: theorem.top + 16 }, { x: diagram.x + 150, y: diagram.y }]) {
        await glide(target);
        await shoot(8);
      }
      // The blank part of the formula's line, right of the formula.
      await glide({ x: formula.left + (formula.right - formula.left) * 0.72, y: formula.y + 4 });
      await shoot(5);
      const before = await replies(page);
      await page.mouse.click(pointer.x, pointer.y);
      await page.waitForFunction(count => receivedMessages.length > count, before);
      const copied = await clipboard(page);
      assert.match(copied, /^\\begin\{equation\}\n[\s\S]*E \\le 3V - 6[\s\S]*\\end\{equation\}\nnotes\/planar-graphs\.tex:\d+-\d+$/);
      await page.evaluate(({ text, x, y }) => {
        const panel = window.demoClipboard;
        panel.lastChild.textContent = text;
        panel.hidden = false;
        panel.style.left = `${x - panel.offsetWidth / 2}px`;
        panel.style.top = `${y}px`;
      }, { text: copied, x: paper.x + paper.width / 2, y: item.bottom + 16 });
      await page.waitForTimeout(100);
      await shoot(25);
      await page.keyboard.up('Shift');
      await page.evaluate(() => { window.demoKeycap.hidden = true; });
      await page.waitForTimeout(150);
      await shoot(12);
      const gif = path.join(outputDir, 'block-copy.gif');
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '10', '-i', path.join(frames, 'f%04d.png'),
        '-vf', `crop=${viewport.width * deviceScale}:${Math.round(item.bottom + 175 - toolbarHeight) * deviceScale}:0:${toolbarHeight * deviceScale},scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
        '-loop', '0', gif]);
      console.log(`block-copy.gif: ${frame} frames, ${(fs.statSync(gif).size / 1e6).toFixed(2)} MB, copied ${JSON.stringify(copied)}`);
      await page.context().close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    if (!process.env.KEEP_SCREENSHOT_WORKSPACE) fs.rmSync(workspace, { recursive: true, force: true });
    else console.log('Raw captures kept in ' + workspace);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
