# Source-tracking validation — 1.6.0

## Decision

Proceed with compiler-recorded **invocation and argument attribution** for the
supported lecture-note macros and TikZ labels. Keep SyncTeX and text matching for
untracked selections. The measurements support this bounded implementation;
they do not establish universal TeX or character-level coverage.

## Dataset and method

Measured on 2026-09-14 on the user's x86_64 macOS computer, using LuaHBTeX 1.24.0
(TeX Live 2026), the extension's bundled PDF.js, and the current Algorithms II
course: 25 lecture inputs, 114 output pages. Sources were copied into independent
build directories. Both variants used LuaLaTeX, the same fonts and compatibility
aliases, identical source content, a fixed source date, and settled auxiliary files.

One warmup per variant was excluded. Five measured single-engine runs per variant
were interleaved in alternating order. Timings include process startup and normal
PDF/SyncTeX writing. Peak resident memory came from macOS `/usr/bin/time -l`.
These are observations on one machine, not a guaranteed performance bound.
A complete initial latexmk build can need several engine passes; its time is not
the single-pass time below. First-time font-cache generation is also excluded.

## Results

| Measurement                             | Result                              |
| --------------------------------------- | ----------------------------------- |
| Untracked LuaLaTeX, median compile time | 6.827 s                             |
| Tracked LuaLaTeX, median compile time   | 7.222 s                             |
| Median compilation overhead             | **5.8%** / 0.395 s                  |
| Median peak memory, untracked / tracked | 187.1 / 199.3 MiB                   |
| PDF size, untracked / tracked           | 1,117,830 / 1,164,368 bytes (+4.2%) |
| Source map                              | 190,814 bytes                       |
| Cold source lookup                      | 27.5 ms                             |
| Warm lookup, median / 95th percentile   | **3.0 / 4.2 ms**                    |
| Worst observed lookup                   | 172.3 ms                            |
| Distinct emitted text marks tested      | 4,874; all resolved                 |

Lookup timing includes PDF/map validation on initial load and hashing saved project
build inputs on every resolution. It excludes editor opening and clipboard transport.
The worst observation is retained rather than hidden behind the median.

Tracking covered **12,607 of 168,994 non-whitespace extracted characters (7.46%)**
with the initial default macro registrations and diagram-label parser. The
remaining text still uses the existing matcher. This is an explicit coverage
boundary, not a claim that the whole course is compiler-tracked.

## Correctness checks

- 200 extension unit tests passed, including map/PDF mismatch, changed styles,
  preserved timestamps, path boundaries, invalid map entries, duplicate marks,
  fallback behavior, and recognition of the tracked-build task.
- The independently compiled fixture checked 17 emitted source spans, generated
  counters after explicit counter changes, nested boxes, reordered/repeated
  arguments, ligatures, mathematical labels, and duplicate diagram text at different
  source locations. Unsupported argument forms and verbatim/tokenization changes
  were rejected.
- Actual browser tests used the shipped viewer, real compiled PDFs and maps, the
  production source resolver, and clipboard transport. Selecting a generated
  number copied its `\proofstep{...}` invocation. Reordered arguments and diagram
  labels copied their attributed source. Existing clipboard and reload tests passed.
- The complete course's extracted layout text was byte-identical between tracked
  and untracked builds. All **51,994 extracted words** matched in order. Maximum
  word-box coordinate difference was **0.01052 PDF points**.
- Every page was rasterized at 50 dpi: 62 pages were pixel-identical. The maximum
  changed-pixel fraction on the other pages was **0.0533%**, consistent with tiny
  positioning/antialiasing differences from PDF text-run boundaries. This is not a
  claim of byte- or pixel-identical rendering. Representative proof and diagram
  pages were also visually inspected at 100 dpi.
- Native VS Code clipboard tests passed for the Copy source button, the keyboard
  shortcut, and copying after an Explorer file-copy operation.
- The published PDF was rebuilt after a later saved Lecture 1 revision. Its
  extracted text also matched an untracked build of that revision; the reported
  generated `(ii)` resolved directly to the invocation on source line 321.
- Settled tracked builds had no unresolved-reference or duplicate-destination
  warnings introduced by tracking.

## What the experiment ruled out

A naive character-by-character attribute prototype lost separate character origins
when `ffi` became a ligature. We did not ship that as character-level provenance.
The shipped contract instead attributes each rendered glyph/run to its source
argument or macro invocation, including generated text. Exact character-level
provenance would require additional shaping-aware tracking and separate validation.

## Files and reproduction

Raw timing and rendering reports are under `reports/source-tracking-1.6.0/` in the
local extension repository. The focused fixture and reproducible test/build scripts
are included source files. See [the usage and supported-subset guide](compiled-source-tracking.md)
for build commands and restrictions. The optional tracked PDF coexists with the
normal pdfLaTeX build; no engine-migration equivalence claim is made here.

## 1.6.1 mixed-selection regression

The reported selection starts at “1.6 Greedy optimality implies the matroid
axioms” and includes a two-argument explanatory box, a resolved theorem reference,
a generated proof-step label, prose, and a three-row cases expression. An adjacent
TikZ diagram is outside the selection. Version 1.6.0 returned an approximate match.
Version 1.6.1 copies the exact source through `\end{cases}` and excludes the diagram.

The fix uses auxiliary labels for structural heading numbers and references in the
SyncTeX/text fallback, recognizes complete extensible brace assemblies, and treats
a recognized proof counter reset as nonprinting. This is still a verified text
fallback for mixed selections; it does not increase compiler-mark coverage.

Validation: 208 unit/integration tests passed. Browser tests exercised Copy source
and Go to source on both pdfLaTeX and tracked LuaLaTeX regression PDFs, and on the
actual 114-page course PDF. Negative tests reject changed relations, wrong or
duplicate labels, unknown glyphs, and incomplete brace assemblies. A 21-lookup
course-file run measured 284 ms cold, 38 ms warm median, and 42 ms warm p95 (53
coordinate probes, including source refinement). These are mixed-selection lookup
times, distinct from the direct compiler-ID lookup benchmark above. TeX's tracking
hooks are unchanged; the tracked builder additionally publishes auxiliary labels.

The regression sources are in `src/test/fixtures/mixed-selection/`. The browser
runner accepts `MIXED_SELECTION_PDFS` (a JSON array of compiled PDF paths),
`MIXED_SELECTION_ROOT` (the source project), and optionally
`MIXED_SELECTION_PAGE` (a physical page number, default 1) and
`MIXED_SELECTION_EXPECTED` (an exact expected excerpt file). Build the fixture with
`scripts/source-tracking/build.cjs` in ordinary and tracked modes, then run
`npm run test:webview` with those variables. Ordinary builds use
`--baseline --engine pdflatex`; tracked builds use the default LuaLaTeX mode.
