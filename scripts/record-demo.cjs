#!/usr/bin/env node
/* Record realistic README media (demo.mp4, demo.gif, and annotated screenshots)
 * from an ACTUAL macOS VS Code window running this extension against a
 * temporary copy of a LaTeX workspace (never modifying the original files).
 *
 * Annotations use sleek white rounded pills with a numbered accent circle and
 * slim haloed arrows (matching the atlas-osm documentation style).
 *
 * Usage:
 *   npm run compile && node scripts/record-demo.cjs
 *
 * Optional env vars:
 *   DEMO_WORKSPACE        Source LaTeX workspace (defaults to ~/Desktop/Quantum Inf Theory)
 *   VSCODE_EXECUTABLE     Path to VS Code executable
 *   BROWSER_EXECUTABLE    Chromium executable used only to render crisp SVG annotation overlays
 *   KEEP_DEMO_WORKSPACE=1 Keep temporary workspace and raw frames for inspection
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { _electron, chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(root, 'docs/images');
const qitSource = process.env.DEMO_WORKSPACE || path.join(os.homedir(), 'Desktop/Quantum Inf Theory');
const vscodeExecutable = process.env.VSCODE_EXECUTABLE || '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const chromeExecutable = process.env.BROWSER_EXECUTABLE || undefined;

// Rich teal accent — distinct from atlas-osm's magenta and the blue Shift block outlines.
const ACCENT = '#0D9488';

// --- macOS clipboard save/restore (so we never clobber the user's pasteboard) --

function initClipboardGuard(tmpRoot) {
  if (process.platform !== 'darwin') return { save() {}, restore() {} };
  const swift = path.join(tmpRoot, 'pasteboard.swift');
  const bin = path.join(tmpRoot, 'pasteboard');
  const saved = path.join(tmpRoot, 'pasteboard.json');
  fs.writeFileSync(swift, `
import AppKit
import Foundation
struct Flavor: Codable { let type: String; let data: Data }
let args = CommandLine.arguments
let board = NSPasteboard.general
if args[1] == "save" {
  let items = (board.pasteboardItems ?? []).map { item in
    item.types.compactMap { type in item.data(forType: type).map { Flavor(type: type.rawValue, data: $0) } }
  }
  try JSONEncoder().encode(items).write(to: URL(fileURLWithPath: args[2]))
} else if args[1] == "restore" {
  let saved = try JSONDecoder().decode([[Flavor]].self, from: Data(contentsOf: URL(fileURLWithPath: args[2])))
  let items = saved.map { flavors in
    let item = NSPasteboardItem()
    for flavor in flavors { item.setData(flavor.data, forType: NSPasteboard.PasteboardType(flavor.type)) }
    return item
  }
  board.clearContents()
  board.writeObjects(items)
}
`);
  execFileSync('/usr/bin/swiftc', [swift, '-o', bin], { stdio: 'pipe' });
  return {
    save() { execFileSync(bin, ['save', saved], { stdio: 'pipe' }); },
    restore() { try { execFileSync(bin, ['restore', saved], { stdio: 'pipe' }); } catch {} },
  };
}

// --- atlas-osm style vector callout annotation renderer ----------------------
// White rounded pill + colored circular badge number + dark crisp sans text +
// subtle shadow + slim colored arrow with white halo.

async function renderAnnotated(browser, rawPng, outputPng, {
  crop,        // { x, y, width, height } in logical CSS px
  logicalWidth = 1440,
  outWidth = 1440,
  extendBottom = 0, // extra band (in crop CSS px) below the cropped screenshot
  extendBg = '#1e1e1e',
  accent = ACCENT,
  pills = [],  // [{ num, text, x, y, align?: 'left'|'center'|'right', valign?: 'top'|'bottom', to: { x, y } }]
  codeCard,    // optional { title, text, x, y, width, align?: 'left'|'center'|'right' }
}) {
  const rawBuf = fs.readFileSync(rawPng);
  const pngWidth = rawBuf.readUInt32BE(16);
  const rawScale = pngWidth / logicalWidth;
  const b64 = rawBuf.toString('base64');
  const scale = outWidth / crop.width;
  const outHeight = Math.round((crop.height + extendBottom) * scale);

  const mapPt = (pt) => ({ x: (pt.x - crop.x) * scale, y: (pt.y - crop.y) * scale });
  const mappedPills = pills.map(p => ({
    ...p,
    pos: mapPt({ x: p.x, y: p.y }),
    target: p.to ? mapPt(p.to) : null,
  }));
  const mappedCard = codeCard ? {
    ...codeCard,
    pos: mapPt({ x: codeCard.x, y: codeCard.y }),
    scaledWidth: codeCard.width ? codeCard.width * scale : undefined,
  } : null;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${outWidth}px; height: ${outHeight}px; overflow: hidden; background: ${extendBg}; }
  .stage { position: relative; width: ${outWidth}px; height: ${outHeight}px; overflow: hidden; background: ${extendBg}; }
  .bg-clip {
    position: absolute; left: 0; top: 0;
    width: ${outWidth}px; height: ${Math.round(crop.height * scale)}px;
    overflow: hidden;
  }
  .bg {
    position: absolute;
    left: ${(-crop.x * scale).toFixed(2)}px;
    top: ${(-crop.y * scale).toFixed(2)}px;
    transform-origin: 0 0;
    transform: scale(${(scale / rawScale).toFixed(6)});
    image-rendering: -webkit-optimize-contrast;
  }
  svg.arrows {
    position: absolute; inset: 0; width: 100%; height: 100%;
    pointer-events: none; z-index: 10; overflow: visible;
  }
  .pill {
    position: absolute; z-index: 20;
    display: inline-flex; align-items: center; gap: 9px;
    padding: 5px 15px 5px 6px;
    background: #ffffff;
    border: 2.2px solid ${accent};
    border-radius: 999px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24), 0 1px 3px rgba(0, 0, 0, 0.14);
    font: 600 15.5px/1.2 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif;
    color: #111827;
    white-space: nowrap;
  }
  .pill .num {
    display: inline-flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; border-radius: 50%;
    background: ${accent}; color: #ffffff;
    font-size: 13.5px; font-weight: 700; flex-shrink: 0;
  }
  .code-card {
    position: absolute; z-index: 20;
    max-width: ${outWidth - 64}px;
    background: #14171c;
    border: 2px solid ${accent};
    border-radius: 10px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.30);
    padding: 10px 14px;
    color: #f3f4f6;
  }
  .code-card .card-head {
    margin-bottom: 6px;
    font: 600 12.5px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    color: #5eead4;
  }
  .code-card .card-body {
    font: 12.5px/1.45 Menlo, Monaco, "SF Mono", monospace;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .code-card .loc { color: #5eead4; font-weight: 600; }
</style>
</head>
<body>
<div class="stage" id="stage">
  <div class="bg-clip"><img class="bg" src="data:image/png;base64,${b64}"></div>
  <svg class="arrows" id="arrows" viewBox="0 0 ${outWidth} ${outHeight}"></svg>
  ${mappedPills.map((p, i) => `
    <div class="pill" id="pill-${i}"
      data-x="${p.pos.x.toFixed(2)}" data-y="${p.pos.y.toFixed(2)}"
      data-align="${p.align || 'left'}" data-valign="${p.valign || 'top'}"
      ${p.target ? `data-tx="${p.target.x.toFixed(2)}" data-ty="${p.target.y.toFixed(2)}"` : ''}>
      ${p.num !== undefined ? `<span class="num">${esc(p.num)}</span>` : ''}
      <span>${esc(p.text)}</span>
    </div>
  `).join('')}
  ${mappedCard ? `<div class="code-card" id="codeCard" data-x="${mappedCard.pos.x.toFixed(2)}" data-y="${mappedCard.pos.y.toFixed(2)}" data-align="${mappedCard.align || 'left'}" style="${mappedCard.scaledWidth ? `max-width:${Math.round(mappedCard.scaledWidth)}px;` : ''}"><div class="card-head">${esc(mappedCard.title || 'Clipboard')}</div><div class="card-body">${esc(mappedCard.text).replace(/([^\n]+)$/, '<span class="loc">$1</span>')}</div></div>` : ''}
</div>
<script>
  const accent = ${JSON.stringify(accent)};
  const svg = document.getElementById('arrows');
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  // Place pills according to align/valign, then draw razor-sharp slim arrows from nearest pill edge to target.
  for (const pill of document.querySelectorAll('.pill')) {
    const x0 = Number(pill.dataset.x);
    const y0 = Number(pill.dataset.y);
    const w = pill.offsetWidth;
    const h = pill.offsetHeight;
    const align = pill.dataset.align;
    const valign = pill.dataset.valign;
    const left = align === 'right' ? x0 - w : align === 'center' ? x0 - w / 2 : x0;
    const top = valign === 'bottom' ? y0 - h : y0;
    pill.style.left = Math.round(left) + 'px';
    pill.style.top = Math.round(top) + 'px';

    if (pill.dataset.tx !== undefined) {
      const tx = Number(pill.dataset.tx);
      const ty = Number(pill.dataset.ty);
      const cx = left + w / 2;
      const cy = top + h / 2;
      const dx = tx - cx;
      const dy = ty - cy;
      // Exit cleanly from the pill's rounded boundary toward target.
      const rx = w / 2;
      const ry = h / 2;
      const t = Math.min(Math.abs(rx / (dx || 1e-6)), Math.abs(ry / (dy || 1e-6)));
      const fx = cx + dx * t;
      const fy = cy + dy * t;
      const angle = Math.atan2(ty - fy, tx - fx);
      const headLen = 13;
      const headHalf = 6.2;
      const bx = tx - headLen * Math.cos(angle);
      const by = ty - headLen * Math.sin(angle);
      const lx = bx + headHalf * Math.sin(angle);
      const ly = by - headHalf * Math.cos(angle);
      const rxp = bx - headHalf * Math.sin(angle);
      const ryp = by + headHalf * Math.cos(angle);
      const pts = tx.toFixed(1)+','+ty.toFixed(1)+' '+lx.toFixed(1)+','+ly.toFixed(1)+' '+rxp.toFixed(1)+','+ryp.toFixed(1);

      // Subtle white halo underneath so arrows pop on both dark VS Code and light PDFs.
      svg.append(el('line', { x1: fx, y1: fy, x2: bx, y2: by, stroke: '#ffffff', 'stroke-width': 6.2, 'stroke-linecap': 'round', opacity: 0.9 }));
      svg.append(el('polygon', { points: pts, fill: '#ffffff', stroke: '#ffffff', 'stroke-width': 2.6, 'stroke-linejoin': 'round', opacity: 0.9 }));
      svg.append(el('line', { x1: fx, y1: fy, x2: bx, y2: by, stroke: accent, 'stroke-width': 3.2, 'stroke-linecap': 'round' }));
      svg.append(el('polygon', { points: pts, fill: accent }));
    }
  }
  const card = document.getElementById('codeCard');
  if (card) {
    const x0 = Number(card.dataset.x);
    const y0 = Number(card.dataset.y);
    const align = card.dataset.align;
    const left = align === 'right' ? x0 - card.offsetWidth : align === 'center' ? x0 - card.offsetWidth / 2 : x0;
    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(y0) + 'px';
  }
</script>
</body>
</html>`;

  const ctx = await browser.newContext({ viewport: { width: outWidth, height: outHeight }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  await p.setContent(html, { waitUntil: 'load' });
  await p.waitForTimeout(80);
  await p.screenshot({ path: outputPng });
  await ctx.close();
}

// --- Build temporary Quantum Inf Theory workspace ----------------------------

function prepareQitWorkspace(tmpRoot) {
  const ws = path.join(tmpRoot, 'Quantum Inf Theory');
  fs.mkdirSync(ws, { recursive: true });
  for (const name of ['.latexmkrc', '.gitignore', 'AGENTS.md', 'CLAUDE.md', 'README.md', 'style.sty', 'study-exercises.sty', 'main.tex']) {
    const src = path.join(qitSource, name);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(ws, name));
  }
  fs.cpSync(path.join(qitSource, '.vscode'), path.join(ws, '.vscode'), { recursive: true });
  fs.cpSync(path.join(qitSource, 'Lecture01'), path.join(ws, 'Lecture01'), { recursive: true });
  // Empty sibling folders so the VS Code Explorer matches a real multi-lecture course repo.
  for (let i = 2; i <= 14; i++) {
    fs.mkdirSync(path.join(ws, `Lecture${String(i).padStart(2, '0')}`), { recursive: true });
  }
  // Keep only Lecture01 in main.tex so incremental compiles finish in ~4.5s while page 3 stays identical!
  const mainTexPath = path.join(ws, 'main.tex');
  const fullMain = fs.readFileSync(mainTexPath, 'utf8');
  const fastMain = fullMain.replace(/\\newpage\n\\input\{Lecture02\/[\s\S]*?\\end\{document\}/, '\\end{document}');
  assert.notEqual(fastMain, fullMain, 'Failed to trim main.tex to Lecture01');
  fs.writeFileSync(mainTexPath, fastMain);

  // Create the "before" version of Lecture01/lecture01.tex with a visible bug on the
  // Eigenvectors TikZ diagram: arrow label says A|+> = 2|+> and lacks unit-length tick marks.
  const lec1Path = path.join(ws, 'Lecture01/lecture01.tex');
  const fixedLec1 = fs.readFileSync(lec1Path, 'utf8');
  const buggyLec1 = fixedLec1
    .replace(
      'node[above left] {$A\\ket{+}=3\\ket{+}$};',
      'node[above left] {$A\\ket{+}=2\\ket{+}$};',
    )
    .replace(
      /        % Unit-length marks make the factor of three visible\.\n[\s\S]*?        \}\n/,
      '',
    );
  assert.notEqual(buggyLec1, fixedLec1, 'Failed to prepare buggy TikZ diagram variant');
  fs.writeFileSync(lec1Path, buggyLec1);
  // Save the fixed version alongside in tmpRoot (outside ws) for our terminal agent script.
  const fixedCopy = path.join(tmpRoot, 'lecture01.fixed.tex');
  fs.writeFileSync(fixedCopy, fixedLec1);

  console.log('Compiling initial QIT PDF (Lecture01, page 3 diagram)...');
  execFileSync('latexmk', ['-lualatex', '-synctex=1', '-recorder', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], {
    cwd: ws,
    stdio: 'pipe',
  });
  // Ensure source mtime is safely older than PDF so block copy accepts immediately.
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(lec1Path, past, past);
  fs.utimesSync(mainTexPath, past, past);

  // Create a crisp real interactive CLI script ("claude") that runs inside VS Code's real
  // right-hand terminal: accepts the REAL pasted clipboard + prompt, actually edits
  // Lecture01/lecture01.tex, and actually runs latexmk!
  const binDir = path.join(tmpRoot, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const doneSignal = path.join(tmpRoot, 'agent-done.flag');
  const claudeCli = path.join(binDir, 'claude');
  fs.writeFileSync(claudeCli, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ws = process.cwd();
const fixedPath = ${JSON.stringify(fixedCopy)};
const lec1Path = path.join(ws, 'Lecture01/lecture01.tex');
const doneSignal = ${JSON.stringify(doneSignal)};

const c = {
  reset: '\\x1b[0m', dim: '\\x1b[2m', bold: '\\x1b[1m',
  orange: '\\x1b[38;5;208m', teal: '\\x1b[38;5;43m', green: '\\x1b[38;5;78m',
  red: '\\x1b[38;5;203m', gray: '\\x1b[38;5;245m', white: '\\x1b[97m',
  bgDel: '\\x1b[48;5;52m', bgAdd: '\\x1b[48;5;22m',
};

const W = (s) => process.stdout.write(s);
const cols = Math.max(46, (process.stdout.columns || 62) - 2);
const inner = Math.min(cols - 2, 56);
const visLen = (s) => s.replace(/\\x1b\\[[0-9;]*m/g, '').length;
const boxRow = (s) => c.orange + '│' + c.reset + s + ' '.repeat(Math.max(0, inner - visLen(s))) + c.orange + '│\\r\\n' + c.reset;
W('\\x1b]0;claude\\x07');
W('\\x1b[2J\\x1b[H');
W(c.orange + '╭' + '─'.repeat(inner) + '╮\\r\\n' + c.reset);
W(boxRow(' ' + c.bold + c.white + 'Claude Code' + c.reset + c.gray + ' · Quantum Inf Theory'));
W(boxRow(' ' + c.gray + 'AGENTS.md: recompile main.tex after edits'));
W(c.orange + '╰' + '─'.repeat(inner) + '╯\\r\\n\\r\\n' + c.reset);
W(c.teal + '❯ ' + c.reset);

if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');

let pasted = false;
let pasteBuf = '';
let pasteTimer = null;
let promptText = '';
let running = false;

function flushPaste() {
  pasteTimer = null;
  // Echo the EXACT verbatim clipboard text that Cmd+V pasted, preserving every line.
  const lines = pasteBuf.replace(/\\r\\n?/g, '\\n').replace(/\\n+$/, '').split('\\n');
  pasteBuf = '';
  lines.forEach((line, idx) => {
    const prefix = idx === 0 ? '' : '  ';
    const isLoc = idx === lines.length - 1 && /:\\d+/.test(line);
    const color = isLoc ? c.teal : c.gray;
    W(prefix + color + line + c.reset + '\\r\\n');
  });
  W('\\r\\n  ');
  pasted = true;
}

let lineCol = 2;
process.stdin.on('data', (chunk) => {
  if (running) return;
  if (chunk === '\\x03') process.exit(0);
  // Multi-line clipboard paste arrives as one burst (or bracketed paste).
  const cleaned = chunk.replace(/\\x1b\\[200~|\\x1b\\[201~/g, '');
  if (!pasted && (cleaned.includes('\\n') || cleaned.includes('\\r') || cleaned.length > 20 || pasteTimer)) {
    pasteBuf += cleaned;
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(flushPaste, 120);
    return;
  }
  for (const ch of cleaned) {
    if (ch === '\\r' || ch === '\\n') {
      if (pasted && promptText.trim().length > 0) {
        running = true;
        W('\\r\\n');
        runAgent();
        return;
      }
    } else if (ch === '\\x7f') {
      if (promptText.length > 0) { promptText = promptText.slice(0, -1); W('\\b \\b'); lineCol = Math.max(2, lineCol - 1); }
    } else if (ch >= ' ') {
      promptText += ch;
      W(c.white + ch + c.reset);
      lineCol += 1;
    }
  }
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function runAgent() {
  await sleep(250);
  W('\\r\\n' + c.green + '● ' + c.reset + c.bold + c.white + 'Read' + c.reset + c.gray + '(Lecture01/lecture01.tex:55-77)\\r\\n' + c.reset);
  await sleep(450);
  W(c.green + '● ' + c.reset + c.bold + c.white + 'Update' + c.reset + c.gray + '(Lecture01/lecture01.tex)\\r\\n' + c.reset);
  W(c.gray + '  ⎿ ' + c.bgDel + c.red + ' - node[above left] {$A\\\\ket{+}=2\\\\ket{+}$}; ' + c.reset + '\\r\\n');
  W(c.gray + '    ' + c.bgAdd + c.green + ' + node[above left] {$A\\\\ket{+}=3\\\\ket{+}$}; ' + c.reset + '\\r\\n');
  W(c.gray + '    ' + c.bgAdd + c.green + ' + \\\\foreach \\\\step in {1,2} { ... tick marks } ' + c.reset + '\\r\\n');

  // Actually apply the real edit on disk (triggers VS Code toolbar stale warning!).
  fs.copyFileSync(fixedPath, lec1Path);
  await sleep(650);

  W(c.teal + '● ' + c.reset + c.bold + c.white + 'Bash' + c.reset + c.gray + '(latexmk -lualatex -synctex=1 main.tex)\\r\\n' + c.reset);
  W(c.gray + '  ⎿ Compiling per AGENTS.md...\\r\\n' + c.reset);

  const child = spawn('latexmk', ['-lualatex', '-synctex=1', '-recorder', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], {
    cwd: ws, stdio: 'pipe',
  });
  await new Promise((resolve, reject) => {
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('latexmk exited ' + code)));
  });

  W(c.gray + '  ⎿ ' + c.green + '✓ Output written on main.pdf (0 errors)\\r\\n\\r\\n' + c.reset);
  W(c.white + 'Fixed the arrow label to ' + c.teal + 'A|+⟩ = 3|+⟩' + c.white + ' and added\\r\\n' + c.reset);
  W(c.white + 'the unit-length tick marks, then recompiled.\\r\\n\\r\\n' + c.reset);
  W(c.teal + '❯ ' + c.reset);
  fs.writeFileSync(doneSignal, 'done');
}
`, { mode: 0o755 });

  return { ws, lec1Path, fixedCopy, binDir, claudeCli, doneSignal };
}

// --- Main recording & screenshot capture in REAL VS Code ---------------------

(async () => {
  for (const tool of ['latexmk', 'lualatex', 'ffmpeg']) {
    execFileSync('which', [tool], { stdio: 'pipe' });
  }
  assert.ok(fs.existsSync(vscodeExecutable), `VS Code not found at ${vscodeExecutable}`);
  assert.ok(fs.existsSync(qitSource), `QIT source folder not found at ${qitSource}`);
  fs.mkdirSync(outputDir, { recursive: true });

  const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-real-demo-')));
  const rawDir = path.join(tmpRoot, 'raw');
  const framesDir = path.join(tmpRoot, 'frames');
  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const clipGuard = initClipboardGuard(tmpRoot);
  clipGuard.save();

  let app;
  let annotBrowser;
  try {
    const { ws, lec1Path, claudeCli, doneSignal } = prepareQitWorkspace(tmpRoot);

    const userData = path.join(tmpRoot, 'user-data');
    const extDir = path.join(tmpRoot, 'exts');
    fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
    fs.mkdirSync(extDir, { recursive: true });
    fs.symlinkSync(root, path.join(extDir, 'guillemmassague.pdf-local-1.6.18'));
    fs.writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({
      'workbench.startupEditor': 'none',
      'window.restoreWindows': 'none',
      'workbench.colorTheme': 'Default Dark Modern',
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'workbench.panel.defaultLocation': 'right',
      'chat.commandCenter.enabled': false,
      'chat.disableAIFeatures': true,
      'pdf-preview.default.scale': 'page-width',
      'pdf-preview.blockCopy.maxLines': 7,
      'terminal.integrated.fontFamily': 'Menlo, Monaco, monospace',
      'terminal.integrated.fontSize': 11,
      'terminal.integrated.lineHeight': 1.24,
      'terminal.integrated.cursorBlinking': false,
      'terminal.integrated.tabs.title': '${sequence}',
      'terminal.integrated.profiles.osx': {
        claude: { path: claudeCli },
      },
      'terminal.integrated.defaultProfile.osx': 'claude',
      'terminal.integrated.enableMultiLinePasteWarning': 'never',
    }));

    console.log('Launching REAL VS Code...');
    app = await _electron.launch({
      executablePath: vscodeExecutable,
      args: [
        '--user-data-dir=' + userData,
        '--extensions-dir=' + extDir,
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--new-window',
        ws,
        path.join(ws, 'main.pdf'),
      ],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    });

    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const bw = await app.browserWindow(win);
    await bw.evaluate((w) => { w.setSize(1440, 860); w.center(); });
    await win.waitForTimeout(800);
    const winLogical = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    console.log('VS Code logical viewport:', winLogical);

    // Wait for the real PDF preview webview iframe.
    let frame;
    for (let i = 0; i < 100; i++) {
      for (const f of win.frames()) {
        if (await f.locator('#latexSourceActions').count().catch(() => 0)) { frame = f; break; }
      }
      if (frame) break;
      await win.waitForTimeout(250);
    }
    assert.ok(frame, 'PDF Preview webview frame not found inside VS Code');
    await frame.waitForFunction(() => window.PDFViewerApplication?.pdfDocument && PDFViewerApplication.isInitialViewSet, null, { timeout: 25000 });

    // Open the real right-side panel (Terminal directly running our claude CLI profile!)
    const togglePanel = win.locator('[aria-label*="Toggle Panel"]').first();
    await togglePanel.click();
    await win.waitForTimeout(1800);

    // Widen the right-side terminal panel via its actual VS Code sash so full LaTeX lines fit cleanly without mid-word wraps.
    const termPanel = win.locator('.part.panel').first();
    const panelBox = await termPanel.boundingBox();
    if (panelBox && panelBox.width < 430) {
      // Find the vertical sash sitting right on the panel's left edge.
      const sashes = win.locator('.monaco-sash.vertical');
      const count = await sashes.count();
      for (let i = 0; i < count; i++) {
        const sb = await sashes.nth(i).boundingBox();
        if (sb && Math.abs(sb.x + sb.width / 2 - panelBox.x) <= 8 && sb.height > 300) {
          const sx = sb.x + sb.width / 2;
          const sy = sb.y + sb.height / 2;
          await win.mouse.move(sx, sy);
          await win.mouse.down();
          await win.mouse.move(sx - (445 - panelBox.width), sy, { steps: 10 });
          await win.mouse.up();
          await win.waitForTimeout(500);
          break;
        }
      }
    }
    const newPanelBox = await termPanel.boundingBox();
    console.log('Right panel box after resize:', newPanelBox);
    // Clear & re-draw banner if panel resized so column width matches!
    if (panelBox && newPanelBox && newPanelBox.width > panelBox.width + 20) {
      await win.locator('.terminal').first().click();
      await win.waitForTimeout(100);
    }
    const sidebarBox = await win.locator('.part.sidebar').first().boundingBox();
    if (sidebarBox && sidebarBox.width > 230) {
      const dragX = sidebarBox.x + sidebarBox.width;
      const dragY = sidebarBox.y + 200;
      await win.mouse.move(dragX, dragY);
      await win.mouse.down();
      await win.mouse.move(sidebarBox.x + 205, dragY, { steps: 6 });
      await win.mouse.up();
      await win.waitForTimeout(400);
    }

    // Scroll main.pdf to Page 3 (Eigenvectors and eigenvalues + TikZ diagram).
    const scrollToDiagram = async () => {
      await frame.evaluate(() => {
        PDFViewerApplication.pdfViewer.currentPageNumber = 3;
      });
      await frame.waitForFunction(() => document.querySelector('.page[data-page-number="3"] .textLayer')?.textContent.includes('Eigenvectors'), null, { timeout: 20000 });
      await frame.evaluate(() => {
        const container = document.getElementById('viewerContainer');
        const page3 = document.querySelector('.page[data-page-number="3"]');
        container.scrollTop = page3.offsetTop + page3.clientHeight * 0.44;
      });
      await win.waitForTimeout(700);
    };
    await scrollToDiagram();

    // Inject ONLY a subtle pointer SVG + unobtrusive macOS keycap pill on the VS Code window
    // (Playwright doesn't paint the OS mouse cursor into screenshots).
    await win.evaluate(() => {
      const NS = 'http://www.w3.org/2000/svg';
      const cur = document.createElement('div');
      cur.id = '__demoCursor';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('width', '20');
      svg.setAttribute('height', '28');
      svg.setAttribute('viewBox', '0 0 20 28');
      const pathEl = document.createElementNS(NS, 'path');
      pathEl.setAttribute('d', 'M2 2v20l5-5 4 9 3.4-1.5-4-8.8H17z');
      pathEl.setAttribute('fill', '#000');
      pathEl.setAttribute('stroke', '#fff');
      pathEl.setAttribute('stroke-width', '1.6');
      pathEl.setAttribute('stroke-linejoin', 'round');
      svg.append(pathEl);
      cur.append(svg);
      Object.assign(cur.style, { position: 'fixed', left: '-60px', top: '-60px', zIndex: 999999, pointerEvents: 'none', margin: '-2px 0 0 -2px' });
      document.body.append(cur);

      const cap = document.createElement('div');
      cap.id = '__demoKeycap';
      Object.assign(cap.style, {
        position: 'fixed', left: '264px', bottom: '36px', zIndex: 999998, pointerEvents: 'none',
        padding: '6px 13px', borderRadius: '8px',
        background: 'rgba(20, 22, 26, 0.88)', color: '#ffffff',
        border: '1px solid rgba(255,255,255,0.25)',
        boxShadow: '0 6px 18px rgba(0,0,0,0.35)',
        font: '600 13.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
        display: 'none',
      });
      document.body.append(cap);
    });

    const setCursor = (pt, visible = true) => win.evaluate(({ x, y, v }) => {
      const c = document.getElementById('__demoCursor');
      c.style.display = v ? 'block' : 'none';
      if (v) { c.style.left = x + 'px'; c.style.top = y + 'px'; }
    }, { x: pt.x, y: pt.y, v: visible });

    const setKeycap = (label) => win.evaluate((text) => {
      const el = document.getElementById('__demoKeycap');
      if (!text) { el.style.display = 'none'; return; }
      el.textContent = text;
      el.style.display = 'block';
    }, label);

    // Find the webview iframe's absolute coordinates inside the VS Code window!
    const getWebviewOffset = async () => {
      // VS Code nests custom editor webviews inside an outer webview iframe -> active-frame iframe.
      const framesChain = [];
      let cur = frame;
      while (cur && cur !== win.mainFrame()) {
        framesChain.unshift(cur);
        cur = cur.parentFrame();
      }
      let ox = 0, oy = 0;
      for (const f of framesChain) {
        const el = await f.frameElement();
        const box = await el.boundingBox();
        if (box) { ox = box.x; oy = box.y; } // Playwright boundingBox is already relative to top-level page!
      }
      return { x: ox, y: oy };
    };
    const wvOffset = await getWebviewOffset();
    const wvBox = await (await frame.frameElement()).boundingBox();
    console.log('Webview box in real VS Code:', wvBox);
    await win.evaluate((x) => { document.getElementById('__demoKeycap').style.left = (x + 14) + 'px'; }, Math.round(wvBox.x));

    // Compute exact window coordinates of blocks on Page 3 by temporarily pressing Shift and reading .latexBlockRegion!
    const getPage3DiagramCenter = async () => {
      const rect = await frame.evaluate(() => {
        const page3 = document.querySelector('.page[data-page-number="3"] .canvasWrapper');
        const b = page3.getBoundingClientRect();
        // From SyncTeX inspection: tikzpicture spans y = 621..764 on an 842pt A4 page (~74% to 90%).
        return {
          left: b.left + b.width * 0.12,
          right: b.left + b.width * 0.88,
          top: b.top + b.height * 0.74,
          bottom: b.top + b.height * 0.90,
          x: b.left + b.width * 0.62,
          y: b.top + b.height * 0.81,
          formulaX: b.left + b.width * 0.50,
          formulaY: b.top + b.height * 0.68,
          pageLeft: b.left, pageTop: b.top, pageWidth: b.width, pageHeight: b.height,
        };
      });
      return {
        ...rect,
        winX: wvOffset.x + rect.x,
        winY: wvOffset.y + rect.y,
        winFormulaX: wvOffset.x + rect.formulaX,
        winFormulaY: wvOffset.y + rect.formulaY,
      };
    };

    let frameIdx = 0;
    const shoot = async (repeat = 1) => {
      const file = path.join(framesDir, `f${String(frameIdx++).padStart(4, '0')}.png`);
      await win.screenshot({ path: file });
      for (let i = 1; i < repeat; i++) {
        fs.copyFileSync(file, path.join(framesDir, `f${String(frameIdx++).padStart(4, '0')}.png`));
      }
    };

    const diag = await getPage3DiagramCenter();
    let pointer = { x: diag.winFormulaX - 90, y: diag.winFormulaY - 50 };
    const glide = async (to, steps = 8) => {
      const from = pointer;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const e = t * t * (3 - 2 * t);
        const pt = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
        await win.mouse.move(pt.x, pt.y);
        await setCursor(pt, true);
        await win.waitForTimeout(25);
        await shoot();
      }
      pointer = to;
    };

    // =========================================================================
    // RECORDING: REAL 4-STEP WORKFLOW INSIDE REAL VS CODE
    // =========================================================================
    console.log('Recording Beat 1: Hold Shift & Shift+click TikZ diagram...');
    // Focus PDF webview first cleanly.
    await win.mouse.click(wvBox.x + 12, wvBox.y + 60);
    await win.waitForTimeout(150);
    await win.mouse.move(pointer.x, pointer.y);
    await setCursor(pointer, true);
    await shoot(8);

    // Hold REAL Shift inside real VS Code!
    await setKeycap('⇧ Shift  —  hold to outline LaTeX blocks');
    await win.keyboard.down('Shift');
    await win.mouse.move(pointer.x + 2, pointer.y);
    await frame.locator('.latexBlockRegion').first().waitFor({ timeout: 8000 });
    await win.waitForTimeout(120);
    await shoot(8);

    // Glide across equation to the TikZ diagram (where A|+> = 2|+> typo sits!)
    await glide({ x: diag.winFormulaX, y: diag.winFormulaY }, 7);
    await shoot(5);
    await glide({ x: diag.winX, y: diag.winY }, 8);
    await shoot(5);

    // REAL Shift+click copies the TikZ diagram + Lecture01/lecture01.tex:55-78 to REAL macOS clipboard!
    await setKeycap('⇧ Shift + Click  —  copy LaTeX + file:lines');
    await win.mouse.click(diag.winX, diag.winY);
    await frame.locator('#latexBlockStatus.visible').waitFor({ timeout: 8000 });
    await win.waitForTimeout(150);
    const copiedDiagram = execFileSync('pbpaste', { encoding: 'utf8' });
    console.log('Real clipboard after Shift+click:\n' + copiedDiagram);
    assert.ok(copiedDiagram.includes('tikzpicture'), 'Expected tikzpicture in clipboard');
    assert.ok(copiedDiagram.includes('Lecture01/lecture01.tex:'), 'Expected Lecture01/lecture01.tex line ref');
    await shoot(10);

    await win.keyboard.up('Shift');
    await setKeycap('');
    await win.waitForTimeout(120);
    await shoot(4);

    // Beat 2: Click REAL right-side VS Code Terminal & paste REAL clipboard!
    console.log('Recording Beat 2: Paste into real right-side VS Code Terminal...');
    const termBox = await win.locator('.terminal').first().boundingBox();
    const termTarget = { x: termBox.x + 120, y: termBox.y + 130 };
    await glide(termTarget, 9);
    await win.mouse.click(termTarget.x, termTarget.y);
    await win.waitForTimeout(150);

    await setKeycap('⌘V  —  paste into Claude Code');
    // Actually use Meta+v to paste the REAL clipboard written by Shift+click!
    await win.keyboard.press('Meta+v');
    await win.waitForTimeout(450);
    await shoot(10);

    await setKeycap('');
    for (const part of ['Fix the blue arrow label to A|+> = 3|+> ', 'and add tick marks.']) {
      await win.keyboard.type(part, { delay: 14 });
      await shoot(4);
    }
    await shoot(6);

    // Beat 3: Press real Enter to submit! Agent edits Lecture01/lecture01.tex & runs real latexmk!
    console.log('Recording Beat 3: Agent edits Lecture01/lecture01.tex & runs real latexmk...');
    await win.keyboard.press('Enter');

    // Capture frames as the real terminal updates and the real toolbar shows "Recompile the document !"
    // then runs real latexmk and triggers real in-place auto-reload of main.pdf!
    await setCursor(termTarget, false);
    const prevDocHandle = await frame.evaluate(() => {
      window.__beforeReloadDoc = window.PDFViewerApplication.pdfDocument;
      return true;
    });
    assert.ok(prevDocHandle);

    let reloaded = false;
    const deadline = Date.now() + 30000;
    let pollStep = 0;
    while (Date.now() < deadline) {
      await win.waitForTimeout(300);
      pollStep += 1;
      // Record frames briskly during diff/compile start, throttle slightly during latexmk wait so video stays snappy!
      if (pollStep <= 6 || pollStep % 3 === 0) {
        await shoot(2);
      }
      const isDone = fs.existsSync(doneSignal);
      const docChanged = await frame.evaluate(() =>
        window.PDFViewerApplication?.pdfDocument &&
        window.PDFViewerApplication.pdfDocument !== window.__beforeReloadDoc &&
        document.querySelector('.page[data-page-number="3"] .textLayer')?.textContent.includes('3')
      ).catch(() => false);
      if (isDone && docChanged) {
        reloaded = true;
        break;
      }
    }
    assert.ok(reloaded, 'PDF did not auto-reload after real latexmk compile');
    console.log('Recording Beat 4: Real PDF auto-reloaded in place on Page 3!');
    await win.waitForTimeout(500);

    // Confirm we are STILL on page 3!
    const currentPage = await frame.evaluate(() => PDFViewerApplication.pdfViewer.currentPageNumber);
    console.log('Page after auto-reload:', currentPage);
    assert.equal(currentPage, 3, 'Expected PDF to stay on page 3 after reload');
    await shoot(24);

    // =========================================================================
    // CAPTURE RAW RETINA FRAMES FOR ALL 4 ANNOTATED SCREENSHOTS (atlas-osm style)
    // =========================================================================
    console.log('Capturing raw frames from real VS Code for annotated screenshots...');

    // 1. workflow-overview raw (Shift held on updated Page 3 + real right terminal showing completed agent loop!)
    await setKeycap('');
    await setCursor(pointer, false);
    const updatedDiag = await getPage3DiagramCenter();
    await win.mouse.move(updatedDiag.winX, updatedDiag.winY);
    await win.keyboard.down('Shift');
    await frame.locator('.latexBlockRegion.current').waitFor({ timeout: 8000 });
    await win.waitForTimeout(200);
    const rawOverview = path.join(rawDir, 'workflow-overview.png');
    await win.screenshot({ path: rawOverview });
    await win.keyboard.up('Shift');
    await win.waitForTimeout(150);

    // 2. block-copy raw (close terminal panel so PDF gets wide crisp view, scroll so full TikZ diagram + caption fit!)
    await togglePanel.click();
    await win.mouse.move(700, 400); // move off Toggle Panel so tooltip disappears
    await win.waitForTimeout(700);
    await frame.evaluate(() => {
      PDFViewerApplication.pdfViewer.currentPageNumber = 3;
    });
    await frame.waitForFunction(() => document.querySelector('.page[data-page-number="3"] .textLayer')?.textContent.includes('Eigenvectors'), null, { timeout: 20000 });
    await frame.evaluate(() => {
      const container = document.getElementById('viewerContainer');
      const page3 = document.querySelector('.page[data-page-number="3"]');
      container.scrollTop = page3.offsetTop + page3.clientHeight * 0.56;
    });
    await win.waitForTimeout(600);
    const wideWvBox = await (await frame.frameElement()).boundingBox();
    const wideDiag = await getPage3DiagramCenter();
    await win.mouse.move(wideDiag.winX + 40, wideDiag.winY);
    await setCursor({ x: wideDiag.winX + 40, y: wideDiag.winY }, true);
    await win.keyboard.down('Shift');
    await frame.locator('.latexBlockRegion.current').waitFor({ timeout: 8000 });
    await win.mouse.click(wideDiag.winX + 40, wideDiag.winY);
    await frame.locator('#latexBlockStatus.visible').waitFor({ timeout: 8000 });
    await win.waitForTimeout(180);
    const copiedFixedDiagram = execFileSync('pbpaste', { encoding: 'utf8' });
    const rawBlockCopy = path.join(rawDir, 'block-copy.png');
    await win.screenshot({ path: rawBlockCopy });

    // 2b. block-copy-nested raw (stay on the exact same page/scroll, move pointer off the inner
    //     TikZ diagram onto the outer enclosing `Eigenvectors and eigenvalues` statement prose,
    //     and Shift+click to copy the whole outer block L41-91!)
    await win.keyboard.up('Shift');
    await win.waitForTimeout(1450); // let previous Copied toast fade out cleanly
    const outerTarget = { x: wideDiag.winFormulaX + 245, y: wideDiag.winFormulaY - 40 };
    await win.mouse.move(outerTarget.x, outerTarget.y);
    await setCursor(outerTarget, true);
    await win.keyboard.down('Shift');
    await frame.locator('.latexBlockRegion.current').waitFor({ timeout: 8000 });
    await win.mouse.click(outerTarget.x, outerTarget.y);
    await frame.locator('#latexBlockStatus.visible').waitFor({ timeout: 8000 });
    await win.waitForTimeout(180);
    const copiedOuterBlock = execFileSync('pbpaste', { encoding: 'utf8' });
    console.log('Copied outer nested block:\n' + copiedOuterBlock);
    assert.ok(copiedOuterBlock.includes('\\begin{parag}{Eigenvectors and eigenvalues}'), 'Expected outer parag block in clipboard');
    const rawBlockNested = path.join(rawDir, 'block-copy-nested.png');
    await win.screenshot({ path: rawBlockNested });

    await win.keyboard.up('Shift');
    await setCursor({ x: 0, y: 0 }, false);
    // Let the 1200ms block-copy "Copied" toast disappear cleanly before copy-source.png!
    await win.waitForTimeout(1450);

    // 3. copy-source raw (select "obey A|+> = 3|+> and A|-> = |->." on Page 3 & click Copy source!)
    await frame.evaluate(() => {
      const layer = document.querySelector('.page[data-page-number="3"] .textLayer');
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      const nodes = []; let combined = '';
      while (walker.nextNode()) { nodes.push({ node: walker.currentNode, start: combined.length }); combined += walker.currentNode.textContent; }
      const at = combined.indexOf('obey');
      const until = combined.indexOf('Thus its eigenvalues', at);
      if (at < 0 || until < at) throw new Error('Selection not found on page 3');
      // Trim trailing whitespace before "Thus"
      let endPos = until;
      while (endPos > at && /\s/.test(combined[endPos - 1])) endPos--;
      const first = nodes.find(n => n.start + n.node.length > at);
      const last = nodes.find(n => n.start + n.node.length >= endPos);
      const range = document.createRange();
      range.setStart(first.node, at - first.start);
      range.setEnd(last.node, endPos - last.start);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      first.node.parentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const copyBtn = frame.getByRole('button', { name: 'Copy source', exact: true });
    await copyBtn.waitFor({ timeout: 8000 });
    await copyBtn.click();
    await frame.locator('.latexSourceActionsStatus').filter({ hasText: 'Copied' }).waitFor({ timeout: 8000 });
    await win.waitForTimeout(200);
    const copiedInline = execFileSync('pbpaste', { encoding: 'utf8' });
    console.log('Copied inline math:\n' + copiedInline);
    const popupLocal = await frame.locator('#latexSourceActions').boundingBox();
    const copyBtnLocal = await copyBtn.boundingBox();
    const goBtnLocal = await frame.getByRole('button', { name: 'Go to source', exact: true }).boundingBox();
    const rawCopySource = path.join(rawDir, 'copy-source.png');
    await win.screenshot({ path: rawCopySource });
    // Clear selection
    await frame.evaluate(() => window.getSelection().removeAllRanges());
    await win.mouse.click(wideWvBox.x + 12, wideWvBox.y + 60);
    await win.waitForTimeout(200);

    // 4. toolbar raw (trigger real stale state by touching Lecture01/lecture01.tex + open compact Find bar!)
    const now = new Date(Date.now() + 5000);
    fs.utimesSync(lec1Path, now, now);
    await frame.locator('#pdfFreshnessStatus:not([hidden])').waitFor({ timeout: 8000 });
    await frame.locator('#viewFindButton').click();
    await frame.locator('#findInput').fill('eigenvalue');
    await win.waitForTimeout(450);
    const findBarBox = await frame.locator('#findbar').boundingBox();
    const statusBox = await frame.locator('#pdfFreshnessStatus').boundingBox();
    const recompileBox = await frame.locator('#recompile').boundingBox();
    const refreshBox = await frame.locator('#refresh').boundingBox();
    const rawToolbar = path.join(rawDir, 'toolbar.png');
    await win.screenshot({ path: rawToolbar });

    await app.close();
    app = null;

    // =========================================================================
    // ENCODE DEMO VIDEO (MP4 + GIF) & RENDER ATLAS-OSM STYLE ANNOTATIONS
    // =========================================================================
    const mp4 = path.join(outputDir, 'demo.mp4');
    const gif = path.join(outputDir, 'demo.gif');
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-framerate', '10',
      '-i', path.join(framesDir, 'f%04d.png'),
      '-vf', 'scale=1280:-2:flags=lanczos',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart',
      mp4,
    ]);
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-framerate', '10',
      '-i', path.join(framesDir, 'f%04d.png'),
      '-vf', 'scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle',
      '-loop', '0',
      gif,
    ]);
    console.log(`demo.mp4: ${frameIdx} frames, ${(fs.statSync(mp4).size / 1e6).toFixed(2)} MB`);
    console.log(`demo.gif: ${frameIdx} frames, ${(fs.statSync(gif).size / 1e6).toFixed(2)} MB`);

    // Render all 4 screenshots with atlas-osm style white rounded pills + numbered teal circles + slim arrows!
    annotBrowser = await chromium.launch({ headless: true, executablePath: chromeExecutable });

    // (1) workflow-overview.png (full real VS Code window)
    await renderAnnotated(annotBrowser, rawOverview, path.join(outputDir, 'workflow-overview.png'), {
      crop: { x: 0, y: 0, width: winLogical.width, height: winLogical.height },
      logicalWidth: winLogical.width,
      outWidth: 1440,
      pills: [
        {
          num: 1, text: 'Hold Shift + click any block',
          x: 274, y: 786,
          to: { x: wvOffset.x + updatedDiag.left + 46, y: wvOffset.y + updatedDiag.bottom + 8 },
        },
        {
          num: 2, text: 'Paste exact LaTeX + file:lines',
          x: termBox.x - 14, y: 222, align: 'right',
          to: { x: termBox.x + 18, y: 238 },
        },
        {
          num: 3, text: 'Agent edits & runs latexmk',
          x: 1426, y: 695, align: 'right',
          to: { x: termBox.x + 195, y: 468 },
        },
        {
          num: 4, text: 'PDF reloads in place (same page)',
          x: 345, y: 130,
          to: { x: 405, y: 108 },
        },
      ],
    });
    console.log('workflow-overview.png done');

    // (2) block-copy.png (inner nested block: TikZ diagram inside Eigenvectors statement)
    const bcCrop = {
      x: Math.round(wideWvBox.x),
      y: Math.round(wideWvBox.y + 42),
      width: Math.round(wideWvBox.width),
      height: Math.round(wideWvBox.height - 42),
    };
    await renderAnnotated(annotBrowser, rawBlockCopy, path.join(outputDir, 'block-copy.png'), {
      crop: bcCrop,
      logicalWidth: winLogical.width,
      extendBottom: 195,
      extendBg: '#d4d4d7',
      outWidth: 1320,
      pills: [
        {
          num: 1, text: 'Outer block (whole section)',
          x: bcCrop.x + 22, y: wideDiag.winFormulaY - 122,
          to: { x: wideDiag.winFormulaX - 310, y: wideDiag.winFormulaY - 110 },
        },
        {
          num: 2, text: 'Nested inner formula blocks',
          x: bcCrop.x + 22, y: wideDiag.winFormulaY - 12,
          to: { x: wideDiag.winFormulaX - 224, y: wideDiag.winFormulaY + 4 },
        },
        {
          num: 3, text: 'Shift+click copies innermost block',
          x: bcCrop.x + bcCrop.width - 24, y: wideDiag.winY - 115, align: 'right',
          to: { x: wideDiag.winX + 46, y: wideDiag.winY - 10 },
        },
      ],
      codeCard: {
        title: 'Clipboard (inner nested diagram)',
        text: copiedFixedDiagram,
        x: bcCrop.x + bcCrop.width / 2,
        y: bcCrop.y + bcCrop.height + 14,
        align: 'center',
      },
    });
    console.log('block-copy.png done');

    // (2b) block-copy-nested.png (same page: pointing outside inner blocks selects the whole outer section!)
    await renderAnnotated(annotBrowser, rawBlockNested, path.join(outputDir, 'block-copy-nested.png'), {
      crop: bcCrop,
      logicalWidth: winLogical.width,
      extendBottom: 238,
      extendBg: '#d4d4d7',
      outWidth: 1320,
      pills: [
        {
          num: 1, text: 'Point outside inner blocks → selects whole outer block',
          x: bcCrop.x + bcCrop.width - 24, y: wideDiag.winFormulaY - 148, align: 'right',
          to: { x: outerTarget.x + 6, y: outerTarget.y - 6 },
        },
        {
          num: 2, text: 'Inner formulas & diagram stay clickable',
          x: bcCrop.x + 26, y: wideDiag.winY + 188,
          to: { x: wideDiag.winFormulaX - 295, y: wideDiag.winY + 128 },
        },
      ],
      codeCard: {
        title: 'Clipboard (enclosing statement block)',
        text: copiedOuterBlock,
        x: bcCrop.x + bcCrop.width / 2,
        y: bcCrop.y + bcCrop.height + 16,
        width: 860,
        align: 'center',
      },
    });
    console.log('block-copy-nested.png done');

    // (3) copy-source.png (Eigenvectors inline math selection + Copy source / Go to source popup + clean Clipboard card!)
    const csCrop = {
      x: Math.round(wideWvBox.x + 70),
      y: Math.round(wideDiag.winFormulaY - 155),
      width: Math.round(wideWvBox.width - 140),
      height: 335,
    };
    await renderAnnotated(annotBrowser, rawCopySource, path.join(outputDir, 'copy-source.png'), {
      crop: csCrop,
      logicalWidth: winLogical.width,
      extendBottom: 108,
      extendBg: '#ffffff',
      outWidth: 1320,
      pills: [
        {
          num: 1, text: 'Copy source (or Cmd+C)',
          x: popupLocal.x - 28, y: popupLocal.y + 44, align: 'right',
          to: { x: copyBtnLocal.x - 2, y: copyBtnLocal.y + copyBtnLocal.height / 2 },
        },
        {
          num: 2, text: 'Go to source opens exact span',
          x: csCrop.x + csCrop.width - 20, y: popupLocal.y - 26, align: 'right', valign: 'bottom',
          to: { x: goBtnLocal.x + goBtnLocal.width / 2, y: goBtnLocal.y - 2 },
        },
      ],
      codeCard: {
        title: 'Clipboard',
        text: copiedInline,
        x: csCrop.x + csCrop.width / 2,
        y: csCrop.y + csCrop.height + 12,
        align: 'center',
      },
    });
    console.log('copy-source.png done');

    // (4) toolbar.png (clean VS Code tab + compact PDF toolbar + 1-row Find bar + stale warning + Recompile + Refresh!)
    const tbCrop = {
      x: Math.round(wideWvBox.x),
      y: Math.round(wideWvBox.y - 34),
      width: Math.round(wideWvBox.width),
      height: 280,
    };
    await renderAnnotated(annotBrowser, rawToolbar, path.join(outputDir, 'toolbar.png'), {
      crop: tbCrop,
      logicalWidth: winLogical.width,
      outWidth: 1360,
      pills: [
        {
          num: 1, text: 'Compact 1-row Find bar',
          x: tbCrop.x + 24, y: findBarBox.y + findBarBox.height + 58,
          to: { x: findBarBox.x + 150, y: findBarBox.y + findBarBox.height + 3 },
        },
        {
          num: 2, text: 'Stale-PDF warning',
          x: statusBox.x - 75, y: statusBox.y + statusBox.height + 76, align: 'center',
          to: { x: statusBox.x + statusBox.width / 2, y: statusBox.y + statusBox.height + 3 },
        },
        {
          num: 3, text: 'Recompile (Cmd+Shift+B)',
          x: recompileBox.x - 30, y: recompileBox.y + recompileBox.height + 130, align: 'right',
          to: { x: recompileBox.x + recompileBox.width / 2, y: recompileBox.y + recompileBox.height + 3 },
        },
        {
          num: 4, text: 'Refresh in place (Cmd+R)',
          x: tbCrop.x + tbCrop.width - 18, y: refreshBox.y + refreshBox.height + 184, align: 'right',
          to: { x: refreshBox.x + refreshBox.width / 2, y: refreshBox.y + refreshBox.height + 3 },
        },
      ],
    });
    console.log('toolbar.png done');
  } finally {
    if (annotBrowser) await annotBrowser.close().catch(() => {});
    if (app) await app.close().catch(() => {});
    clipGuard.restore();
    if (!process.env.KEEP_DEMO_WORKSPACE) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } else {
      console.log('Kept workspace at:', tmpRoot);
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
