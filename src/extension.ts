import * as path from 'path';
import * as vscode from 'vscode';
import {
  buildLatexSource,
  recompilePdf,
  registerLatexBuildTerminalHandling,
} from './latexBuild';
import { PdfFreshnessTracker } from './pdfFreshness';
import { PdfCustomProvider } from './pdfProvider';

const latexSourceExtensions = new Set([
  '.tex',
  '.ltx',
  '.sty',
  '.cls',
  '.tikz',
]);

/** Whether a PDF was built from this file, according to its `.fls` recorder
 * or SyncTeX inputs.
 */
async function pdfDependsOn(
  pdf: vscode.Uri,
  sourcePath: string,
): Promise<boolean> {
  const tracker = new PdfFreshnessTracker(
    pdf.fsPath,
    (vscode.workspace.workspaceFolders || []).map(
      (folder) => folder.uri.fsPath,
    ),
  );
  await tracker.check();
  return tracker.isRelevantPath(sourcePath);
}

/** Build the current document: the PDF shown in the preview, or the PDF the
 * active LaTeX source belongs to. Elsewhere, run VS Code's default build task.
 */
async function buildCurrentDocument(
  provider: PdfCustomProvider,
): Promise<void> {
  const pdf = provider.activePreview?.resourceUri;
  if (pdf) {
    await recompilePdf(pdf);
    return;
  }
  const document = vscode.window.activeTextEditor?.document;
  const isLatex =
    document?.uri.scheme === 'file' &&
    (document.languageId === 'latex' ||
      latexSourceExtensions.has(
        path.extname(document.uri.fsPath).toLowerCase(),
      ));
  if (!document || !isLatex) {
    await vscode.commands.executeCommand('workbench.action.tasks.build');
    return;
  }
  if (await buildLatexSource(document.uri, pdfDependsOn)) return;
  const choice = await vscode.window.showWarningMessage(
    `No LaTeX build task compiles ${path.basename(document.uri.fsPath)} or a PDF built from it.`,
    'Run Build Task',
  );
  if (choice) {
    await vscode.commands.executeCommand('workbench.action.tasks.build');
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const extensionRoot = vscode.Uri.file(context.extensionPath);
  const provider = new PdfCustomProvider(extensionRoot);
  registerLatexBuildTerminalHandling(context, provider);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      PdfCustomProvider.viewType,
      provider,
      {
        webviewOptions: {
          enableFindWidget: false, // default
          retainContextWhenHidden: true,
        },
      },
    ),
    vscode.commands.registerCommand('pdf.preview.refresh', () => {
      provider.refreshActivePreview();
    }),
    vscode.commands.registerCommand('pdf.preview.toggleDarkMode', () => {
      provider.toggleDarkModeActivePreview();
    }),
    vscode.commands.registerCommand('pdf.preview.buildDocument', async () => {
      try {
        await buildCurrentDocument(provider);
      } catch (error) {
        void vscode.window.showErrorMessage(
          error instanceof Error
            ? error.message
            : 'Unable to start the LaTeX build task.',
        );
      }
    }),
  );
}

export function deactivate(): void {}
