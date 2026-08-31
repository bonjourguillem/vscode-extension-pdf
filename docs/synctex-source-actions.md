# Copying and opening LaTeX source from a PDF selection

When a PDF was generated from LaTeX with SyncTeX enabled, selecting text in the PDF
shows two actions:

- **Copy source** copies the original LaTeX source lines followed by a workspace-relative
  `path:line` reference.
- **Go to source** opens the corresponding source file and selects the mapped line or
  line range. If the PDF selection maps to more than one input file, the extension asks
  which file to open.

The mapping is local. The extension probes the SyncTeX content boxes on every selected
visual PDF line, uses neighboring probes to reject isolated source-line jumps, then
uses the selected text to refine the approximate range to an original LaTeX character
span. It reads only source files inside folders currently open in VS Code. See
[LaTeX project setup](LATEX_SETUP.md) for the complete new-project checklist.

## Requirements

1. Open the LaTeX project folder in VS Code. Source files outside the open workspace
   are deliberately ignored.
2. Install a TeX distribution. Its `synctex` command is used as a compatibility
   fallback when the built-in SyncTeX indexer cannot resolve a selection.
3. Compile with SyncTeX enabled.
4. Keep the generated `.synctex.gz` (or `.synctex`) file beside the output PDF, with
   the same base name. For `paper.pdf`, the extension looks for
   `paper.synctex.gz` or `paper.synctex`.
5. Recompile after editing. A PDF and SyncTeX file from different builds can point to
   stale or incorrect lines.

Source files may live above a nested PDF build directory. The extension searches from
the PDF directory through its workspace ancestors and handles common UTF-8, CJK, and
legacy filename encodings. Every result must canonicalize to a real file inside an
open workspace; ambiguous relocated paths are rejected.

## Recommended `latexmk` task

Add `-synctex=1` to the existing direct LaTeX process task:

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

This example produces `main.pdf` and `main.synctex.gz` in the workspace root.

For a direct engine invocation, use the equivalent option:

```text
pdflatex -synctex=1 main.tex
xelatex -synctex=1 main.tex
lualatex -synctex=1 main.tex
```

Tectonic uses `--synctex` instead.

## Executable configuration

The extension automatically uses MacTeX's standard executable on macOS when it is
present. On other systems it runs `synctex` from `PATH`. To override this, set an
absolute executable path:

```jsonc
"pdf-preview.synctex.executable": "/custom/texlive/bin/synctex"
```

## Clipboard format

For a one-line mapping, **Copy source** produces:

```text
\item a nonempty domain $|\M|$;
prerequisities/first_order_logic_prerequisites.tex:871
```

For several mapped lines, the location is written as `path:start-end`. Selections
that cross LaTeX input files produce one block per file.

## Troubleshooting

### The popup appears, but no source is found

- Check that `paper.synctex.gz` exists beside `paper.pdf`.
- Recompile with `-synctex=1` and refresh the PDF.
- Make sure the source file belongs to a folder open in the current VS Code workspace.
- If the PDF is in a nested build directory, open the common project directory that
  contains both the build output and source tree.
- If the executable is not found, configure `pdf-preview.synctex.executable`.

### The source line is approximate

The extension refines SyncTeX lines by comparing selected PDF text with normalized
nearby LaTeX. It handles common math commands, formatting, punctuation, and macros
declared in the same source file. For an exact match, it also includes the minimal
closing braces required by groups opened inside the matched source span. It does not
invent math delimiters or include following punctuation and row terminators merely to
make a fragment standalone. TeX is not fully reversible, however. Generated text,
imported package macros, bibliographies, references, floats, and selections spanning
input files can still produce a line-level result.

Selections of up to 128 visual lines probe every line. Larger selections are sampled
evenly while retaining their first and last lines.

### The PDF selection text differs from the source

This is expected. The extension compares normalized forms only to identify a source
span. It copies the untouched original LaTeX, preserving commands such as `\item`,
`\M`, and math delimiters.
