import * as vscode from 'vscode';
import { PdfPreview } from './pdfPreview';

export class PdfCustomProvider implements vscode.CustomReadonlyEditorProvider {
  public static readonly viewType = 'pdf.preview';

  private readonly _previews = new Set<PdfPreview>();
  private _activePreview: PdfPreview | undefined;

  constructor(private readonly extensionRoot: vscode.Uri) {}

  public openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose: (): void => {} };
  }

  public resolveCustomEditor(
    document: vscode.CustomDocument,
    webviewEditor: vscode.WebviewPanel,
  ): Promise<void> {
    const preview = new PdfPreview(
      this.extensionRoot,
      document.uri,
      webviewEditor,
    );
    this._previews.add(preview);
    this.setActivePreview(preview);

    webviewEditor.onDidDispose(() => {
      preview.dispose();
      this._previews.delete(preview);
      if (this._activePreview === preview) {
        this.setActivePreview(undefined);
      }
    });

    webviewEditor.onDidChangeViewState(() => {
      if (webviewEditor.active) {
        this.setActivePreview(preview);
      } else if (this._activePreview === preview && !webviewEditor.active) {
        this.setActivePreview(undefined);
      }
    });
    return Promise.resolve();
  }

  public get activePreview(): PdfPreview | undefined {
    return this._activePreview;
  }

  public refreshActivePreview(): void {
    if (this._activePreview) {
      this._activePreview.reload();
    }
  }

  public toggleDarkModeActivePreview(): void {
    if (this._activePreview) {
      this._activePreview.toggleDarkMode();
    }
  }

  public hasOpenPreview(resource: vscode.Uri): boolean {
    return Array.from(this._previews).some(
      (preview) => preview.resourceUri.toString() === resource.toString(),
    );
  }

  public revealPreview(resource: vscode.Uri): void {
    for (const preview of this._previews) {
      if (preview.resourceUri.toString() === resource.toString()) {
        preview.reveal();
        return;
      }
    }
  }

  private setActivePreview(value: PdfPreview | undefined): void {
    this._activePreview = value;
  }
}
