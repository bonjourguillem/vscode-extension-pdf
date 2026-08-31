import * as vscode from 'vscode';
import { registerLatexBuildTerminalHandling } from './latexBuild';
import { PdfCustomProvider } from './pdfProvider';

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
  );
}

export function deactivate(): void {}
