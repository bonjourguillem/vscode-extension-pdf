import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Disposable } from './disposable';
import { recompilePdf } from './latexBuild';
import { PdfFileChangeCoordinator } from './pdfFileChangeCoordinator';
import { PdfFreshnessTracker } from './pdfFreshness';
import { isPdfFileReady } from './pdfFileReady';
import { locatePdfSourceBlocks, PdfSourceBlock } from './pdfSourceBlocks';
import { loadProjectMacroPreamble } from './projectMacroPreamble';
import {
  DEFAULT_BLOCK_MACROS,
  findSourceBlocks,
  SourceBlock,
  sourceBlockExcerpt,
} from './sourceStructure';
import {
  formatSourceReferences,
  PdfSourceProbe,
  resolveSourceReferences,
  SourceReference,
} from './synctex';

const MAX_SOURCE_PROBES = 128;

export type DarkModeSetting = 'off' | 'on' | 'auto';
export type HostTheme = 'light' | 'dark' | 'system';

export function normalizeDarkModeSetting(value: unknown): DarkModeSetting {
  if (value === 'on' || value === 'auto') {
    return value;
  }
  return 'off';
}

export function detectHostTheme(): HostTheme {
  const windowApi = vscode.window as Partial<typeof vscode.window> | undefined;
  const themeKind = vscode.ColorThemeKind as
    Partial<typeof vscode.ColorThemeKind> | undefined;
  const kind = windowApi?.activeColorTheme?.kind;
  if (kind === undefined || !themeKind) {
    return 'system';
  }
  return kind === themeKind.Dark || kind === themeKind.HighContrast
    ? 'dark'
    : 'light';
}

function escapeAttribute(value: string | vscode.Uri): string {
  return value.toString().replace(/"/g, '&quot;');
}

type PreviewState = 'Disposed' | 'Visible' | 'Active';

export class PdfPreview extends Disposable {
  private _previewState: PreviewState = 'Visible';
  private readonly _sourceSelections = new Map<string, SourceReference[]>();
  private _sourceGeneration = 0;
  private _recompilePending = false;
  private readonly _freshness: PdfFreshnessTracker;
  private _freshnessTimer: NodeJS.Timeout | undefined;
  private _freshnessRequest = 0;
  private _freshnessInitialized = false;
  private _pdfTemporarilyUnavailable = false;
  private _sourceBlocks: PdfSourceBlock[] = [];
  private _sourceBlocksTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly extensionRoot: vscode.Uri,
    private readonly resource: vscode.Uri,
    private readonly webviewEditor: vscode.WebviewPanel,
  ) {
    super();
    this._freshness = new PdfFreshnessTracker(
      resource.fsPath,
      (vscode.workspace.workspaceFolders || []).map(
        (folder) => folder.uri.fsPath,
      ),
    );
    const resourceRoot = resource.with({
      path: resource.path.replace(/\/[^/]+?\.\w+$/, '/'),
    });

    webviewEditor.webview.options = {
      enableScripts: true,
      localResourceRoots: [resourceRoot, extensionRoot],
    };

    this._register(
      webviewEditor.webview.onDidReceiveMessage((message: unknown) => {
        if (!message || typeof message !== 'object') {
          return;
        }
        const received = message as {
          type?: unknown;
          requestId?: unknown;
          action?: unknown;
          probes?: unknown;
          selectionText?: unknown;
          selectionContext?: import('./latexSourceMatcher').LatexSelectionContext;
          sourceKind?: unknown;
          compiledSelection?: import('./compiledSourceMap').CompiledSourceSelection;
          blockId?: unknown;
          toBlockId?: unknown;
        };
        switch (received.type) {
          case 'reopen-as-text': {
            void vscode.commands.executeCommand(
              'vscode.openWith',
              resource,
              'default',
              webviewEditor.viewColumn,
            );
            break;
          }
          case 'latex-source-action': {
            void this.handleLatexSourceAction(received);
            break;
          }
          case 'recompile': {
            void this.recompile();
            break;
          }
          case 'webview-ready': {
            this.postDarkModeConfig();
            void this.updateFreshness();
            this.scheduleSourceBlocks();
            break;
          }
          case 'copy-source-block': {
            void this.copySourceBlock(received);
            break;
          }
        }
      }),
    );

    this._register(
      webviewEditor.onDidChangeViewState(() => {
        this.update();
      }),
    );

    this._register(
      webviewEditor.onDidDispose(() => {
        this._previewState = 'Disposed';
        this.invalidateSourceSelections();
        this._freshnessRequest += 1;
        if (this._freshnessTimer) {
          clearTimeout(this._freshnessTimer);
        }
        if (this._sourceBlocksTimer) {
          clearTimeout(this._sourceBlocksTimer);
        }
      }),
    );

    const pdfDir = vscode.Uri.file(path.dirname(resource.fsPath));
    const synctexPrefix = `${path.basename(resource.fsPath, path.extname(resource.fsPath))}.synctex`;
    // Watch the containing directory with a wildcard so PDF paths containing
    // glob metacharacters (such as `[2026]` or `(draft)`) and Windows paths
    // still trigger reloads and SyncTeX block refreshes reliably.
    const watcher = this._register(
      vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(pdfDir, '*'),
      ),
    );
    const fileChanges = this._register(
      new PdfFileChangeCoordinator({
        exists: (): Promise<boolean> => isPdfFileReady(this.resource.fsPath),
        reload: (): void => {
          this._pdfTemporarilyUnavailable = false;
          this.reload();
        },
        missing: (): void => {
          this._pdfTemporarilyUnavailable = true;
          this.invalidateSourceSelections();
          void this.updateFreshness();
        },
      }),
    );
    const reconcile = (event: vscode.Uri): void => {
      if (event.toString() === this.resource.toString()) {
        fileChanges.notify();
      } else if (path.basename(event.fsPath).startsWith(synctexPrefix)) {
        // Compilers can finish the SyncTeX file after the PDF.
        this.scheduleSourceBlocks();
      }
    };
    this._register(watcher.onDidChange(reconcile));
    this._register(watcher.onDidCreate(reconcile));
    this._register(watcher.onDidDelete(reconcile));

    // VS Code shares its underlying file watching infrastructure. Ignore
    // unrelated events once the first dependency scan has completed.
    for (const folder of vscode.workspace.workspaceFolders || []) {
      const dependencies = this._register(
        vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(folder, '**/*'),
        ),
      );
      const changed = (uri: vscode.Uri): void => {
        if (
          !this._freshnessInitialized ||
          this._freshness.isRelevantPath(uri.fsPath)
        ) {
          this.invalidateSourceSelections();
          this.scheduleFreshness();
        }
      };
      this._register(dependencies.onDidChange(changed));
      this._register(dependencies.onDidCreate(changed));
      this._register(dependencies.onDidDelete(changed));
    }
    const documentChanged = (document: vscode.TextDocument): void => {
      if (
        !this._freshnessInitialized ||
        this._freshness.isRelevantPath(document.uri.fsPath)
      ) {
        this.invalidateSourceSelections();
        this.scheduleFreshness();
      }
    };
    this._register(
      vscode.workspace.onDidChangeTextDocument((event) =>
        documentChanged(event.document),
      ),
    );
    this._register(vscode.workspace.onDidSaveTextDocument(documentChanged));
    this._register(vscode.workspace.onDidCloseTextDocument(documentChanged));
    this._register(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('pdf-preview.default.darkMode')) {
          this.postDarkModeConfig();
        }
      }),
    );
    this._register(
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.postDarkModeConfig();
      }),
    );

    this.webviewEditor.webview.html = this.getWebviewContents();
    this.update();
  }

  public get resourceUri(): vscode.Uri {
    return this.resource;
  }

  public reload(): void {
    if (this._previewState !== 'Disposed') {
      this.invalidateSourceSelections();
      this.webviewEditor.webview.postMessage({ type: 'reload' });
      this.scheduleFreshness();
      this.scheduleSourceBlocks();
    }
  }

  public toggleDarkMode(): void {
    if (this._previewState !== 'Disposed') {
      this.webviewEditor.webview.postMessage({ type: 'toggle-dark-mode' });
    }
  }

  private postDarkModeConfig(): void {
    if (this._previewState === 'Disposed') {
      return;
    }
    const config = vscode.workspace.getConfiguration('pdf-preview');
    this.webviewEditor.webview.postMessage({
      type: 'dark-mode-config',
      defaultMode: normalizeDarkModeSetting(config.get('default.darkMode')),
      vscodeTheme: detectHostTheme(),
    });
  }

  public reveal(): void {
    if (this._previewState !== 'Disposed') {
      this.webviewEditor.reveal(this.webviewEditor.viewColumn, false);
    }
  }

  private async recompile(): Promise<void> {
    if (this._recompilePending || this._previewState === 'Disposed') return;
    this._recompilePending = true;
    this.webviewEditor.webview.postMessage({
      type: 'recompile-state',
      pending: true,
    });
    try {
      await recompilePdf(this.resource);
    } catch (error) {
      void vscode.window.showErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to start the LaTeX build task.',
      );
    } finally {
      this._recompilePending = false;
      if ((this._previewState as PreviewState) !== 'Disposed') {
        this.webviewEditor.webview.postMessage({
          type: 'recompile-state',
          pending: false,
        });
        this.scheduleFreshness();
      }
    }
  }

  private invalidateSourceSelections(): void {
    this._sourceGeneration += 1;
    this._sourceSelections.clear();
  }

  private scheduleFreshness(): void {
    if (this._freshnessTimer) {
      clearTimeout(this._freshnessTimer);
    }
    this._freshnessTimer = setTimeout(() => {
      this._freshnessTimer = undefined;
      void this.updateFreshness();
    }, 250);
  }

  private async updateFreshness(): Promise<boolean> {
    const request = ++this._freshnessRequest;
    const generation = this._sourceGeneration;
    const dirty = vscode.workspace.textDocuments
      .filter((document) => document.isDirty)
      .map((document) => document.uri.fsPath);
    const freshness = await this._freshness.check(dirty);
    const savedStale = (freshness.savedChangedPaths?.length ?? 0) > 0;
    const missing =
      this._pdfTemporarilyUnavailable ||
      freshness.reason?.startsWith('PDF unavailable') === true;
    if (
      this._previewState !== 'Disposed' &&
      request === this._freshnessRequest &&
      generation === this._sourceGeneration
    ) {
      this._freshnessInitialized = true;
      this.webviewEditor.webview.postMessage({
        type: 'pdf-freshness',
        stale: savedStale,
        canRecompile: savedStale,
        message: savedStale
          ? 'Recompile the document !'
          : missing
            ? 'PDF unavailable — recompile the document'
            : '',
        detail: freshness.reason || '',
        state: freshness.state,
      });
    }
    return freshness.state === 'stale' || missing;
  }

  private async handleLatexSourceAction(message: {
    requestId?: unknown;
    action?: unknown;
    probes?: unknown;
    selectionText?: unknown;
    selectionContext?: import('./latexSourceMatcher').LatexSelectionContext;
    sourceKind?: unknown;
    compiledSelection?: import('./compiledSourceMap').CompiledSourceSelection;
  }): Promise<void> {
    const requestId =
      typeof message.requestId === 'string' ? message.requestId : '';
    const action = message.action;
    const sourceKind = message.sourceKind === 'position' ? 'position' : 'text';
    const probes = Array.isArray(message.probes)
      ? message.probes.filter(this.isPdfSourceProbe).slice(0, MAX_SOURCE_PROBES)
      : [];
    const selectionText =
      typeof message.selectionText === 'string' &&
      (action === 'copy-text' || message.selectionText.length <= 20_000)
        ? message.selectionText
        : undefined;
    if (
      !requestId ||
      (action !== 'copy' &&
        action !== 'copy-text' &&
        action !== 'go-to-source') ||
      probes.length === 0
    ) {
      return;
    }

    try {
      if (action === 'copy-text') {
        if (!selectionText) {
          throw new Error('No PDF text selected.');
        }
        await vscode.env.clipboard.writeText(selectionText);
        this.postSourceActionResult(requestId, true, 'Copied PDF text');
        return;
      }
      const generation = this._sourceGeneration;
      const stale = this._freshness ? await this.updateFreshness() : false;
      if (stale && action === 'copy') {
        throw new Error(
          'Recompile the document ! This PDF is out of date or unavailable. The clipboard was not changed.',
        );
      }
      let references = this._sourceSelections.get(requestId);
      if (references?.some((reference) => reference.matchKind === 'tracked'))
        references = undefined;
      if (!references) {
        const roots = (vscode.workspace.workspaceFolders || []).map(
          (folder) => folder.uri.fsPath,
        );
        const executable = vscode.workspace
          .getConfiguration('pdf-preview')
          .get<string>('synctex.executable', '');
        references = await resolveSourceReferences(
          this.resource.fsPath,
          probes,
          roots,
          executable,
          selectionText,
          sourceKind,
          message.compiledSelection,
          message.selectionContext,
        );
        if (generation !== this._sourceGeneration) {
          throw new Error(
            'The PDF or its source changed while finding this selection. Select the text again.',
          );
        }
        this._sourceSelections.clear();
        this._sourceSelections.set(requestId, references);
      }

      if (generation !== this._sourceGeneration) {
        throw new Error(
          'The PDF or its source changed while finding this selection. Select the text again.',
        );
      }
      if (action === 'copy') {
        if (
          !selectionText ||
          references.length === 0 ||
          references.some((reference) => reference.matchKind === 'diagram')
        ) {
          throw new Error(
            'No copyable LaTeX source was found. The clipboard was not changed.',
          );
        }
        if (
          references.some((reference) => reference.matchKind === 'boundary')
        ) {
          throw new Error(
            'Could not match the selected PDF text to LaTeX source. SyncTeX points only to an environment boundary. The clipboard was not changed. Use Go to source to open the surrounding formula, or Cmd+Shift+C (macOS) or Ctrl+Shift+C to copy PDF text.',
          );
        }
        const approximate = references.some(
          (reference) =>
            reference.matchKind !== 'exact' &&
            reference.matchKind !== 'tracked',
        );
        await vscode.env.clipboard.writeText(
          formatSourceReferences(references),
        );
        this.postSourceActionResult(
          requestId,
          true,
          approximate
            ? `Copied approximate source: ${this.describeReferences(references)}. Check before using.`
            : `Copied ${references.some((ref) => ref.matchKind === 'tracked') ? 'compiled source span: ' : ''}${this.describeReferences(references)}`,
        );
      } else {
        const reference = await this.pickSourceReference(references);
        if (generation !== this._sourceGeneration) {
          throw new Error(
            'The PDF or its source changed while finding this selection. Select the text again.',
          );
        }
        if (reference) {
          await this.openSourceReference(reference, generation);
          if (generation !== this._sourceGeneration) {
            throw new Error(
              'The PDF or its source changed while opening this selection. Select the text again.',
            );
          }
          const approximate =
            stale ||
            (reference.matchKind !== 'exact' &&
              reference.matchKind !== 'tracked' &&
              reference.matchKind !== 'diagram');
          const description = this.describeReferences([reference]);
          const result = approximate
            ? `Opened approximate source location: ${description}. ${
                stale
                  ? 'Recompile the document for a current mapping.'
                  : sourceKind === 'position'
                    ? 'Located from the clicked PDF point.'
                    : reference.matchKind === 'boundary'
                      ? 'Selected text could not be verified; SyncTeX points only to the surrounding environment.'
                      : 'Selected text could not be verified.'
              }`
            : reference.matchKind === 'diagram'
              ? `Opened diagram source: ${description}`
              : `Opened ${description}`;
          this.postSourceActionResult(requestId, true, result);
          if (approximate) {
            vscode.window.setStatusBarMessage(result, 10_000);
          }
        } else {
          this.postSourceActionResult(
            requestId,
            false,
            'No source file selected.',
          );
        }
      }
    } catch (error) {
      const messageText =
        error instanceof Error ? error.message : 'Unable to find LaTeX source.';
      this.postSourceActionResult(requestId, false, messageText);
    }
  }

  private readonly isPdfSourceProbe = (
    value: unknown,
  ): value is PdfSourceProbe => {
    if (!value || typeof value !== 'object') {
      return false;
    }
    const probe = value as Partial<PdfSourceProbe>;
    return (
      typeof probe.page === 'number' &&
      Number.isFinite(probe.page) &&
      probe.page >= 1 &&
      typeof probe.x === 'number' &&
      Number.isFinite(probe.x) &&
      typeof probe.y === 'number' &&
      Number.isFinite(probe.y)
    );
  };

  private postSourceActionResult(
    requestId: string,
    ok: boolean,
    message: string,
  ): void {
    this.webviewEditor.webview.postMessage({
      type: 'latex-source-action-result',
      requestId,
      ok,
      message,
    });
  }

  private scheduleSourceBlocks(): void {
    if (this._sourceBlocksTimer) {
      clearTimeout(this._sourceBlocksTimer);
    }
    this._sourceBlocksTimer = setTimeout(() => {
      this._sourceBlocksTimer = undefined;
      this.sendSourceBlocks();
    }, 250);
  }

  /** Locate the copyable LaTeX blocks on the PDF's pages for the webview's
   * hover buttons. Blocks are located once per PDF and SyncTeX build.
   */
  private sendSourceBlocks(): void {
    if (this._previewState === 'Disposed') return;
    const enabled = vscode.workspace
      .getConfiguration('pdf-preview')
      .get<boolean>('blockCopy.enabled', true);
    let blocks: PdfSourceBlock[] = [];
    if (enabled) {
      try {
        blocks = locatePdfSourceBlocks(
          this.resource.fsPath,
          (vscode.workspace.workspaceFolders || []).map(
            (folder) => folder.uri.fsPath,
          ),
        );
      } catch {
        // Missing or unreadable SyncTeX data only disables the buttons.
      }
    }
    this._sourceBlocks = blocks;
    // Files and source offsets let the webview find the blocks between the
    // two ends of a Shift+drag.
    const files = [...new Set(blocks.map((block) => block.filePath))];
    this.webviewEditor.webview.postMessage({
      type: 'source-blocks',
      blocks: blocks.map((block, id) => ({
        id,
        label: `${block.displayPath}:${
          block.startLine === block.endLine
            ? block.startLine
            : `${block.startLine}-${block.endLine}`
        }`,
        file: files.indexOf(block.filePath),
        start: block.startOffset,
        end: block.endOffset,
        rects: block.rects,
      })),
    });
  }

  /** Copy one block, or with `toBlockId` the source from the earlier of two
   * blocks to the end of the later one, as chosen by a Shift+drag.
   */
  private async copySourceBlock(message: {
    requestId?: unknown;
    blockId?: unknown;
    toBlockId?: unknown;
  }): Promise<void> {
    const requestId =
      typeof message.requestId === 'string' ? message.requestId : '';
    if (!requestId) return;
    const post = (ok: boolean, text: string): void => {
      this.webviewEditor.webview.postMessage({
        type: 'source-block-result',
        requestId,
        ok,
        message: text,
      });
    };
    try {
      const blockFor = (id: unknown): PdfSourceBlock | undefined =>
        typeof id === 'number' ? this._sourceBlocks[id] : undefined;
      const first = blockFor(message.blockId);
      const last =
        message.toBlockId === undefined ? first : blockFor(message.toBlockId);
      if (!first || !last) {
        throw new Error(
          'This block is no longer available. Refresh the PDF and try again.',
        );
      }
      if (first.filePath !== last.filePath) {
        throw new Error(
          'These blocks are in different files. Copy each one separately. The clipboard was not changed.',
        );
      }
      const [sourceStats, pdfStats] = await Promise.all([
        fs.promises.stat(first.filePath),
        fs.promises.stat(this.resource.fsPath),
      ]);
      const source = await fs.promises.readFile(first.filePath, 'utf8');
      const allowedRoots = (vscode.workspace.workspaceFolders || []).map(
        (folder) => folder.uri.fsPath,
      );
      const macroPreamble = loadProjectMacroPreamble(
        first.filePath,
        this.resource.fsPath,
        allowedRoots,
      );
      // The PDF shows the source as it was compiled. A newer saved source
      // may have moved or changed the blocks.
      const current = findSourceBlocks(source, DEFAULT_BLOCK_MACROS, {
        macroPreamble,
      });
      const present = (block: PdfSourceBlock): boolean =>
        current.some(
          (candidate) =>
            candidate.startOffset === block.startOffset &&
            candidate.endOffset === block.endOffset &&
            candidate.name === block.name,
        );
      if (
        sourceStats.mtimeMs > pdfStats.mtimeMs ||
        !present(first) ||
        !present(last)
      ) {
        throw new Error(
          `Recompile the document ! ${first.displayPath} changed after this PDF was built. The clipboard was not changed.`,
        );
      }
      const [earlier, later] =
        first.startOffset <= last.startOffset ? [first, last] : [last, first];
      const block: SourceBlock = {
        ...earlier,
        endLine: Math.max(earlier.endLine, later.endLine),
        endOffset: Math.max(earlier.endOffset, later.endOffset),
      };
      const maxLines = vscode.workspace
        .getConfiguration('pdf-preview')
        .get<number>('blockCopy.maxLines', 25);
      const excerpt = sourceBlockExcerpt(source, block, maxLines);
      await vscode.env.clipboard.writeText(
        formatSourceReferences([
          {
            matchKind: 'exact',
            filePath: first.filePath,
            displayPath: first.displayPath,
            startLine: excerpt.startLine,
            startColumn: excerpt.startColumn,
            endLine: excerpt.endLine,
            endColumn: excerpt.endColumn,
            excerpt: excerpt.text,
          },
        ]),
      );
      post(
        true,
        excerpt.omittedLines > 0
          ? `Copied (${excerpt.omittedLines} lines omitted)`
          : 'Copied',
      );
    } catch (error) {
      post(
        false,
        error instanceof Error ? error.message : 'Unable to copy this block.',
      );
    }
  }

  private describeReferences(references: SourceReference[]): string {
    if (references.length !== 1) {
      return `${references.length} source references`;
    }
    const reference = references[0];
    const lines =
      reference.startLine === reference.endLine
        ? `line ${reference.startLine}`
        : `lines ${reference.startLine}-${reference.endLine}`;
    return `${reference.displayPath}, ${lines}`;
  }

  private async pickSourceReference(
    references: SourceReference[],
  ): Promise<SourceReference | undefined> {
    if (references.length === 1) {
      return references[0];
    }
    const items = references.map((reference) => ({
      label: reference.displayPath,
      description:
        reference.startLine === reference.endLine
          ? `line ${reference.startLine}`
          : `lines ${reference.startLine}-${reference.endLine}`,
      reference,
    }));
    return (
      await vscode.window.showQuickPick(items, {
        placeHolder: 'Choose the LaTeX source to open',
      })
    )?.reference;
  }

  private async openSourceReference(
    reference: SourceReference,
    generation = this._sourceGeneration,
  ): Promise<void> {
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.file(reference.filePath),
    );
    if (generation !== this._sourceGeneration) {
      throw new Error(
        'The source changed while opening this selection. Select the text again.',
      );
    }
    const startLine = Math.max(
      0,
      Math.min(document.lineCount - 1, reference.startLine - 1),
    );
    const endLine = Math.max(
      startLine,
      Math.min(document.lineCount - 1, reference.endLine - 1),
    );
    const selection = new vscode.Range(
      startLine,
      Math.max(
        0,
        Math.min(reference.startColumn, document.lineAt(startLine).text.length),
      ),
      endLine,
      Math.max(
        0,
        Math.min(reference.endColumn, document.lineAt(endLine).text.length),
      ),
    );
    await vscode.window.showTextDocument(document, {
      preview: false,
      selection,
      viewColumn: this.webviewEditor.viewColumn,
    });
  }

  private update(): void {
    if (this._previewState === 'Disposed') {
      return;
    }

    if (this.webviewEditor.active) {
      this.scheduleFreshness();
      this._previewState = 'Active';
      return;
    }
    this._previewState = 'Visible';
  }

  private getWebviewContents(): string {
    const webview = this.webviewEditor.webview;
    const docPath = webview.asWebviewUri(this.resource);
    const cspSource = webview.cspSource;
    const resolveAsUri = (...p: string[]): vscode.Uri => {
      const uri = vscode.Uri.file(path.join(this.extensionRoot.path, ...p));
      return webview.asWebviewUri(uri);
    };

    const config = vscode.workspace.getConfiguration('pdf-preview');
    const settings = {
      cMapUrl: resolveAsUri('lib', 'web', 'cmaps/').toString(),
      standardFontDataUrl: resolveAsUri(
        'lib',
        'web',
        'standard_fonts/',
      ).toString(),
      workerSrc: resolveAsUri('lib', 'build', 'pdf.worker.mjs').toString(),
      sandboxBundleSrc: resolveAsUri(
        'lib',
        'build',
        'pdf.sandbox.mjs',
      ).toString(),
      path: docPath.toString(),
      vscodeTheme: detectHostTheme(),
      defaults: {
        cursor: config.get('default.cursor') as string,
        scale: config.get('default.scale') as string,
        sidebar: config.get('default.sidebar') as boolean,
        scrollMode: config.get('default.scrollMode') as string,
        spreadMode: config.get('default.spreadMode') as string,
        darkMode: normalizeDarkModeSetting(config.get('default.darkMode')),
      },
    };

    const head = `<!DOCTYPE html>
<html dir="ltr" mozdisallowselectionprint>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<meta name="google" content="notranslate">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src ${cspSource}; worker-src blob: ${cspSource}; script-src 'unsafe-inline' 'wasm-unsafe-eval' ${cspSource}; style-src 'unsafe-inline' ${cspSource}; img-src blob: data: ${cspSource}; font-src data: ${cspSource};">
<meta id="pdf-preview-config" data-config="${escapeAttribute(
      JSON.stringify(settings),
    )}">
<script>
(() => {
  const config = JSON.parse(document.getElementById('pdf-preview-config').dataset.config)
  const mode = config.defaults && config.defaults.darkMode
  const host = config.vscodeTheme
  const dark = mode === 'on' || (mode === 'auto' && (
    host === 'dark' || (host !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  ))
  document.documentElement.classList.toggle('pdf-dark-mode', dark)
  document.documentElement.classList.toggle('is-dark', dark)
  const meta = document.querySelector('meta[name="color-scheme"]')
  if (meta) {
    meta.content = dark ? 'dark' : 'light dark'
  }
})()
</script>
<script>
document.addEventListener('webviewerloaded', () => {
  const config = JSON.parse(document.getElementById('pdf-preview-config').dataset.config)
  const cursorTools = { select: 0, hand: 1 }
  const scrollModes = { vertical: 0, horizontal: 1, wrapped: 2 }
  const spreadModes = { none: 0, odd: 1, even: 2 }
  const configuredScale = Number(config.defaults.scale)
  const defaultZoomValue = Number.isFinite(configuredScale) && configuredScale > 0
    ? String(configuredScale * 100)
    : config.defaults.scale
  PDFViewerApplicationOptions.set('disablePreferences', true)
  PDFViewerApplicationOptions.set('defaultUrl', config.path)
  PDFViewerApplicationOptions.set('defaultZoomValue', defaultZoomValue)
  PDFViewerApplicationOptions.set('cursorToolOnLoad', cursorTools[config.defaults.cursor] ?? 0)
  PDFViewerApplicationOptions.set('sidebarViewOnLoad', config.defaults.sidebar ? 1 : 0)
  PDFViewerApplicationOptions.set('scrollModeOnLoad', scrollModes[config.defaults.scrollMode] ?? 0)
  PDFViewerApplicationOptions.set('spreadModeOnLoad', spreadModes[config.defaults.spreadMode] ?? 0)
  PDFViewerApplicationOptions.set('cMapUrl', config.cMapUrl)
  PDFViewerApplicationOptions.set('standardFontDataUrl', config.standardFontDataUrl)
  PDFViewerApplicationOptions.set('workerSrc', config.workerSrc)
  PDFViewerApplicationOptions.set('sandboxBundleSrc', config.sandboxBundleSrc)
})
</script>
<title>PDF.js viewer</title>
<link rel="resource" type="application/l10n" href="${resolveAsUri(
      'lib',
      'web',
      'locale',
      'locale.json',
    ).toString()}">
<link rel="stylesheet" href="${resolveAsUri('lib', 'web', 'viewer.css').toString()}">
<link rel="stylesheet" href="${resolveAsUri('lib', 'pdf.css').toString()}">
<script type="module" src="${resolveAsUri('lib', 'build', 'pdf.mjs').toString()}"></script>
<script type="module" src="${resolveAsUri('lib', 'build', 'pdf.worker.mjs').toString()}"></script>
<script type="module" src="${resolveAsUri('lib', 'web', 'viewer.mjs').toString()}"></script>
<script defer src="${resolveAsUri('lib', 'selectionProbes.js').toString()}"></script>
<script defer src="${resolveAsUri('lib', 'transformedGlyphs.js').toString()}"></script>
<script defer src="${resolveAsUri('lib', 'main.js').toString()}"></script>
</head>`;

    const viewerTemplate = fs.readFileSync(
      path.join(this.extensionRoot.fsPath, 'lib', 'web', 'viewer.html'),
      'utf8',
    );
    const bodyStart = viewerTemplate.indexOf('<body');
    const bodyEnd = viewerTemplate.indexOf('</body>', bodyStart);
    const toolbarMarker =
      '<div id="toolbarViewerRight" class="toolbarHorizontalGroup">';
    if (
      bodyStart < 0 ||
      bodyEnd < 0 ||
      !viewerTemplate.includes(toolbarMarker)
    ) {
      throw new Error('The bundled PDF.js viewer template is incompatible.');
    }
    const toolbarButtons = `
      <button id="recompile" class="toolbarButton" hidden aria-label="Recompile document" title="Recompile saved sources" tabindex="0">
        <span>Recompile</span>
      </button>
      <button id="darkModeToggle" class="toolbarButton" type="button" aria-pressed="false" aria-label="Switch to dark mode" title="Switch to dark mode" tabindex="0">
        <span>Dark Mode</span>
      </button>
      <button id="refresh" class="toolbarButton" title="Refresh PDF (Cmd+R)" tabindex="0">
        <span>Refresh PDF</span>
      </button>`;
    const body = viewerTemplate
      .slice(bodyStart, bodyEnd + '</body>'.length)
      .replace(toolbarMarker, toolbarMarker + toolbarButtons);

    const tail = ['</html>'].join('\n');

    return head + body + tail;
  }
}
