#!/usr/bin/env node
// Optional actual VS Code/Electron clipboard smoke test. Uses only a temporary
// workspace/profile; requires local VS Code and Playwright installations.
// This opt-in test temporarily replaces the system clipboard. On macOS, every
// available pasteboard flavor is saved/restored, guarded by changeCount so a
// newer user copy is never overwritten. Other platforms restore plaintext only.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { runTests } = require('@vscode/test-electron');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');

async function insideHost() {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const vscode = require('vscode');
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const control = path.join(root, '..', 'control.json');
  const results = path.join(root, '..', 'result.json');
  const originalClipboard = process.platform === 'darwin' ? undefined : await vscode.env.clipboard.readText();
  try {
    await vscode.commands.executeCommand('workbench.view.explorer');
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(path.join(root, 'fixture.pdf')), 'pdf.preview');
    fs.writeFileSync(results, JSON.stringify({ ready: true }));
    let serial = 0;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (fs.existsSync(control)) {
        const command = JSON.parse(fs.readFileSync(control, 'utf8'));
        if (command.serial > serial) {
          serial = command.serial;
          if (command.action === 'finish') return;
          if (command.action === 'assert-copy') {
            let copied = await vscode.env.clipboard.readText();
            for (let retry = 0; retry < 20 && copied !== '\\textbf{Clipboard fixture text.}\nfixture.tex:1'; retry++) {
              await new Promise(resolve => setTimeout(resolve, 100));
              copied = await vscode.env.clipboard.readText();
            }
            assert.equal(copied, '\\textbf{Clipboard fixture text.}\nfixture.tex:1');
            fs.writeFileSync(results, JSON.stringify({ ready: true, serial, copied }));
          }
          if (command.action === 'assert-file-copy') {
            const copied = await vscode.env.clipboard.readText();
            assert.notEqual(copied, '\\textbf{Clipboard fixture text.}\nfixture.tex:1');
            fs.writeFileSync(results, JSON.stringify({ ready: true, serial, fileClipboardChanged: true }));
          }
          if (command.action === 'set-sentinel') {
            await vscode.env.clipboard.writeText('Native clipboard sentinel');
            fs.writeFileSync(results, JSON.stringify({ ready: true, serial }));
          }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Native webview smoke test timed out.');
  } finally {
    if (originalClipboard !== undefined) {
      const current = await vscode.env.clipboard.readText();
      if (current === '\\textbf{Clipboard fixture text.}\nfixture.tex:1' || current === 'Native clipboard sentinel') {
        await vscode.env.clipboard.writeText(originalClipboard);
      }
    }
  }
}

function pdfFixture() {
  const stream = 'BT /F1 16 Tf 50 700 Td (Clipboard fixture text.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${pdf}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

(async () => {
  const executable = process.env.VSCODE_EXECUTABLE_PATH;
  if (!executable) throw new Error('Set VSCODE_EXECUTABLE_PATH to a local VS Code executable.');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-native-webview-'));
  let clipboardHelper;
  let ownedClipboardCount;
  const savedClipboard = path.join(root, 'pasteboard.json');
  const sourceCopy = '\\textbf{Clipboard fixture text.}\nfixture.tex:1';
  if (process.platform === 'darwin') {
    const swift = path.join(root, 'pasteboard.swift');
    clipboardHelper = path.join(root, 'pasteboard');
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
  try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: args[2])
} else if args[1] == "count" {
  print(board.changeCount)
} else if args[1] == "restore" {
  if board.changeCount == Int(args[3]), board.string(forType: .string) == args[4] {
    let saved = try JSONDecoder().decode([[Flavor]].self, from: Data(contentsOf: URL(fileURLWithPath: args[2])))
    let items = saved.map { flavors in
      let item = NSPasteboardItem()
      for flavor in flavors { item.setData(flavor.data, forType: NSPasteboard.PasteboardType(flavor.type)) }
      return item
    }
    board.clearContents()
    board.writeObjects(items)
  }
}
`);
    execFileSync('/usr/bin/swiftc', [swift, '-o', clipboardHelper], { stdio: 'pipe' });
    execFileSync(clipboardHelper, ['save', savedClipboard], { stdio: 'pipe' });
  }
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace);
  fs.mkdirSync(path.join(root, 'user-data', 'User'), { recursive: true });
  fs.writeFileSync(path.join(root, 'user-data', 'User', 'settings.json'), JSON.stringify({ 'workbench.startupEditor': 'none', 'window.restoreWindows': 'none', 'workbench.enableExperiments': false, 'extensions.autoCheckUpdates': false }));
  const source = path.join(workspace, 'fixture.tex');
  fs.writeFileSync(source, '\\textbf{Clipboard fixture text.}');
  fs.writeFileSync(path.join(workspace, 'fixture.pdf'), pdfFixture());
  fs.writeFileSync(path.join(workspace, 'fixture.synctex'), `Input:1:${source}\n{1\n[1,1:0,0:40000000,1000000,0\nh1,1:3289088,6578176:20000000\n]\n}1\n`);
  fs.writeFileSync(path.join(root, 'test.js'), `exports.run = ${insideHost.toString()};\n`);
  const portServer = net.createServer();
  await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
  const port = portServer.address().port;
  await new Promise(resolve => portServer.close(resolve));
  let browser;
  let host;
  try {
    host = runTests({
      vscodeExecutablePath: executable,
      extensionDevelopmentPath: path.resolve(__dirname, '..'),
      extensionTestsPath: path.join(root, 'test.js'),
      extensionTestsEnv: { ELECTRON_RUN_AS_NODE: undefined },
      launchArgs: [workspace, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-extensions',
        `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(root, 'user-data')}`, `--extensions-dir=${path.join(root, 'extensions')}`],
    });
    host.catch(() => {});
    let lastError;
    for (let retry = 0; retry < 50; retry++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 }); break; }
      catch (error) { lastError = error; await new Promise(resolve => setTimeout(resolve, 200)); }
    }
    if (!browser) throw lastError;
    let frame;
    let page;
    for (let retry = 0; retry < 250; retry++) {
      for (const context of browser.contexts()) {
        for (const candidate of context.pages()) {
          for (const child of candidate.frames()) {
            if (await child.locator('#latexSourceActions').count().catch(() => 0)) { frame = child; page = candidate; break; }
          }
        }
      }
      if (frame) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!frame) {
      console.log('Host readiness:', fs.existsSync(path.join(root,'result.json')) ? fs.readFileSync(path.join(root,'result.json'),'utf8') : 'not ready');
      for (const context of browser.contexts()) for (const candidate of context.pages()) {
        console.log('Frames:', candidate.frames().map(child=>child.url()));
        await candidate.screenshot({path:path.join(os.tmpdir(),'pdf-native-diagnostic.png')}).catch(()=>{});
      }
    }
    assert.ok(frame, 'Actual extension webview was not reachable over CDP.');
    await frame.locator('.textLayer span:not(.markedContent)').first().waitFor();
    await frame.evaluate(() => {
      const text = document.querySelector('.textLayer span:not(.markedContent)');
      const range = document.createRange(); range.selectNodeContents(text);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      text.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await frame.getByRole('button', { name: 'Copy source', exact: true }).click();
    await frame.locator('.latexSourceActionsStatus').filter({ hasText: 'Copied fixture.tex' }).waitFor();
    fs.writeFileSync(path.join(root, 'control.json'), JSON.stringify({ serial: 1, action: 'assert-copy' }));
    for (let retry = 0; retry < 50; retry++) {
      if (JSON.parse(fs.readFileSync(path.join(root, 'result.json'), 'utf8')).serial === 1) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'result.json'), 'utf8')).serial, 1);
    if (clipboardHelper) ownedClipboardCount = execFileSync(clipboardHelper, ['count'], { encoding: 'utf8' }).trim();
    console.log('PASS actual VS Code Copy source button writes verified LaTeX to native clipboard');

    const assertNative = async (serial, action) => {
      fs.writeFileSync(path.join(root, 'control.json'), JSON.stringify({ serial, action }));
      for (let retry = 0; retry < 50; retry++) {
        if (JSON.parse(fs.readFileSync(path.join(root, 'result.json'), 'utf8')).serial === serial) {
          if (clipboardHelper && action === 'assert-copy') ownedClipboardCount = execFileSync(clipboardHelper, ['count'], { encoding: 'utf8' }).trim();
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error(`Native assertion ${serial} did not complete.`);
    };
    const pdfEntry = page.getByRole('treeitem').filter({ hasText: 'fixture.pdf' }).first();
    await pdfEntry.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c');
    await assertNative(2, 'assert-file-copy');
    await frame.getByRole('button', { name: 'Copy source', exact: true }).click();
    await frame.locator('.latexSourceActionsStatus').filter({ hasText: 'Copied fixture.tex' }).waitFor();
    await assertNative(3, 'assert-copy');
    console.log('PASS Copy source replaces a native Explorer file copy after focus returns to PDF webview');
    await assertNative(4, 'set-sentinel');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c');
    await assertNative(5, 'assert-copy');
    console.log('PASS Cmd/Ctrl+C matches the actual Copy source button in VS Code');
    fs.writeFileSync(path.join(root, 'control.json'), JSON.stringify({ serial: 6, action: 'finish' }));
    await host;
  } finally {
    fs.writeFileSync(path.join(root, 'control.json'), JSON.stringify({ serial: 999, action: 'finish' }));
    if (host) await host.catch(() => {});
    if (browser) await browser.close().catch(() => {});
    if (clipboardHelper && ownedClipboardCount !== undefined) {
      execFileSync(clipboardHelper, ['restore', savedClipboard, ownedClipboardCount, sourceCopy], { stdio: 'pipe' });
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
