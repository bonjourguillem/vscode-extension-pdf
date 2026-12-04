# LaTeX project setup

Use this checklist when creating a LaTeX project that will be viewed with this
extension. The PDF viewer itself can open any PDF. The setup below enables the
LaTeX-specific features:

- automatic refresh after a build;
- hiding the build terminal after a successful build while keeping failures visible;
- **Copy source** and **Go to source** for selected PDF text;
- Shift+click copying of whole formulas, diagrams, tables, statements, headings,
  paragraphs, list items, and captions, and Shift+drag copying of several adjacent ones. See
  [Copying a whole block](synctex-source-actions.md#copying-a-whole-block).

## Prerequisites

Install all of the following:

1. Visual Studio Code with this extension.
2. A TeX distribution such as MacTeX, TeX Live, or MiKTeX.
3. `latexmk`, unless the project will invoke `pdflatex`, `xelatex`, `lualatex`, or
   `tectonic` directly.

Open the project directory as a VS Code workspace. The extension deliberately
refuses to read source files outside the open workspace, even if SyncTeX points to
them.

## Required build outputs

Compile every PDF with SyncTeX enabled. The PDF and SyncTeX data must have the same
base name and be in the same directory:

```text
main.pdf
main.synctex.gz
```

An uncompressed `main.synctex` also works. The files do not need to be committed to
version control, but they must exist locally and come from the same build. Recompile
after moving or editing source files so the mapping does not become stale.

Use the appropriate compiler option:

```text
latexmk -pdf -synctex=1 main.tex
pdflatex -synctex=1 main.tex
xelatex -synctex=1 main.tex
lualatex -synctex=1 main.tex
tectonic --synctex main.tex
```

The extension parses `.synctex(.gz)` itself for inverse search. If that parser cannot
understand a particular file, it falls back to the `synctex` command supplied by the
TeX distribution. On macOS it automatically checks
`/Library/TeX/texbin/synctex`; elsewhere it uses `synctex` from `PATH`. An explicit
fallback can be configured in `.vscode/settings.json`:

```jsonc
{
  "pdf-preview.synctex.executable": "/custom/texlive/bin/synctex",
}
```

## Recommended VS Code build task

Create `.vscode/tasks.json` in the LaTeX project:

```jsonc
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "LaTeX: Build main document",
      "type": "process",
      "command": "/Library/TeX/texbin/latexmk",
      "args": [
        "-pdf",
        "-synctex=1",
        "-interaction=nonstopmode",
        "-halt-on-error",
        "-file-line-error",
        "-auxdir=${workspaceFolder}/build/main",
        "-outdir=${workspaceFolder}",
        "${workspaceFolder}/latex/main.tex",
      ],
      "options": {
        "cwd": "${workspaceFolder}",
      },
      "group": {
        "kind": "build",
        "isDefault": true,
      },
      "problemMatcher": [],
    },
  ],
}
```

This layout expects:

```text
project/
├── .vscode/tasks.json
├── build/main/
├── latex/main.tex
├── main.pdf
└── main.synctex.gz
```

If `latexmk` is already in `PATH`, use `"command": "latexmk"` for a portable task.
On Windows, use the executable name or absolute path provided by MiKTeX or TeX Live.

Do not add `"presentation": { "close": true }`. VS Code would then close the
terminal after both successful and failed builds. This extension hides the terminal
only after a successful build of a PDF that is currently open in its viewer.

## Requirements for success-only terminal hiding

The build still works if these rules are not followed, but the extension will leave
the terminal visible. To enable success-only hiding:

1. Open the output PDF in this extension before starting the task.
2. Give the task a descriptive label, for example `LaTeX: Build main document`.
3. Use `"type": "process"`, not `"type": "shell"`.
4. Invoke `latexmk`, `pdflatex`, `xelatex`, `lualatex`, or `tectonic` directly.
5. Include exactly one unambiguous `.tex` input argument.
6. Express the output directory and optional job name in the task arguments.
7. Ensure the inferred output PDF is the PDF open in the viewer.
8. Ensure the process exits with status `0`.

The extension recognizes these output options in separate and equals-sign forms:

- `-outdir` and `--outdir`;
- `-output-directory` and `--output-directory`;
- `-jobname` and `--jobname`.

Wrapper scripts and shell tasks are intentionally not inspected because they may
select inputs dynamically or create several unrelated PDFs.

## Projects with multiple documents

Create one process task per document. Each task should have a distinct label, `.tex`
input, auxiliary directory, and output PDF. Only one task should normally be the
default build task.

For example:

```jsonc
{
  "label": "LaTeX: Build exercises",
  "type": "process",
  "command": "latexmk",
  "args": [
    "-pdf",
    "-synctex=1",
    "-halt-on-error",
    "-auxdir=${workspaceFolder}/build/exercises",
    "-outdir=${workspaceFolder}/pdf",
    "${workspaceFolder}/latex/exercises.tex",
  ],
  "options": {
    "cwd": "${workspaceFolder}",
  },
  "problemMatcher": [],
}
```

This produces `pdf/exercises.pdf` and `pdf/exercises.synctex.gz`.

## How PDF selection maps to LaTeX

The toolbar warns **Recompile the document !** when a mapped source, local style,
image or other recorded input has changed since the build, including unsaved source
edits. Keep the `.fls` recorder file for the fullest dependency coverage.

**Alt+click** (**Option+click** on macOS) a diagram or connector to open its enclosing
drawing environment, even when no text is selectable. Ordinary point locations
still use a labeled approximate SyncTeX location.

Selecting PDF text shows **Copy source** and **Go to source**. The mapping is entirely
local and has two stages:

1. The extension groups PDF text rectangles into visual lines and probes each line.
   It ignores box types such as kerns and rules that often carry misleading
   environment-closing source lines, then uses neighboring probes to reject isolated
   jumps to distant source lines. Selections over 128 visual lines are sampled evenly,
   retaining both endpoints. The native `synctex` command is a fallback when built-in
   parsing cannot produce a candidate.
2. SyncTeX normally supplies only an approximate source line. The extension searches
   a bounded neighborhood around that line and compares the selected Unicode text
   with normalized nearby LaTeX. It understands common math commands and punctuation,
   formatting commands, superscripts and subscripts, and locally declared
   `\newcommand`, `\renewcommand`, `\providecommand`, and `\def` macros. A successful
   match retains a character-to-source map, so the original LaTeX substring is copied
   and selected in the editor.

For example, rendered text such as:

```text
<Nstd = {(m, n) ∈ N² : m < n}
```

can match and copy the original source:

```latex
<^{\Nstd}=\{(m,n)\in\N^2:m<n\}
```

The extension never replaces the source with reconstructed LaTeX. If exact matching
fails, Go to source opens a clearly labeled approximate location, and Copy source
copies that same approximate span with a warning to check it. When SyncTeX points
only to an environment boundary, Copy source leaves the clipboard unchanged.

SyncTeX input filenames are resolved only to real files inside an open workspace.
Relative inputs are tried from the PDF directory, every ancestor up to the containing
workspace root, and each workspace root. This supports layouts such as
`project/build/pdf/main.pdf` with sources in `project/chapters/`. The resolver
preserves raw filename bytes and verifies UTF-8, common CJK and legacy encodings, plus
Unicode NFC/NFD forms, against the filesystem. A stale absolute path from a moved
project is accepted only when its trailing path has one canonical match.

## Source-selection limitations

- TeX compilation is not reversible. Several source expressions can render the same
  PDF text, so exact matching cannot be guaranteed for arbitrary TeX.
- Text created by counters, references, citations, bibliographies, TikZ, external
  tools, or package internals may map to generated files or may have no useful source
  text.
- Macros in the source and bounded, literal project-local preamble/package/input
  dependencies are expanded for matching. Arbitrary TeX execution, dynamic imports
  and system-package implementation details are not evaluated.
- Refinement is intentionally bounded around the SyncTeX anchor. It does not search
  the entire workspace, which prevents a common phrase elsewhere from winning.
- A selection spanning more than one SyncTeX input file uses line-level fallback for
  each file rather than guessing one cross-file substring.
- Selections longer than 20,000 characters and selections shorter than three
  normalized characters use line-level fallback.
- Every selected visual line is probed up to a limit of 128. Longer selections retain
  evenly spaced probes and both endpoints rather than sending an unbounded request.
- Filename encoding detection is best-effort because SyncTeX does not declare the
  encoding of `Input` records. A decoded path must exist canonically inside an open
  workspace; ambiguous relocated paths are rejected.
- Scanned or outlined PDFs without a usable PDF text layer cannot provide selection
  text for refinement.
- Repeated identical text near the same anchor remains ambiguous; the nearest match
  is chosen.

## Troubleshooting checklist

If the source actions are missing or inaccurate:

1. Confirm that text can actually be selected in the PDF.
2. Confirm that the project folder containing the source is open in VS Code.
3. Confirm that `main.pdf` and `main.synctex.gz` are beside each other.
4. Rebuild with `-synctex=1` or `--synctex` and refresh the PDF.
5. Check that the PDF and SyncTeX file timestamps belong to the same build.
6. If built-in parsing falls back and the command cannot be found, set
   `pdf-preview.synctex.executable` to an absolute path.
7. For sources outside the PDF's directory, open a workspace folder that contains
   both the build directory and the source project tree.
8. For macro-heavy math, keep project macro definitions in an editable `.tex` source
   file when practical.
9. If the build terminal is not hidden, verify every task condition listed above and
   make sure the exact output PDF was already open.

Generated files can still be ignored by Git. A typical project `.gitignore` includes:

```gitignore
/build/
/*.aux
/*.fls
/*.fdb_latexmk
/*.log
/*.pdf
/*.synctex
/*.synctex.gz
```

Ignoring these files affects only version control; do not delete the local PDF or
SyncTeX data while using source navigation.

## Agent workflow (`AGENTS.md` / `CLAUDE.md`)

When editing LaTeX with an LLM coding agent in VS Code (Claude Code, Antigravity,
Codex, etc.), add a short build rule to your repository's `AGENTS.md` or
`CLAUDE.md`:

````markdown
## Building the PDF

After editing any `.tex`, `.sty`, or `.tikz` file, recompile with SyncTeX
enabled so the open PDF in VS Code updates automatically:

```bash
latexmk -pdf -synctex=1 -interaction=nonstopmode -halt-on-error main.tex
```
````

```

With the PDF open beside your agent in VS Code:

1. Hold **Shift** and click any formula, diagram, theorem, or paragraph (or
   select text and press <kbd>Cmd+C</kbd>) to copy its exact LaTeX and
   `path:lines`.
2. Paste it into your agent and ask it to fix a formula, adjust a diagram, or
   explain a step.
3. Once the agent edits the source and runs `latexmk`, the open PDF reloads
   automatically on the same page, zoom level, and scroll position, and the
   Shift block outlines update for the new build.
```
