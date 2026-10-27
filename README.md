# vscode-pdf (local fork)

Private, locally maintained fork of
[tomoki1207/vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer).
It displays PDF files directly in Visual Studio Code.

## Local changes

- Respect the configured default sidebar visibility when a PDF opens.
- Add a **Refresh PDF** toolbar button and command.
- Show a small **Recompile** icon beside Refresh only when saved build inputs are newer than the PDF. It runs the matching task without saving editor changes.
- Bind refresh to <kbd>Cmd+R</kbd> on macOS and <kbd>Ctrl+R</kbd> on Windows and Linux.
- Keep pages upright: PDF.js's <kbd>R</kbd> and <kbd>Shift+R</kbd> rotation shortcuts
  and the Tools menu's rotation items are removed.
- Build the current document with <kbd>Cmd+Shift+B</kbd> (<kbd>Ctrl+Shift+B</kbd>):
  the displayed PDF, or the PDF a `.tex` or style file belongs to, including files
  included by a larger document. See
  [Building the current document](docs/latex-build-tasks.md#building-the-current-document).
- Preserve the current page, zoom, display mode, and scroll position when refreshing.
- Restore that view after recompilation or webview recreation, including changed
  PDF fingerprints and page sizes. Keep the rendered PDF open during temporary
  deletion or incomplete compiler output.
- Reliably refresh PDFs replaced atomically by tools such as `latexmk`, including
  delete/create event sequences.
- Hide the task terminal after a successful LaTeX build of an open PDF, while keeping
  failed build output visible.
- Show **Copy source** and **Go to source** when selected PDF text can be mapped back
  to LaTeX with SyncTeX.
- Copy the LaTeX source for the current PDF selection with
  <kbd>Cmd+C</kbd> on macOS or <kbd>Ctrl+C</kbd> on Windows and Linux.
  Add <kbd>Shift</kbd> to copy the rendered PDF text instead. Uncertain source
  matches leave the clipboard untouched and show an error. Both source actions
  share the same verified span; navigation explicitly labels approximate fallbacks
  in the popup and VS Code status bar.
- Recognize formatting in custom headings, ordinary numbered list labels, math
  primes, and PDF.js set-difference glyphs when matching PDF selections to source.
- Use project-local macro definitions and observed composite math glyphs, including
  long implication arrows extracted as multiple characters.
- **Alt+click** (**Option+click** on macOS) a diagram to open its drawing environment
  in the LaTeX source, including connectors without selectable text.
- Hold <kbd>Shift</kbd> to outline the formulas, diagrams, tables, listings,
  statement boxes, headed statements such as `\textbf{Theorem 1.6.}` with their
  text, headings, paragraphs, list items, and captions on the visible pages; <kbd>Shift</kbd>+click
  copies one with its `path:lines` reference, without selecting text, and
  <kbd>Shift</kbd>+drag copies the source from one block to another. Copies longer
  than 25 lines keep their first and last lines. See
  [Copying a whole block](docs/synctex-source-actions.md#copying-a-whole-block).
- Show **Recompile the document !** in the toolbar when saved build
  inputs are newer than the PDF. Outdated source selections cannot be copied.
- Render interactive LaTeX `animate` content, including autoplay, looping, and
  player controls, through the bundled PDF.js 4.10 scripting sandbox.
- Render PDFs that turn every glyph by its own small amount, such as notes styled
  as handwriting, quickly: turned glyphs are drawn with snapped transforms, and
  pages of single turned glyphs get one selectable text span per word run.

## LaTeX build tasks

For a reusable new-project checklist, start with
[LaTeX project setup](docs/LATEX_SETUP.md).

The success-only terminal behavior uses a deliberately structured VS Code task. Its
process command, arguments, and inferred output PDF must meet the documented
rules; its label can be chosen freely. See [Configuring LaTeX build tasks](docs/latex-build-tasks.md) for complete
guidelines and multi-document examples.

To use the PDF selection source actions, compile with SyncTeX enabled and keep the
generated SyncTeX data beside the PDF. The extension combines a built-in SyncTeX box
index, per-visual-line consensus, encoding-aware project path resolution, and bounded
macro-aware selected-text matching to recover the original source span. See
[Copying and opening LaTeX source from a PDF selection](docs/synctex-source-actions.md)
for setup, clipboard format, and troubleshooting.

Repeatable unit, browser, and full-PDF dataset checks are described in
[Regression testing](docs/regression-testing.md). The corpus audit records unresolved
selections and fails configured regression assertions; it does not treat scanning
every page as proof that every selection is an exact source match.
The [PDF.js and LaTeX `animate` maintainer note](docs/pdfjs-animate-support.md)
documents the scripting architecture, VS Code worker constraint, compatibility
migrations, and required upgrade tests.
Remaining matching and integration work is recorded in [TODO.md](TODO.md).

Single-symbol selections use nearby PDF text to distinguish repeated occurrences.
Selecting ψ inside a ket, bra, or inner product copies its `\psi` argument and opens
that argument's exact source position when the context uniquely verifies it.

The symbol catalog covers 2,398 standalone math symbols and 44 accents. See
[the catalog provenance](vendor/unicode-math/README.md) for its source and license.

## Compilation-time source tracking

An optional LuaLaTeX build records source identities for rendering macros and TikZ
labels, including generated proof-step numbers. See the
[supported subset and build instructions](docs/compiled-source-tracking.md) and
[benchmark and validation results](docs/source-tracking-validation.md).

## Build and install

Development requires Node.js 22 or newer. Install the dependencies, run all
quality checks and tests, and create a VSIX package. `npm run check` includes the
Node-based regression suite; `npm test` additionally runs it in a VS Code host:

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
