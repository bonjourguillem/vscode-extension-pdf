# Compilation-time source tracking for lecture notes

The tracked build records source attribution while LuaLaTeX executes the document.
The viewer follows those records when copying a selection. It does not predict
counter values or expand macro definitions to identify tracked content.

## Supported behavior

The initial implementation tracks **source spans**, not individual source characters.
It preserves the following relationships:

| Selected PDF content                       | Copied source                                      |
| ------------------------------------------ | -------------------------------------------------- |
| Generated `(ii)` in a proof heading        | The complete `\proofstep{...}` invocation          |
| The complete heading, including its number | The complete invocation                            |
| Text from a tracked argument               | The original argument, including its LaTeX         |
| A TikZ node or edge label                  | The original label argument, including mathematics |
| Two labels with identical text             | The argument of the particular selected label      |
| Reordered or repeated tracked arguments    | Their original argument spans                      |

A partial selection copies its **attributed source span**, which can be larger than
the selected text. The popup says “compiled source span.” For example, selecting
“maximum” inside a title copies the title argument; selecting its generated number
copies the macro invocation. Cmd+Shift+C / Ctrl+Shift+C continues to copy exactly
the rendered selected text.

Selections that include untracked text use the SyncTeX/text matcher. This path
reads the compilation's `.aux` labels to resolve `\ref`, `\pageref`, and
`\eqref`, and numbered structural headings with an immediately following label.
The heading's recorded title and hyperlink destination must agree with the source.
This supports selections spanning a heading, a box, proof steps, prose, and a
`cases` equation. Complete Computer Modern/Unicode delimiter assemblies are recognized;
partial assemblies and unknown glyphs remain unverified. The source range includes
the closing `\end{cases}` when the whole cases expression is selected.
Missing, duplicated, or incompatible label data does not authorize a copy.
Untracked content is not counted as successfully tracked in coverage reports.
Alt/Option-click still opens the enclosing diagram through SyncTeX.

## Default macros and adding a new one

The default registrations are:

```json
{
  "macros": {
    "proofstep": ["text"],
    "notehead": ["text"],
    "noteidea": ["text", "text"],
    "notetheorem": ["text", "opaque", "text"]
  },
  "tikzLabels": true
}
```

`text` arguments are typeset content and receive their own source identity.
`opaque` arguments are passed untouched, for example a label name. Defaults are
merged with custom registrations. A new rendering macro can be registered in a
project JSON file; **no extension code change is required**:

```latex
\newcommand{\claim}[1]{\par\textbf{Claim: #1}\par}
```

```json
{ "macros": { "claim": ["text"] } }
```

Pass that file with `--config /absolute/path/to/config.json`.
Registered macros must use 1–9 ordinary, brace-delimited arguments at their call
sites. Generated counters, conditional output inside the macro, nested rendering,
and reordering or duplication of typeset arguments are supported. A `text` argument
must actually be used as typeset content; do not register arguments used as file
names, labels, dimensions, macro names, keys, or strings for expansion/comparison
as `text`.

## Diagrams

Supported text labels include:

```latex
\begin{tikzpicture}
  \node[draw] at (0,0) {State $x^2$};
  \draw (0,0) -- (2,0) node[midway,above] {Weight $w(e)$};
\end{tikzpicture}
```

Standalone node statements support literal options, a node name and coordinates,
and a final braced label before the semicolon. Inline edge labels support the
shown `node[options]{label}` form and literal node names/coordinates. Complex
nested TikZ option syntax, styles that generate labels, matrix cells, and labels
inside imported images/PDFs are outside this initial label parser's guarantee.
A tracked outer rendering macro can still provide attribution for its generated
contents. Other diagram text retains the existing fallback.

## Restrictions

- Requires LuaLaTeX and a normal, untagged LaTeX document. pdfLaTeX alone cannot
  supply the Lua glyph hooks used here. The builder supplies compatibility aliases
  for the pdfTeX primitives used by these notes.
- Register rendering macros, not expandable utilities. Do not use tracked calls
  in `\edef`, `\csname`, writes, moving arguments, string processing, or verbatim.
- Optional/starred/unbraced registered calls, tokenization changes, direct PDF/Lua
  programming in document bodies, and primitive/environment definitions in the
  document body are rejected. Keep definitions in the preamble or local styles.
- Verbatim/listing/filecontents environments outside tracked arguments are left
  untouched; they are not compiler-tracked text. Ordinary prose outside registered
  macros also retains the current matcher.
- Existing PDF tagging is rejected to avoid conflicting marked-content IDs.
- Project input symlinks and source paths outside the selected project are not
  supported by the snapshot builder. Custom build recipes, bibliography/index
  tools, shell-escape generators, and unusual external inputs need separate
  validation before use.
- Character-level attribution is not claimed. Ligatures demonstrated why a naive
  “one attribute per character” implementation would lose some origins. The
  tested argument/invocation contract avoids that claim.

## Build and use

From the extension directory:

```sh
node scripts/source-tracking/build.cjs \
  --root /absolute/path/to/notes \
  --entry main.tex \
  --output /absolute/path/to/notes/main.tracked.pdf
```

Open `main.tracked.pdf` in the local viewer. Its `.pdfsource.json` and
`.synctex.gz` and `.aux` companions must stay beside it. The viewer automatically uses the map.
The builder has no npm dependencies; Node.js and TeX Live are required.

Builds use an owned directory under `.pdf-source-build/`, leaving authored source
unchanged. Font cache creation makes the first LuaLaTeX build slower; subsequent
builds reuse it. Output is published only after a successful build and source-hash
validation. Tracked and conventional PDFs can coexist during adoption.

The project task **LaTeX: Build tracked main document** is recognized by the
extension's Recompile button. It produces `main.tracked.pdf` without changing the
conventional `main.pdf` workflow.

## Freshness and source safety

The map binds to the PDF's SHA-256 and records hashes of saved project build inputs.
Lookups validate the PDF and saved dependencies, including local styles; stale or
mismatched data blocks copying. Source files must resolve inside the open project.
Unsaved changes and asynchronous source changes also use the viewer's existing
freshness guards. A rebuilt PDF needs its newly generated map.

## Reproduce validation

```sh
npm run check
npm run test:tracking
BROWSER_EXECUTABLE='/path/to/Chrome' TRACKING_FIXTURE_PDF='/path/to/fixture/main.pdf' npm run test:webview
node scripts/benchmark-source-tracking.cjs \
  --baseline /path/to/untracked-lualatex-build \
  --tracked /path/to/tracked-lualatex-build \
  --output reports/source-tracking-benchmark.json
```

Benchmark results compare the same LuaLaTeX engine and inputs with tracking enabled
and disabled. They are not a measurement of migration from pdfLaTeX. See the
validation report for measured coverage, build time, memory, source lookup time,
and visual-equivalence results.
