# vscode-pdf (local fork)

Private, locally maintained fork of
[tomoki1207/vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer).
It displays PDF files directly in Visual Studio Code.

## Local changes

- Respect the configured default sidebar visibility when a PDF opens.
- Add a **Refresh PDF** toolbar button and command.
- Bind refresh to <kbd>Cmd+R</kbd> on macOS and <kbd>Ctrl+R</kbd> on Windows and Linux.
- Preserve the current page, zoom, rotation, display mode, and scroll position when refreshing.

## Build and install

Install the dependencies and create a VSIX package:

```bash
npm ci
npm run package
```

Install the generated package in VS Code:

```bash
code --install-extension pdf-local-<version>.vsix --force
```

Rebuild and reinstall the VSIX whenever the extension source changes. For development,
open this repository in VS Code and press <kbd>F5</kbd> to launch an Extension
Development Host.

## Upstream

The original repository is configured as the `upstream` Git remote. This fork is for
private use and is not published to the Visual Studio Marketplace.

## License

See [LICENSE](LICENSE).
