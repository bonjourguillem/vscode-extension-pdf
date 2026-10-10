# Configuring LaTeX build tasks

For a single start-to-finish checklist covering both builds and PDF-to-source
selection, see [LaTeX project setup](LATEX_SETUP.md).

The extension can hide VS Code's terminal panel after a successful LaTeX build. It
also reveals the existing PDF tab, preserving its view. This happens only when the
build produces a PDF already open in this viewer.
Failed builds remain visible so their output can be inspected.

The PDF preview also refreshes for builds launched outside VS Code. File-system
events are debounced briefly, and change, create, and delete events are reconciled
against the final output path. This supports builders such as `latexmk` that may
write a PDF in an auxiliary directory and then atomically replace the output PDF.
The rendered preview stays open while the PDF is missing or incomplete. A header
and completed PDF trailer are checked before reloading; the toolbar reports when
the output is unavailable. Page, zoom and scroll are restored after the new PDF
loads, even if its fingerprint or page sizes changed.

## Building the current document

<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>
on Windows and Linux) runs **PDF Preview: Build Current LaTeX Document**. It builds:

- in the PDF viewer, the task whose output is the displayed PDF, like the toolbar's
  Recompile icon;
- in a `.tex`, `.ltx`, `.sty`, `.cls`, or `.tikz` editor, the task whose `.tex`
  argument is that file. For an included file such as a lecture or a style, it runs
  the task whose PDF was built from the file, according to the PDF's `.fls`
  recorder or SyncTeX inputs. When several PDFs were, it prefers the default build
  task, and otherwise asks.

Elsewhere, including the terminal, the shortcut keeps VS Code's **Run Build Task**.
The build uses saved files: save edits first. A user keybinding for the same keys
overrides the extension's, so remove any older `cmd+shift+b` entry from
`keybindings.json`.

## Trigger conditions

All of the following must be true:

1. At least one PDF is open in this extension before the task starts.
2. The task label can be any descriptive name. `LaTeX: Build` remains a useful convention.
3. The task has an explicit `pdf-preview.taskOutputs` mapping (see below), or uses `"type": "process"` and directly runs one of these commands:
   `latexmk`, `pdflatex`, `xelatex`, `lualatex`, or `tectonic`.
4. Without an explicit mapping, one task argument ends in `.tex`.
5. The mapping identifies the final PDF, or the extension can infer the output PDF from the `.tex` argument, output-directory
   option, and optional job name.
6. The inferred output PDF is one of the PDFs open in the viewer when the task starts
   and when it finishes.
7. The process exits successfully with exit code `0`.

If any condition is not met, the extension leaves the terminal unchanged.

## Recommended `latexmk` task

Put a task like this in the project's `.vscode/tasks.json`:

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

This task is inferred to produce `${workspaceFolder}/main.pdf`. If that file is open
in this viewer, a successful build hides the terminal panel. A failed build leaves it
visible.

Do not add `"presentation": { "close": true }`. VS Code applies that option to both
successful and failed builds, which would hide the error output that this feature is
designed to preserve.

## Projects with several LaTeX documents

Create one task per document, give each a descriptive label, and make its input
and output paths unambiguous:

```jsonc
{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "LaTeX: Build lecture notes",
      "type": "process",
      "command": "/Library/TeX/texbin/latexmk",
      "args": [
        "-pdf",
        "-synctex=1",
        "-interaction=nonstopmode",
        "-halt-on-error",
        "-outdir=${workspaceFolder}/pdf",
        "${workspaceFolder}/latex/lecture-notes.tex",
      ],
      "options": {
        "cwd": "${workspaceFolder}",
      },
      "problemMatcher": [],
    },
    {
      "label": "LaTeX: Build exercises",
      "type": "process",
      "command": "/Library/TeX/texbin/latexmk",
      "args": [
        "-pdf",
        "-synctex=1",
        "-interaction=nonstopmode",
        "-halt-on-error",
        "-outdir=${workspaceFolder}/pdf",
        "${workspaceFolder}/latex/exercises.tex",
      ],
      "options": {
        "cwd": "${workspaceFolder}",
      },
      "problemMatcher": [],
    },
  ],
}
```

These tasks produce `pdf/lecture-notes.pdf` and `pdf/exercises.pdf`. Running the
lecture-notes task will not hide the terminal merely because `exercises.pdf` is open;
the inferred output must match an open preview.

Only one task should normally have `"isDefault": true`. That is the task run by the
default build shortcut. Run the others with **Tasks: Run Task**, or assign them their
own keybindings.

## Output-directory and job-name options

The extension recognizes both separate and equals-sign forms of these options:

- `-outdir PATH`, `-outdir=PATH`, `--outdir PATH`, and `--outdir=PATH`
- `-output-directory PATH` and `-output-directory=PATH` (also with two leading
  hyphens)
- `-jobname NAME` and `-jobname=NAME` (also with two leading hyphens)

Without an output-directory option, the extension expects the PDF in the task's
working directory. Without a job name, it expects the PDF filename to use the `.tex`
input's basename. `latexmk -cd` is recognized, and dotted job names are preserved.

Current-file tasks using `${file}`, `${fileDirname}`, `${fileBasename}` and related
variables are resolved using the source editor captured when the task starts, before
the terminal takes focus. If that source is unavailable, unresolved variables are
rejected rather than guessing a PDF. A preview explicitly closed during a build is
not reopened.

For example:

```jsonc
"args": [
  "-pdf",
  "-jobname=handout",
  "-outdir=${workspaceFolder}/pdf",
  "${workspaceFolder}/latex/lecture-notes.tex"
]
```

is inferred to produce `${workspaceFolder}/pdf/handout.pdf`.

## Wrapper scripts and explicit outputs

For shell tasks, wrapper scripts, or builds that copy the PDF after compilation,
map the exact task label to the final PDF in `.vscode/settings.json`:

```json
{
  "pdf-preview.taskOutputs": {
    "LaTeX: Build lecture notes": "main.pdf",
    "LaTeX: Build prerequisites": "Prerequisities.pdf"
  }
}
```

Paths are relative to the task's workspace folder, or absolute.
`${workspaceFolder}` and `${workspaceFolder:name}` are supported. File-dependent
variables such as `${file}` are not supported in mappings because the active
editor may be the PDF. In multi-root workspaces, put mappings in each folder's
settings so identical task labels can have different outputs.

An explicit mapping overrides automatic inference and is used for both the
Recompile button and successful-build preview restoration. Invalid mappings do
not fall back to an inferred path. Keep the label in sync if you rename a task.
Without a mapping, shell tasks and arbitrary wrapper scripts are not parsed.
