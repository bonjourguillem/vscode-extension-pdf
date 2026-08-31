# vscode-pdf (local fork)

Private, locally maintained fork of
[tomoki1207/vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer).
It displays PDF files directly in Visual Studio Code.

## Local changes

- Respect the configured default sidebar visibility when a PDF opens.
- Add a **Refresh PDF** toolbar button and command.
- Bind refresh to <kbd>Cmd+R</kbd> on macOS and <kbd>Ctrl+R</kbd> on Windows and Linux.
- Preserve the current page, zoom, rotation, display mode, and scroll position when refreshing.
- Reliably refresh PDFs replaced atomically by tools such as `latexmk`, including
  delete/create event sequences.
- Hide the task terminal after a successful LaTeX build of an open PDF, while keeping
  failed build output visible.
- Show **Copy source** and **Go to source** when selected PDF text can be mapped back
  to LaTeX with SyncTeX.

## LaTeX build tasks

For a reusable new-project checklist, start with
[LaTeX project setup](docs/LATEX_SETUP.md).

The success-only terminal behavior uses a deliberately structured VS Code task. Its
label, process command, arguments, and inferred output PDF must meet the documented
rules. See [Configuring LaTeX build tasks](docs/latex-build-tasks.md) for complete
guidelines and multi-document examples.

To use the PDF selection source actions, compile with SyncTeX enabled and keep the
generated SyncTeX data beside the PDF. The extension combines a built-in SyncTeX box
index, per-visual-line consensus, encoding-aware project path resolution, and bounded
macro-aware selected-text matching to recover the original source span. See
[Copying and opening LaTeX source from a PDF selection](docs/synctex-source-actions.md)
for setup, clipboard format, and troubleshooting.

## Build and install

Development requires Node.js 22 or newer. Install the dependencies, run all
quality checks and tests, and create a VSIX package:

```bash
npm ci
npm run check
npm test
npm run package
```

Install the generated package in VS Code:

```bash
code --install-extension pdf-local-<version>.vsix --force
```

The toolchain uses TypeScript, ESLint's flat configuration, Prettier, Mocha,
`@vscode/test-electron`, and `@vscode/vsce`. Rebuild and reinstall the VSIX
whenever the extension source changes. For development, open this repository in
VS Code and press <kbd>F5</kbd> to launch an Extension Development Host.

## Upstream

The original repository is configured as the `upstream` Git remote. This fork is for
private use and is not published to the Visual Studio Marketplace.

## License

See [LICENSE](LICENSE).
