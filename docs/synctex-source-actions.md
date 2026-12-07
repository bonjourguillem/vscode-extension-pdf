# Copying and opening LaTeX source from a PDF selection

When a PDF was generated from LaTeX with SyncTeX enabled, selecting text in the PDF
shows two actions:

- **Copy source** copies verified original LaTeX source followed by a workspace-relative
  `path:line` reference.
- **Go to source** opens the corresponding source file in a persistent editor tab,
  keeps the PDF tab open, and selects the same verified source span used by Copy
  source. If only an approximate location is available, the popup and VS Code
  status bar explicitly label it **approximate**. If the PDF selection maps to more than one input file, the extension asks
  which file to open.

After selecting PDF text, press <kbd>Cmd+C</kbd> on macOS or <kbd>Ctrl+C</kbd> on
Windows and Linux to run **Copy source**. Press <kbd>Cmd+Shift+C</kbd> or
<kbd>Ctrl+Shift+C</kbd> to copy the rendered PDF text instead, including for PDFs
without SyncTeX. Both shortcuts work with mouse and keyboard selections. Copying
inside input fields keeps its usual behavior.

The button, shortcut, and native Copy event share the same source action. Clicking
the button keeps focus inside the PDF webview while the request is pending. Errors
wrap inside the viewport; a failed source copy leaves the clipboard unchanged.

The mapping is local. The extension probes the SyncTeX content boxes on every selected
visual PDF line, uses neighboring probes to reject isolated source-line jumps, then
uses the selected text to refine the approximate range to an original LaTeX character
span. It reads only source files inside folders currently open in VS Code. See
[LaTeX project setup](LATEX_SETUP.md) for the complete new-project checklist.

## Diagrams and non-text content

**Alt+click** (**Option+click** on macOS) a diagram or connector. The extension uses
that PDF point's SyncTeX location, and opens the complete enclosing `tikzpicture`,
`picture`, `circuitikz`, `forest`, or `pspicture` environment where found. The result
is labeled **diagram source**. This does not require a PDF text selection and does
not authorize copying an unverified text span. Outside a recognized drawing
environment, point navigation opens a labeled approximate source location.

## Copying a whole block

Hold <kbd>Shift</kbd> over the PDF to outline every block on the visible pages; the
block under the pointer is highlighted. <kbd>Shift</kbd>+click copies it: the block's
complete source followed by its `path:start-end` reference, without selecting
anything. A small **Copied** appears beside the pointer.

To copy several adjacent blocks at once, hold Shift, press on the first block, drag
to the last one, and release. The blocks in the range are highlighted while you
drag, and the viewer scrolls when the pointer nears its top or bottom edge. The copy
is the source from the start of the first block to the end of the last, including
whatever lies between, such as a heading, followed by one `path:start-end`
reference. Each end takes the largest block that does not also contain the other
end: from a formula in one paragraph to another paragraph, both whole paragraphs
are copied. Releasing on the starting block copies only that block; dragging
upward works the same way. Press <kbd>Escape</kbd> to cancel. Blocks from two
different files cannot be copied together.

Without Shift nothing is shown, and Shift pressed together with another key, as in
<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>, does not show blocks. A Shift+click
outside every block extends the text selection as usual.

A block is a small, self-contained unit worth pasting on its own:

- displayed math: `\[...\]`, `$$...$$`, `equation`, `align`, `gather`, `multline`,
  `flalign`, `alignat`, `eqnarray` (starred or not);
- diagrams: `tikzpicture`, `tikzcd`, `picture`, `circuitikz`, `forest`, `pspicture`;
- tables: `tabular`, `tabularx`, `tabulary`, `longtable`, and `linearprogram`;
- listings: `lstlisting`, `verbatim`, `minted`, `algorithmic`;
- statement boxes: `\notetheorem{...}{...}{...}`, `\noteidea{...}{...}`, and the
  environments `exercise`, `theorem`, `lemma`, `proposition`, `corollary`,
  `definition`, `claim`, `conjecture`, `parag`, and `subparag`;
- custom block macros: user-defined macros taking one or more mandatory
  arguments (declared via `\newcommand`, `\renewcommand`, `\providecommand`, or
  `xparse` `\NewDocumentCommand` in the file's preamble or project-local
  `.sty`/`.tex` files) whose bodies set their own block (such as `\cventry`,
  `\cvproject`, `\cvsection`, or `\recommendation`), as well as standalone
  multi-line macro calls from external classes such as `moderncv`;
- headed statements: a paragraph led by a bold or emphasized statement name, such
  as `\par\medskip\noindent\textbf{Theorem 1.6.}` or `\emph{Example.}`, together
  with everything after it up to the first blank line outside environments opened
  in it, so a definition with a list is one block. The next heading, statement, or
  `\textbf{Proof.}` also ends it. The names are Theorem, Lemma, Proposition,
  Corollary, Definition, Claim, Conjecture, Exercise, Example, Remark, Algorithm,
  Fact, Observation, and Problem;
- headings: `\part`, `\chapter`, `\section`, `\subsection`, `\subsubsection`
  (starred or not), `\notehead`, `\proofstep`, and `\lecture`, when nothing but a
  `\label` or a comment follows on their line;
- paragraphs, list items, and captions, as TeX sets them: a displayed formula
  belongs to the paragraph around it, and a run-in heading such as `\paragraph`
  belongs to the paragraph it starts, even from the line before.

Statement boxes taller than half of the page body, such as an exercise holding a
long solution, are not offered; nor are paragraphs taller than about a third of it.
A headed statement that is too tall is offered as its first paragraph instead. A
long paragraph with formulas is offered in parts instead: the text leading into
each formula together with that formula, and the text after the last one. Proofs,
lists, `solution`, `figure`, and other environments are not blocks themselves, but
their paragraphs, items, captions, and formulas are. Standalone non-rendering
commands (such as metadata or TOC macros) separate paragraphs without producing
blocks, while custom inline helper macros (such as `\link{...}`) stay inside the
paragraph or list item they appear in. A heading followed by text on its
line, such as `\notehead{Remark} It is believed...`, starts the paragraph of that
text instead of being a block. A line opened by vertical spacing or an environment
delimiter, such as `\par\medskip\noindent` or `\begin{quote}`, ends the paragraph
before it, and any text after them starts the next.

Blocks nest: Shift+click on a formula copies the formula, and on the text around
it copies the paragraph. Nothing inside a formula, diagram, table, listing, or
block macro (`\notetheorem`, `\noteidea`, or a custom block macro) is offered
separately. TeX typesets a macro's
arguments only after reading all of them, so SyncTeX credits everything inside
them to the macro's last line.

Blocks longer than `pdf-preview.blockCopy.maxLines` (default 25) keep their first
and last lines, 12 each by default, joined by a comment such as
`% ... 18 lines omitted ...`. The reference still names the full line range. Set
the limit to `0` to copy every line, or set `pdf-preview.blockCopy.enabled` to
`false` to turn block copying off.

The copy is refused, leaving the clipboard unchanged, when the block's file was
saved after the PDF was built. Recompile first. Unsaved editor changes do not
matter: the saved file is what the PDF shows.

The extension finds the blocks in every `.tex` input recorded by SyncTeX inside the
open workspace, supporting `pdfLaTeX`, `XeLaTeX`, and `LuaLaTeX` SyncTeX files. It
detects whether vertical boxes are baseline-anchored (`pdfTeX`/`XeTeX`) or
top-anchored (`LuaTeX`) from the file geometry, places each block using the SyncTeX
boxes in which most glyphs come from the block's lines, and ignores page headers and
footers, nodes recreated while a page is shipped out, and the few glyphs TeX credits
to the line being read when it breaks a paragraph into lines. A block without typeset
content, such as one excluded by a conditional, is not offered.

## Recompilation and outdated PDFs

The toolbar shows **Recompile the document !** when a mapped source or recorded
saved build input is newer than the PDF. Unsaved editor changes alone do not
show the warning or build icon. The extension
uses SyncTeX input records and `.fls` recorder inputs, including local styles and
images, while excluding generated build outputs. Keep the recorder beside the PDF
for full coverage. Unavailable dependency metadata is treated as unknown, not as
proof that a PDF is current. Timestamp preservation by external copying can hide
changes; this check is evidence of staleness, not a cryptographic build guarantee.

Click the small **Recompile** play icon beside Refresh to run the configured
VS Code LaTeX task whose output is this PDF. A unique default matching task is
preferred; otherwise choose among the matching tasks. A running build is not
started again. The normal successful-build handling restores the existing PDF.
Compilation uses saved files only; it does not save dirty editors. On first use,
the extension sets `task.saveBeforeRun` to `never` for this workspace, because VS Code
otherwise saves editors before running tasks. This also disables automatic saving
for other tasks in the same workspace. Unsaved changes still invalidate exact
source-copy verification, since the editor no longer matches the compiled source.
The task must name its source explicitly (for example `${workspaceFolder}/main.tex`);
a current-file `${file}` task would target the active PDF, so it is not guessed.
If no task matches, the extension explains how to configure one.

Copy source is blocked while the PDF is known to be outdated. Navigation remains
available with an approximate label. Source selection caches are invalidated on
source edits and PDF reloads, including changes during an asynchronous lookup.

The viewer keeps its rendered page when a compiler temporarily deletes or truncates
the output. It reloads completed output and restores page, zoom and scroll.
Successful recognized VS Code build tasks reveal the existing PDF tab. See
[build task configuration](latex-build-tasks.md).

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
chapters/semantics.tex:87
```

For several mapped lines, the location is written as `path:start-end`. A selection
spanning input files cannot currently be verified as one source span: use **Go to
source** to choose a file, or copy the rendered PDF text.

## Troubleshooting

### The popup appears, but no source is found

- Check that `paper.synctex.gz` exists beside `paper.pdf`.
- Recompile with `-synctex=1` and refresh the PDF.
- Make sure the source file belongs to a folder open in the current VS Code workspace.
- If the PDF is in a nested build directory, open the common project directory that
  contains both the build output and source tree.
- If the executable is not found, configure `pdf-preview.synctex.executable`.

### Copy source reports an uncertain match

Both actions share one resolver and cache the result for the current selection.
With a verified match, they use exactly the same source span. Navigation can also
open an approximate SyncTeX location, explicitly labeled in the popup and status
bar. Copy source uses that same approximate span when an exact match is unavailable
and shows a concise warning so the copied LaTeX can be checked before use.

The reverse mapping is not always one-to-one: different macros can render the same
text, LaTeX generates labels such as list numbers, and SyncTeX may map a whole box
to a source line. Text matching refines these locations where possible.

**Copy source** prefers a recognized, unambiguous source span. For approximate
matches, unresolved commands, missing glyphs, and differing source fragments that
normalize to the same text, it copies the same best-effort span used by **Go to
source** and labels the result approximate. Use Cmd+Shift+C (macOS) or
Ctrl+Shift+C to copy the rendered PDF text instead.

The matcher recognizes paragraph and spacing commands used by heading macros,
including `\par`, `\addvspace{...}`, and `\nopagebreak[...]`. It accounts for
ordinary top-level `enumerate` numbers, even when earlier items lie outside the
matching window, and literal `\item[...]` labels. Styled Arabic `enumitem` labels such as `label=\textbf{\arabic*.}` are also
recognized. Custom counter changes, nested numbering, and other package-defined
label formats are not inferred; unsupported labels
remain uncertain. Selecting just the item text can still match.

Math primes are recognized in math context without changing prose apostrophes.
Both Unicode set difference and the backslash glyph extracted by PDF.js from
Computer Modern are supported. A regression fixture covers the complete matroid
heading and numbered passage from the reported failure, using actual PDF.js text.

The extension compares selected PDF text with normalized nearby LaTeX. Inside a
math environment or a `\[...\]` or `$$...$$` display, it searches the whole
display (up to 512 lines), including rows that SyncTeX attributes to the closing
delimiter. Ordered approximate matching remains available for navigation.

TeX typesets a display only when it reaches the closing delimiter, so SyncTeX
usually maps every symbol in it to the `\]` line. For a selection of one or two
characters, the extension also uses up to twelve neighboring PDF text items on
each side. If that whole neighborhood occurs in the source, it locates the selected
occurrence. Otherwise the neighborhood may contain package-generated output with no
source characters, such as the parentheses of a `blockarray` block. Only when no
SyncTeX candidate neighborhood contains the whole PDF neighborhood does the
extension count the contiguous neighboring characters that match on each side of
every occurrence. Occurrences from all candidate neighborhoods compete. It accepts
one only when at least three neighbors match and it leads every other occurrence by
at least two.

When SyncTeX points only at a delimiter line, such as `\]`, `$$`, or
`\end{pmatrix}.`, and the selected text cannot be verified, **Go to source**
opens the whole surrounding display, labeled approximate. **Copy source** reports
the environment boundary and leaves the clipboard unchanged.

Recognition includes the unicode-math 0.8r catalog's 2,398 standalone symbols and
44 combining accents, common LaTeX aliases and named operators, and macros declared
in the source or bounded project-local preamble/package/input dependencies.
For supported formatting macros, explicit argument characters retain their source
positions, so selecting one line of a larger box can copy that argument fragment.
Generated, duplicated, or reordered output remains indivisible when its selected
characters cannot be assigned a unique source span.

Computer Modern and Latin Modern composite arrow encodings include `=⇒` extracted
from `\Longrightarrow`; equivalent glyph renderings are tried on the source side,
without rewriting unrelated literal PDF text. Six over/under brace and bracket decorations remain
uncertain because their two-dimensional text order is not verified. The catalog,
license, provenance, and regeneration instructions are in
[vendor/unicode-math](../vendor/unicode-math/README.md).

Tall parentheses, brackets, braces, and bars are assembled from several glyphs:
private-use pieces in Computer Modern and Unicode pieces such as `⎛⎜⎝` in OpenType
math fonts. A complete, ordered assembly is read as its single delimiter. An
incomplete assembly keeps its unknown glyphs and cannot authorize an exact copy.
Computer Modern extracts `\cdots` as `···` and builds `\vdots` and `\ddots` from
periods; `unicode-math` uses `⋯`, `⋮`, and `⋱`. Both encodings are recognized. A
regression fixture records the text extracted by the bundled PDF.js from 13 compiled
displays in both font setups.

Negation overlays are preserved across Unicode decomposition. Supplementary Unicode
characters retain correct source offsets. Alternate interpretations handle observed
Computer Modern/AMS glyphs such as composite arrows, integral glyphs, prefix accents,
and the J/K extraction of stmaryrd double brackets. Ordinary letters and punctuation
in selected text are not globally rewritten to math symbols.

For an exact match, the copied span includes the minimal closing braces needed by
groups opened inside it. It does not invent math delimiters or append unselected
punctuation and row terminators. A character catalog cannot cover arbitrary macros,
package-generated content, or every font-specific encoding. Rebuild stale PDFs and
SyncTeX files; inspect uncertain source using **Go to source**.

Selections of up to 128 visual lines probe every line. Larger selections are sampled
evenly while retaining their first and last lines.

### The PDF selection text differs from the source

This is expected. The extension compares normalized forms only to identify a source
span. It copies the untouched original LaTeX, preserving commands such as `\item`,
`\M`, and math delimiters.
