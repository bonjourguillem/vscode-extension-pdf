# PDF Viewer for LaTeX

A PDF viewer for VS Code that maps what you select in a compiled LaTeX document
back to its exact source, and copies that source with its `file:line` reference.

![Holding Shift outlines the LaTeX blocks on the page; Shift+click copies a formula's source with its file and line range](docs/images/block-copy.gif)

## Why

Asking a coding agent such as Claude Code or Codex about one formula, diagram or
paragraph of a LaTeX document works best when you paste its exact source and
location. Reading the PDF, you would otherwise have to find that passage in the
`.tex` files yourself. With this viewer you select it in the PDF, or Shift+click
it, and the clipboard holds the original LaTeX followed by a reference such as
`notes/planar-graphs.tex:20-25`, ready to paste into a prompt.

The extension is a fork of
[tomoki1207/vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer) that
extends the original viewer. It still opens any PDF; the LaTeX features need
SyncTeX data from the compiler.

## Features

### Source navigation and copying

- Selecting text in the PDF shows **Copy source** and **Go to source**. Copy source
  puts the original LaTeX of the selection on the clipboard, followed by its
  workspace-relative `path:line` or `path:start-end`. Go to source opens the file
  in a persistent tab with the same span selected.
- SyncTeX only gives approximate lines. The extension refines them to a character
  span by matching the selected text against nearby source, including math symbols,
  formatting commands and macros defined in the project. It copies the original
  source; it never reconstructs LaTeX.
- When only an approximate location is found, both actions say so. Copying is
  refused while the PDF is known to be out of date.
- **Alt+click** (**Option+click** on macOS) a diagram to open its whole
  `tikzpicture`, `picture`, `circuitikz`, `forest` or `pspicture` environment, even
  where it has no selectable text.

![Selecting a list item shows Copy source and Go to source; the clipboard holds its LaTeX and file:line](docs/images/copy-source.png)

### Block copy

- Hold **Shift** to outline the blocks on the visible pages: displayed formulas,
  diagrams, tables, listings, theorem-like environments and headed statements such
  as `\textbf{Theorem 1.6.}`, headings, paragraphs, list items and captions.
- **Shift+click** copies a block's complete source with its `path:start-end`
  reference, without selecting text. **Shift+drag** copies everything from one
  block to another; **Escape** cancels the drag.
- Blocks longer than 25 lines (configurable) keep their first and last lines around
  a `% ... N lines omitted ...` comment. A block whose file was saved after the PDF
  was built is not copied.
- Block outlines currently appear only for LuaLaTeX builds; see
  [Known limitations](#known-limitations).

![Holding Shift outlines each block; Shift+click on the theorem box copies its source with its line range](docs/images/block-copy.png)

### Build and refresh

- The **Refresh** button and <kbd>Cmd+R</kbd> reload the PDF and keep the page,
  zoom and scroll position. The PDF also reloads this way whenever it is rebuilt,
  including atomic replacement by `latexmk`, and the last rendered version stays
  visible while the compiler writes the new one.
- When a saved source, style or image recorded by SyncTeX or the `.fls` file is
  newer than the PDF, the toolbar shows **Recompile the document !** and a
  **Recompile** button that runs the VS Code task producing this PDF.
- <kbd>Cmd+Shift+B</kbd> builds the current document: the displayed PDF, or the PDF
  that a `.tex`, `.sty` or `.cls` file being edited belongs to.
- After a successful build of an open PDF the task terminal is hidden; failed builds
  stay visible.

![The toolbar's Recompile warning, Recompile button and Refresh button](docs/images/toolbar.png)

### Rendering

- Bundles PDF.js 4.10.38 with its scripting sandbox, so animations made with the
  LaTeX `animate` package play (tested with its `autoplay` and `loop` options).
- PDFs that turn every glyph by its own small angle, such as notes styled as
  handwriting, render quickly and select as whole words.
- Pages stay upright: PDF.js's rotation shortcuts and menu items are removed.

### Keyboard and mouse

| Action                                  | macOS                   | Windows and Linux       |
| --------------------------------------- | ----------------------- | ----------------------- |
| Copy the LaTeX source of the selection  | Cmd+C                   | Ctrl+C                  |
| Copy the selection's rendered PDF text  | Cmd+Shift+C             | Ctrl+Shift+C            |
| Open the source of a diagram            | Option+click            | Alt+click               |
| Outline the blocks on the visible pages | Hold Shift              | Hold Shift              |
| Copy one block, or a range of blocks    | Shift+click, Shift+drag | Shift+click, Shift+drag |
| Refresh the PDF                         | Cmd+R                   | Ctrl+R                  |
| Build the current LaTeX document        | Cmd+Shift+B             | Ctrl+Shift+B            |

## Requirements

- VS Code 1.134 or newer.
- For the LaTeX features: a TeX distribution, compilation with SyncTeX
  (`-synctex=1`), and the `.synctex.gz` file kept beside the PDF. Open the project
  folder in VS Code; source files outside the workspace are not read.
- For **Recompile** and <kbd>Cmd+Shift+B</kbd>: a VS Code task that runs `latexmk`,
  `pdflatex`, `xelatex`, `lualatex` or `tectonic` directly, or one mapped to its PDF
  with `pdf-preview.taskOutputs`.

[LaTeX project setup](docs/LATEX_SETUP.md) is a step-by-step checklist with a
working `tasks.json`.

## Install

The extension is not published on the Visual Studio Marketplace. Build a VSIX
package from source with Node.js 22 or newer:

```bash
git clone https://github.com/bonjourguillem/vscode-extension-pdf.git
cd vscode-extension-pdf
npm ci
npm run package
code --install-extension pdf-local-<version>.vsix
```

`npm run package` runs the formatting, lint and unit checks before packaging. If
tomoki1207's vscode-pdf is installed, disable it: both extensions register the same
`pdf.preview` editor.

## Settings

| Setting                          | Default    | Purpose                                                                                   |
| -------------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `pdf-preview.default.cursor`     | `select`   | Initial cursor tool: `select` or `hand`.                                                  |
| `pdf-preview.default.scale`      | `auto`     | Initial zoom: `auto`, `page-actual`, `page-fit`, `page-width` or a factor such as `1.25`. |
| `pdf-preview.default.sidebar`    | `false`    | Show the sidebar when a PDF opens.                                                        |
| `pdf-preview.default.scrollMode` | `vertical` | `vertical`, `horizontal` or `wrapped`.                                                    |
| `pdf-preview.default.spreadMode` | `none`     | `none`, `odd` or `even`.                                                                  |
| `pdf-preview.synctex.executable` | empty      | Fallback `synctex` executable when the built-in parser cannot resolve a selection.        |
| `pdf-preview.blockCopy.enabled`  | `true`     | Outline and copy blocks while Shift is held.                                              |
| `pdf-preview.blockCopy.maxLines` | `25`       | Longest block copied in full; `0` copies every line.                                      |
| `pdf-preview.taskOutputs`        | `{}`       | Map task labels to the PDF they produce, for shell or wrapper tasks.                      |

## Documentation

- [LaTeX project setup](docs/LATEX_SETUP.md): compiler options, a recommended task
  and troubleshooting.
- [Copying and opening LaTeX source](docs/synctex-source-actions.md): how selections
  and blocks are matched, the clipboard format and the supported block types.
- [Configuring LaTeX build tasks](docs/latex-build-tasks.md): Recompile,
  <kbd>Cmd+Shift+B</kbd>, terminal hiding and projects with several documents.
- [Compilation-time source tracking](docs/compiled-source-tracking.md): an optional
  LuaLaTeX build that records source spans for generated text and TikZ labels.
- [PDF.js and LaTeX `animate` support](docs/pdfjs-animate-support.md) and
  [Regression testing](docs/regression-testing.md), for maintainers.

## Known limitations

- Block outlines are placed from SyncTeX box positions. In the current version they
  appear for LuaLaTeX builds; pdfLaTeX and XeLaTeX builds show none. Copy source
  and Go to source on a text selection are not affected.
- TeX compilation is not reversible. Text generated by counters, references or
  packages may only map to an approximate location, which the viewer labels as
  such.
- The extension is developed on macOS. Its native clipboard and build-task
  integration have not been tested on Windows or Linux.

## Development

```bash
npm ci
npm run check            # Prettier, ESLint and the unit tests
npm test                 # the tests inside a VS Code instance
npm run test:webview     # the real viewer in Chromium (Playwright)
npm run screenshots      # regenerate docs/images (LuaLaTeX, ImageMagick 7, ffmpeg)
```

Press <kbd>F5</kbd> in VS Code to start an Extension Development Host. See
[CHANGELOG.md](CHANGELOG.md) for the history of the fork.

## Credits and license

- [tomoki1207/vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer), the
  original extension, released under the MIT License.
- [PDF.js](https://github.com/mozilla/pdf.js) by Mozilla, bundled in `lib/` under
  the Apache License 2.0.
- The [unicode-math](vendor/unicode-math/README.md) symbol table, under LPPL 1.3c
  or later.

Released under the MIT License; see [LICENSE](LICENSE).
