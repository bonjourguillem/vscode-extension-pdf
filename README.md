# PDF Viewer for LaTeX

A VS Code PDF viewer built for writing and studying LaTeX with LLM coding agents
(Claude Code, Antigravity, Codex): point at any formula, diagram, theorem, or
paragraph to copy its exact LaTeX source with its `file:line` reference, and
watch the open PDF refresh in place on the same page whenever your agent
recompiles.

![End-to-end workflow in VS Code: hold Shift and click a TikZ diagram on page 3 to copy its exact LaTeX and file:lines, paste it into Claude Code to fix the arrow label and add tick marks, and watch the PDF auto-reload in place on the exact same page](docs/images/demo.gif)

<sub>Full-resolution video: [docs/images/demo.mp4](docs/images/demo.mp4) (recorded directly in VS Code on macOS with real `latexmk` compilation)</sub>

## Why LaTeX + LLMs in VS Code

Most people reach for Markdown when writing notes or documentation with LLMs
because Markdown previews live out of the box. Yet **LaTeX is far more
expressive** for math, proofs, theorem boxes, TikZ diagrams, cross-references,
and typography—and it produces clean, printable PDFs effortlessly.

With an LLM coding agent sitting right beside your editor in VS Code, writing
and iterating on LaTeX becomes fast—provided the feedback loop between the
**rendered PDF** and the **agent** has zero friction:

1. **Point at what you mean instead of searching `.tex` files.** When you spot a
   wrong sign in an equation, a diagram that needs tweaking, or a step in a
   proof you want explained, hold **Shift** and click it (or select text and
   press <kbd>Cmd+C</kbd>). Your clipboard immediately holds the exact original
   LaTeX plus its workspace-relative `path:lines`, ready to paste into Claude
   Code, Antigravity, or Codex with _"Fix this formula"_ or _"What does this
   mean?"_.
2. **Let the agent recompile and watch the PDF update in place.** Add a short
   instruction in `AGENTS.md` (or `CLAUDE.md`) telling the agent to compile the
   LaTeX document after edits. The open PDF in VS Code detects the finished
   build and reloads automatically on the exact same page, zoom level, and
   scroll position—never flashing blank while `latexmk` runs.

This extension is a fork of
[tomoki1207/vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer).
It still opens any PDF; the LaTeX features activate automatically whenever
SyncTeX data (`.synctex.gz` or `.synctex`) sits beside the PDF.

## The PDF ↔ Agent loop

![Annotated VS Code split view showing the four-step loop between the PDF viewer and a coding agent](docs/images/workflow-overview.png)

### Recommended `AGENTS.md` / `CLAUDE.md` rule

Put a build rule like this in your LaTeX repository's `AGENTS.md` (or
`CLAUDE.md`) so your coding agent always compiles after editing:

````markdown
## Building the PDF

After editing any `.tex`, `.sty`, or `.tikz` file, recompile with SyncTeX
enabled so the open PDF in VS Code refreshes automatically:

```bash
latexmk -pdf -synctex=1 -interaction=nonstopmode -halt-on-error main.tex
```
````

Whenever the agent finishes compiling:

- The viewer keeps the previous PDF visible while the compiler writes or
  atomically replaces the file, and reloads only once the output has a valid
  `%PDF-` header and `%%EOF` trailer.
- Your current **page, zoom level, and scroll offset are preserved**, even if
  page counts or page sizes changed.
- The stale-PDF warning clears and the Shift block outlines refresh from the new
  `.synctex.gz`.

## Features

### 1. Whole-block copying (`Shift+click` and `Shift+drag`)

- Hold **Shift** over the PDF to outline every copyable LaTeX block on the
  visible pages: displayed formulas, diagrams (including `\resizebox`,
  `\scalebox`, and `\adjustbox` wrappers), tables, listings, theorem-like
  environments (`theorem`, `definition`, `lemma`, `exercise`, `parag`,
  `subparag`, etc.), headed statements such as `\textbf{Theorem 1.6.}`,
  custom block macros (defined via `\newcommand` / `\NewDocumentCommand` or
  external classes such as `\cventry`), headings, paragraphs, list items, and
  captions.
- **Shift+click** copies a block's complete original LaTeX with its
  `path:start-end` reference—no text selection required.
- **Blocks nest:** Shift+click highlights the **innermost** block under the
  pointer—point directly at a displayed formula or TikZ diagram inside a theorem
  or section to copy just that inner block, or point at the surrounding text to
  copy the entire enclosing statement.
- **Shift+drag** from one block to another copies the entire source span across
  them with one `path:start-end` reference; press **Escape** to cancel.
- Works with **pdfLaTeX, XeLaTeX, and LuaLaTeX** builds.
- Blocks longer than 25 lines (`pdf-preview.blockCopy.maxLines`) keep their
  first and last lines around a `% ... N lines omitted ...` comment while
  keeping the full line range. Copying is refused if the source file was saved
  after the PDF was built.

![Holding Shift reveals nested blocks: Shift+clicking the inner TikZ diagram copies only that diagram and its line range](docs/images/block-copy.png)

![On the exact same page, pointing outside the inner formulas and diagram highlights the entire enclosing statement block and copies the whole section](docs/images/block-copy-nested.png)

### 2. Exact selection copying and navigation (`Copy source` / `Go to source`)

- Select any passage or formula in the PDF to show **Copy source** and **Go to
  source** (or press <kbd>Cmd+C</kbd> / <kbd>Ctrl+C</kbd> directly).
- **Copy source** copies the untouched original LaTeX followed by `path:line` or
  `path:start-end`; it never fabricates or reconstructs LaTeX. Press
  <kbd>Cmd+Shift+C</kbd> / <kbd>Ctrl+Shift+C</kbd> if you want the plain
  rendered PDF text instead.
- **Go to source** opens the `.tex` file in a persistent editor tab with that
  exact character span highlighted.
- SyncTeX alone only gives approximate lines. The extension refines them locally
  to an exact character span—handling math symbols (`unicode-math` + Computer
  Modern), formatting commands, project macros, and even 1–2 character math
  selections next to matrices or displays. When only an approximate match is
  possible, both actions label it clearly.
- **Option+click** (**Alt+click** on Windows/Linux) any diagram to open its
  complete `tikzpicture`, `picture`, `circuitikz`, `forest`, or `pspicture`
  environment, even when it has no selectable text.

![Selecting an inline equation shows Copy source and Go to source; the clipboard receives the exact LaTeX source and file:line](docs/images/copy-source.png)

### 3. Compact toolbar, freshness detection, and in-place builds

- **Automatic and manual in-place refresh:** External builds (from an agent or
  terminal) and <kbd>Cmd+R</kbd> / **Refresh** reload the PDF while keeping
  page, zoom, and scroll position.
- **Out-of-date detection:** Using SyncTeX inputs and the `.fls` recorder file,
  the toolbar warns **Recompile the document !** whenever a saved `.tex`,
  `.sty`, or image dependency is newer than the PDF, and blocks stale source
  copying so you don't hand an agent drifted line numbers.
- **One-key rebuild:** Click **Recompile** or press <kbd>Cmd+Shift+B</kbd> from
  either the PDF viewer or any `.tex`/`.sty`/`.cls`/`.tikz` file belonging to
  it. Successful builds automatically hide the task terminal and keep the PDF
  focused; failed builds leave the terminal open so you can inspect errors.
- **Compact chrome & Find bar:** A slim 20 px toolbar maximizes reading space,
  the compact Find bar (<kbd>Cmd+F</kbd>) nudges matched text out from behind
  the popup, trackpad pinch-to-zoom scales smoothly before re-rendering crisply,
  and accidental page rotation (<kbd>R</kbd> / <kbd>Shift+R</kbd>) is disabled.

![Annotated compact toolbar showing the slim layout, Recompile warning, Recompile button, and in-place Refresh button](docs/images/toolbar.png)

### 4. Dark mode and rendering extras

- **Hue-preserving PDF dark mode:** Click the moon/sun button in the toolbar or
  run **PDF Preview: Toggle Dark Mode** (`pdf.preview.toggleDarkMode`) to switch
  between original paper colors and dark mode without reloading the PDF. Light
  backgrounds turn into a dark charcoal canvas (`#181818`) and dark text turns
  crisp off-white (`#efefef`), while a 180° hue rotation preserves the natural
  hues of blue headings, amber accents, TikZ diagrams, pastel node fills,
  sidebar thumbnails, and `animate` frames. Text selection, Find highlights, and
  Shift block outlines stay uninverted and adapt their contrast for dark pages.
  Configure `pdf-preview.default.darkMode` as `off` (default), `on`, or `auto`
  (follow VS Code's active color theme).
- Bundles **PDF.js 4.10.38** with its scripting sandbox enabled, so interactive
  animations built with the LaTeX `animate` package play (`autoplay` and
  `loop`).
- PDFs that individually rotate and scale every glyph (such as handwritten-style
  lecture notes) use snapped glyph transforms and merged word runs so zooming
  stays fast and text selects as whole words.

![Toggling dark mode from the toolbar switches the viewer and PDF page to a dark charcoal canvas with crisp light text while preserving blue and amber hues in headings and TikZ diagrams](docs/images/dark-mode.gif)

## Keyboard and mouse

| Action                                  | macOS                   | Windows and Linux       |
| --------------------------------------- | ----------------------- | ----------------------- |
| Outline LaTeX blocks on visible pages   | Hold Shift              | Hold Shift              |
| Copy a block or a range of blocks       | Shift+click, Shift+drag | Shift+click, Shift+drag |
| Copy LaTeX source of text selection     | Cmd+C                   | Ctrl+C                  |
| Copy plain rendered PDF text            | Cmd+Shift+C             | Ctrl+Shift+C            |
| Open source of a diagram                | Option+click            | Alt+click               |
| Refresh PDF in place (same page & zoom) | Cmd+R                   | Ctrl+R                  |
| Build the current LaTeX document        | Cmd+Shift+B             | Ctrl+Shift+B            |
| Search inside PDF (compact Find bar)    | Cmd+F                   | Ctrl+F                  |

### Recommended VS Code shortcuts

If you keep your LLM agent (Claude Code, Antigravity, Codex) in VS Code's
secondary sidebar, two short `keybindings.json` entries make the reading ↔
prompting loop one keystroke:

- **`Cmd+N`** — toggle the right-side agent sidebar so the PDF fills the screen
  while reading and opens the chat instantly when you copy a block.
- **`Cmd+M`** — trigger **Build Current LaTeX Document** and toggle the agent
  sidebar together, so one chord recompiles and returns you to the full-width
  PDF.

```json
[
  {
    "key": "cmd+n",
    "command": "workbench.action.toggleAuxiliaryBar"
  },
  {
    "key": "cmd+m",
    "command": "runCommands",
    "args": {
      "commands": [
        "pdf.preview.buildDocument",
        "workbench.action.toggleAuxiliaryBar"
      ]
    }
  }
]
```

## Requirements

- VS Code 1.134 or newer.
- For LaTeX features: a TeX distribution (`pdfLaTeX`, `XeLaTeX`, `LuaLaTeX`, or
  `Tectonic`), compilation with SyncTeX (`-synctex=1` or `--synctex`), and the
  `.synctex.gz` (or `.synctex`) file kept beside the PDF. Open the project
  folder in VS Code; source files outside the workspace are deliberately not
  read.
- For **Recompile** and <kbd>Cmd+Shift+B</kbd>: a VS Code build task invoking
  `latexmk`, `pdflatex`, `xelatex`, `lualatex`, or `tectonic` directly, or a
  custom task mapped via `pdf-preview.taskOutputs`.

See [LaTeX project setup](docs/LATEX_SETUP.md) for a step-by-step checklist,
working `.vscode/tasks.json` examples, and `AGENTS.md` setup.

## Install

The extension is not published on the Visual Studio Marketplace. Build and
install a VSIX package from source with Node.js 22 or newer:

```bash
git clone https://github.com/bonjourguillem/vscode-extension-pdf.git
cd vscode-extension-pdf
npm ci
npm run package
code --install-extension pdf-local-<version>.vsix
```

`npm run package` runs Prettier, ESLint, and all unit tests before packaging. If
`tomoki1207.vscode-pdf` is installed, disable it so both extensions do not
compete for the `pdf.preview` editor.

## Settings

| Setting                          | Default    | Purpose                                                                                   |
| -------------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `pdf-preview.default.cursor`     | `select`   | Initial cursor tool: `select` or `hand`.                                                  |
| `pdf-preview.default.scale`      | `auto`     | Initial zoom: `auto`, `page-actual`, `page-fit`, `page-width` or a factor such as `1.25`. |
| `pdf-preview.default.sidebar`    | `false`    | Show the sidebar when a PDF opens.                                                        |
| `pdf-preview.default.scrollMode` | `vertical` | `vertical`, `horizontal` or `wrapped`.                                                    |
| `pdf-preview.default.spreadMode` | `none`     | `none`, `odd` or `even`.                                                                  |
| `pdf-preview.default.darkMode`   | `off`      | Initial dark mode for PDF pages: `off`, `on`, or `auto` (follow VS Code's color theme).   |
| `pdf-preview.synctex.executable` | empty      | Fallback `synctex` executable when the built-in parser cannot resolve a selection.        |
| `pdf-preview.blockCopy.enabled`  | `true`     | Outline and copy blocks while Shift is held.                                              |
| `pdf-preview.blockCopy.maxLines` | `25`       | Longest block copied in full; `0` copies every line.                                      |
| `pdf-preview.taskOutputs`        | `{}`       | Map task labels to the PDF they produce, for shell or wrapper tasks.                      |

## Documentation

- [LaTeX project setup](docs/LATEX_SETUP.md): compiler options, `AGENTS.md`
  workflow, a working `tasks.json`, and troubleshooting.
- [Copying and opening LaTeX source](docs/synctex-source-actions.md): how
  selections and blocks are matched, the clipboard format, and supported block
  types.
- [Configuring LaTeX build tasks](docs/latex-build-tasks.md): Recompile,
  <kbd>Cmd+Shift+B</kbd>, terminal hiding, and multi-document workspaces.
- [Compilation-time source tracking](docs/compiled-source-tracking.md): optional
  LuaLaTeX build mode that records source spans for generated text and TikZ
  labels.
- [PDF.js and LaTeX `animate` support](docs/pdfjs-animate-support.md) and
  [Regression testing](docs/regression-testing.md), for maintainers.

## How this was built

This tool was **mostly coded with LLM coding agents** (Claude Code, Codex, and
Antigravity) rather than written manually by hand.

Instead of hand-coding the SyncTeX parser and viewer glue, my focus has been on
designing the workflow, catching real failure modes on dense math and CS
coursework PDFs, and maintaining automated verification so agent changes stay
reliable: **303 unit tests**, **26 headless Chromium browser tests** driving the
real webview and production SyncTeX backend, real LaTeX compilation fixtures
(`pdfLaTeX`, `XeLaTeX`, `LuaLaTeX`), and whole-PDF corpus regression checks.

## Known limitations

- TeX compilation is not reversible. Text generated by counters, references, or
  package internals may only map to an approximate location, which the viewer
  explicitly labels as approximate.
- Single-word standalone headings or paragraphs in XeLaTeX without inter-word
  spaces may not emit SyncTeX position records for block outlines; text
  selection (**Copy source** / **Go to source**) still works normally.
- The extension is developed and exercised daily on macOS. Its native clipboard
  and build-task integration have not been tested on Windows or Linux.

## Development

```bash
npm ci
npm run check            # Prettier, ESLint, and all unit tests
npm test                 # Extension host tests inside VS Code
npm run test:webview     # Real viewer + production SyncTeX backend in Chromium (Playwright)
node scripts/record-demo.cjs  # Record README demo GIF/MP4 + annotated screenshots in VS Code
```

Press <kbd>F5</kbd> in VS Code to start an Extension Development Host. See
[CHANGELOG.md](CHANGELOG.md) for the full release history.

## Credits and license

- [tomoki1207/vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer),
  the original extension, released under the MIT License.
- [PDF.js](https://github.com/mozilla/pdf.js) by Mozilla, bundled in `lib/`
  under the Apache License 2.0.
- The [unicode-math](vendor/unicode-math/README.md) symbol table, under LPPL
  1.3c or later.

Released under the MIT License; see [LICENSE](LICENSE).
