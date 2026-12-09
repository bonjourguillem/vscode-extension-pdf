# Changelog

## 1.7.0 (2026/12/09)

- Add PDF dark mode with hue-preserving luminance inversion: white paper becomes
  a dark charcoal background (`#181818`), dark text becomes crisp off-white
  (`#efefef`), and colored accents and TikZ diagrams (blues, ambers, reds,
  greens, and pastel node fills) keep their natural hues with readable contrast.
- Add a **Dark Mode** moon/sun toggle button to the compact toolbar and a
  **PDF Preview: Toggle Dark Mode** (`pdf.preview.toggleDarkMode`) command. Per-tab
  toggles persist across reloads and automatic `latexmk` refreshes.
- Add the `pdf-preview.default.darkMode` setting (`off`, `on`, or `auto` to
  follow VS Code's active color theme live). Setting changes and VS Code color
  theme switches update open PDF viewers in place.
- Adapt viewer chrome, sidebar thumbnails, LaTeX `animate` widget canvases, text
  selection highlights, Find match highlights, and Shift block outlines for dark
  pages while disabling inversion automatically in Forced Colors Mode.
- Add unit tests and Playwright browser regression tests covering dark mode
  toggling, filter isolation, state persistence, `animate` canvases, and live
  theme syncing.

## 1.6.20 (2026/12/07)

- Automatically discover custom block and inline macros from the document
  preamble and project-local `.sty`/`.tex` files (`\newcommand`,
  `\renewcommand`, `\providecommand`, and `xparse` `\NewDocumentCommand`
  variants):
  - Multi-line and single-line custom block macros (such as `\cventry`,
    `\cvproject`, `\cvsection`, or `\recommendation`) now copy their entire
    invocation—including the opening macro and first argument—instead of
    dropping the first line and turning later argument lines into partial
    paragraphs.
  - Custom inline helper macros (such as `\link{...}`) on continuation lines
    stay inside their enclosing paragraph or `\item` instead of splitting it.
- Handle unseen multi-line standalone macro invocations (for example from
  external TeX Live classes such as `moderncv`) across balanced `[...]` and
  `{...}` arguments so their first line is never dropped, and keep indented
  single-argument continuation commands inside open list items.
- Expand unit tests, local `.sty` SyncTeX tests, and the cross-engine
  `block-coverage.tex` stress test (`pdfLaTeX`, `XeLaTeX`, `LuaLaTeX`) to cover
  custom block and inline macros.

## 1.6.19 (2026/12/06)

- Fix Shift block outlines skipping math-only or single-token list items (such
  as `\item $M_i\left(\left\langle M_i \right\rangle\right) = 1$.`,
  `\item $\alpha = \beta$.`, `\item \(\emptyset\).`, or `\item 42.`) and
  standalone inline-math paragraphs when no two consecutive ASCII letters
  remain after stripping control sequences.
- Keep wrapped tail lines of paragraphs and list items inside their block
  outlines when TeX attributes the tail to a following structural boundary
  (such as `\end{itemize}`, `\end{parag}`, or `\begin{center}`) or defers
  breaking until the first `\item` after `\begin{itemize}`/`\begin{enumerate}`.
- Prevent vertical container boxes (such as a `figure` holding a `tabular` or
  `tikzpicture` and its `\caption`) from being attributed to one child block
  when the container also holds a sibling block.
- Add an automated cross-engine block-coverage test suite (`npm run test:blocks`
  compiling `src/test/fixtures/block-coverage.tex` with `pdfLaTeX`, `XeLaTeX`,
  and `LuaLaTeX`) and a real-PDF block audit CLI (`npm run audit:blocks`).

## 1.6.18 (2026/12/04)

- Enable Shift block-copy outlines for `pdfLaTeX` and `XeLaTeX` builds (in
  addition to `LuaLaTeX`) by detecting vertical-box baseline vs. top-left
  anchoring directly from SyncTeX geometry and falling back to `k`/`g` records
  on `XeTeX` OpenType prose lines.
- Watch the PDF's containing directory via `RelativePattern` so auto-reload and
  SyncTeX block updates work reliably in folders containing glob metacharacters
  (such as `[2026]` or `(draft)`) and on Windows paths.
- Keep Shift+drag block outlines updating when newly scrolled pages finish
  rendering after Shift is released, and clamp the `#latexBlockStatus` toast
  vertically so it never clips off the bottom of the viewport.
- Update README and setup documentation with the LaTeX + LLM agent (`AGENTS.md`)
  workflow, full-loop demo video/GIF, and annotated screenshots.

## 1.6.17 (2026/12/04)

- Make the Find popup compact so it takes a single slim row (or tight wrapped
  pills on narrow panes) instead of stacking four tall rows, and nudge the
  viewport whenever a highlighted search match would sit behind the Find popup.
- Fix the viewer occasionally replacing the document with "An error occurred
  while loading the file. Please open it again." while searching: ignore benign
  Chromium `ResizeObserver loop` notifications (triggered when PDF.js resizes
  the Find bar) and never wipe an already-loaded PDF on runtime errors.
- Recognize diagrams and tables wrapped in `\resizebox`, `\scalebox`, or
  `\adjustbox` as blocks through their closing brace so SyncTeX-attributed
  resized `tikzpicture` and `tabular` blocks remain selectable.
- Support both 3-argument and 4-argument `\lecture` heading commands.
- Ignore displaced footnote boxes at the bottom of the page when computing a
  paragraph or statement block's bounding rectangle.

## 1.6.16 (2026/12/04)

- Add `parag` and `subparag` to statement environments so a titled definition or
  theorem block copies whole, with displayed formulas, diagrams, and nested
  `subparag` environments as clickable sub-blocks.
- Suppress redundant inner paragraphs (and their formula parts) inside an
  offered statement environment; they still fall back when the enclosing
  statement exceeds half of the page body.
- Fix SyncTeX block placement for run-in environment headings and wrapped last
  lines attributed to a following blank line: a first paragraph sharing its
  visual line with an environment opening no longer collapses to superscript
  boxes or drops its wrapped tail.

## 1.6.15 (2026/10/27)

- Fix slow rendering of PDFs that turn and scale every glyph by its own small
  amount, such as LaTeX notes styled as handwriting. Chrome redrew each such
  glyph from its outline on every zoom, which took seconds per page. Turned
  glyphs are now drawn with their rotation and scale rounded to steps that move
  a point an em from the glyph's origin by at most a quarter of a device pixel,
  so nearly equal glyphs share one rasterization; a handwritten A4 page
  re-renders about six times faster. Upright text is drawn exactly as before.
- On pages made of such single turned glyphs, join the glyphs of each word and
  line into one text item. Selecting and copying their text no longer yields
  letters split by spurious spaces and line breaks, and the text layer holds a
  few hundred spans instead of one per glyph, so zooming no longer stalls on it.

- Fix blocks of paragraphs opened by vertical spacing, such as
  `\par\medskip\noindent\textbf{Theorem 1.6.}` with the statement on the next
  line. The opening line was taken as a separator, so the block missed the
  heading and held only the following lines. Such a line now ends the paragraph
  before it and starts the next, and so does text after an environment delimiter,
  as in `\begin{quote}\small ...`.
- Add headed statements: a paragraph led by a bold or emphasized Theorem, Lemma,
  Definition, Example, or another statement name is one block with everything
  after it up to the first blank line, so a definition with a list copies whole.
  Its items and later paragraphs remain blocks of their own. A statement taller
  than half of the page body is offered as its first paragraph.
- A run-in `\paragraph{...}` alone on its line now belongs to the paragraph it
  starts; before, the copy left it out.
- Add captions, `\caption` and `\captionof`, as blocks.

## 1.6.13 (2026/10/11)

- Add headings as blocks: `\section`, `\subsection`, `\subsubsection` (starred or
  not), `\notehead`, `\proofstep`, `\lecture`, `\part`, and `\chapter`. A heading
  followed by text on its line, such as `\notehead{Remark} It is believed...`,
  starts the paragraph of that text instead; before, that text had no block.

## 1.6.12 (2026/10/11)

- Remove page rotation. <kbd>R</kbd> and <kbd>Shift</kbd>+<kbd>R</kbd> no longer
  rotate the pages, the Tools menu has no rotation items, and a rotation saved by
  an earlier version is undone when the PDF opens.
- Fix the Tools menu (**»**): the compact toolbar squeezed its items to button
  width, so each label broke into single letters. Separators around hidden items
  are hidden too.
- Draw block outlines below the toolbar and its menus. Shift+clicking a menu item
  runs the item instead of copying the block beneath it.

## 1.6.11 (2026/10/10)

- Copy several adjacent blocks with Shift+drag: press on the first block, drag to
  the last, and release. The range is highlighted while dragging, the viewer
  scrolls near its edges, and the copy is the source from the first block's start
  to the last block's end with one `path:start-end` reference. Each end takes the
  largest block that does not contain the other end. Escape cancels; blocks from
  different files are refused.

## 1.6.10 (2026/10/10)

- Add **Build Current LaTeX Document**, bound to <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>
  in the PDF viewer and in LaTeX source editors. It builds the displayed PDF, or
  the PDF the active source belongs to: the task compiling the file, or else the
  task whose PDF recorded the file as an input, such as notes including a lecture.
  Elsewhere the shortcut keeps VS Code's Run Build Task.

## 1.6.9 (2026/10/10)

- Show LaTeX blocks only while Shift is held: all blocks on the visible pages are
  outlined and the one under the pointer is highlighted. Shift+click copies it and
  shows **Copied**. The hover button, the rest delay, and right-click copying are
  removed; without Shift nothing is shown.
- Add paragraphs and list items as blocks. A displayed formula belongs to the
  paragraph around it. Paragraphs taller than about a third of the page body are
  offered in parts: the text leading into each formula with that formula, and the
  text after the last one. Lines holding only one command, such as a lecture
  heading, separate paragraphs.
- Place blocks by the SyncTeX boxes in which most glyphs come from the block's
  lines, ignoring the few glyphs TeX credits to the line that ended a paragraph.

## 1.6.8 (2026/10/10)

- Right-click a LaTeX block to copy it, without moving to its button. A small
  **Copied** appears beside the pointer. Right-clicks outside blocks are unchanged.
- Make block outlines easier to read past: no fill, a fainter dashed border, and a
  muted button. They appear only after the pointer rests on a block and hide while
  the PDF scrolls or zooms.
- Offer only self-contained blocks: displayed formulas, diagrams, tables (including
  `linearprogram`), listings, `\notetheorem`, `\noteidea`, and statement
  environments such as `exercise` or `theorem`. A statement box must fit on one page
  in at most half of the page body. Proofs, lists, `solution`, `figure`, and other
  environments are no longer blocks; the formulas inside them still are.

## 1.6.7 (2026/10/10)

- Add a copy button for whole LaTeX blocks. Pointing at a displayed formula,
  diagram, listing, text environment, `\notetheorem`, or `\noteidea` outlines it
  and shows the button; clicking copies the block's source and `path:lines`
  reference without a text selection. Nested blocks get their own buttons.
- Shorten blocks longer than `pdf-preview.blockCopy.maxLines` (default 25) to their
  first and last lines around a `% ... N lines omitted ...` comment. Hide the
  buttons with `pdf-preview.blockCopy.enabled`.
- Locate blocks from SyncTeX boxes and glyph records. Ignore content TeX credits to
  a block's first line from the preceding paragraph, page headers and footers, and
  nodes recreated while a page is shipped out.
- Refuse to copy a block whose source file was saved after the PDF was built.

## 1.6.6 (2026/10/10)

- Fix Copy source and Go to source for single symbols in displayed matrices. The
  `A` of `A=\begin{pmatrix}...` no longer copies the display's closing `\]`.
  When no SyncTeX candidate neighborhood contains a short selection's whole PDF
  neighborhood, the matching part of it identifies the occurrence. Generated or
  unrecognized glyphs can cause this. Occurrences from all candidate
  neighborhoods compete, and only a clearly best-supported one is accepted.
- Recognize tall parentheses, brackets, braces, and bars assembled from Computer
  Modern or Unicode pieces. Recognize `\cdots` as `···` or `⋯`, and `\vdots` and
  `\ddots` built from periods. Treat `|` and `\mid`, and `\|` and `\parallel`, as
  the same glyph, as Computer Modern renders them.
- Stop matching `\cdots` to baseline periods. Selected `\vdots` dots were
  previously copied as a nearby `\cdots` and labeled exact.
- Search whole `\[...\]` and `$$...$$` displays. Stay in math mode after a nested
  `aligned` block. Skip the column specifications of `blockarray`, `block`,
  `alignat`, `subarray`, and `multicols`.
- When SyncTeX points only at a delimiter line such as `\]` or `\end{pmatrix}.`,
  Go to source opens the whole display, labeled approximate. Copy source leaves the
  clipboard unchanged instead of copying the delimiter.
- Add compiled Computer Modern and `unicode-math` delimiter fixtures, a browser
  regression for the reported matrix selection, and partial-context safety tests.

## 1.6.5 (2026/09/18)

- Copy the same best-effort LaTeX span used by Go to source when only an
  approximate match is available, with a concise warning in the source popup.
- Fix Copy source and Go to source for single math symbols, including each `\psi`
  inside ket, bra, and inner-product macros. Use surrounding PDF text to locate
  the selected occurrence and preserve its exact argument source range.
- Recognize the angle-bracket glyphs extracted from Computer Modern PDFs without
  conflating distinct literal source characters.
- Add single-symbol regressions and a compiled LuaLaTeX browser fixture covering
  popup copy, keyboard copy, and exact source navigation.

## 1.6.4 (2026/09/16)

- Support explicit task-to-PDF mappings with `pdf-preview.taskOutputs`, including
  shell scripts and builds that copy their final PDF to another directory.
- Use the same mapping for recompilation and successful-build preview restoration.

## 1.6.3 (2026/09/14)

- Fix numeric zoom increasing by 100 times when refreshing or restoring a PDF.
  Preserve PDF.js scale factors directly; only the initial URL zoom uses percentages.
- Verify actual 100%, 125%, 200%, and page-width zoom in browser regressions,
  including restored reading positions and failed-reload recovery.
- Correct the maintainer note's zoom guidance and explain the 1.6.2 regression.

## 1.6.2 (2026/09/14)

- Update the bundled viewer and scripting sandbox to PDF.js 4.10.38, enabling
  interactive PDFs generated by LaTeX's `animate` package.
- Preserve the extension's 1-based numeric zoom settings and saved reading
  positions across the PDF.js upgrade.
- Add a browser regression that compiles a real `animate` document and verifies
  that its visible PDF annotation frames advance during autoplay.
- Document the PDF.js scripting lifecycle, native webview worker fallback, zoom
  migration, marked-content compatibility, and future upgrade checks.

## 1.6.1 (2026/09/14)

- Fix source copy across a numbered heading, explanatory box, proof step, and cases equation. Resolve heading numbers and references from the compilation’s auxiliary labels.
- Recognize complete extensible brace glyphs and include the matching cases boundary without copying an adjacent diagram.
- Publish auxiliary labels beside tracked PDFs so mixed tracked/untracked selections can use the same verified fallback.

## 1.6.0 (2026/09/14)

- Add a LuaLaTeX source-tracking build for registered rendering macros and TikZ
  labels. Copy generated headings directly through compiled PDF source IDs.
- Validate tracked maps against PDF and source hashes, retain the existing matcher
  for untracked selections, and recognize tracked builds in Recompile actions.
- Document the supported subset and measured compile, memory, lookup, and rendering
  results on a complete 114-page set of lecture notes.

## 1.5.3 (2026/09/14)

- Recognize locally reset Roman and Arabic heading counters from project macro
  definitions, including generated proof-step labels in source selections.
- Put source-action status messages below the buttons in a full-width row.

## 1.5.2 (2026/09/13)

- Replace the Recompile label with a compact play icon, shown only when saved
  build inputs are newer than the PDF. Unsaved edits alone do not show it.
- Remove source saving and set workspace task autosave to never before executing
  the build, so compilation uses disk contents and preserves unsaved editor changes.

## 1.5.1 (2026/09/13)

- Add a Recompile toolbar button beside Refresh. It saves named source files and
  starts the configured VS Code LaTeX task targeting the displayed PDF, preferring
  a unique default task. Avoid duplicate builds and report missing matching tasks.

## 1.5.0 (2026/09/12)

- Fix Copy source focus retention and route button, keyboard shortcut, and native
  Copy events through the same action. Preserve the clipboard when verification
  fails and keep long error messages readable.
- Add Alt/Option-click source navigation for diagrams and non-text points. A
  containing TikZ or other recognized drawing environment opens as one source range.
- Show a recompilation warning for changed saved or unsaved build dependencies,
  using cached SyncTeX and recorder inputs. Invalidate cached selections on edits,
  reloads and disposal, and cancel lookups made stale by concurrent changes.
- Keep the rendered PDF open during missing or incomplete compiler output. Restore
  page, zoom, rotation and scroll across changed PDFs, webview recreation and failed
  reloads. Reveal the existing PDF after successful matching VS Code build tasks.
- Resolve current-file task variables before terminal focus changes, recognize
  compiler tasks independent of their label, and preserve dotted job names.
- Expand source recognition for project-local macros and observed PDF encodings,
  including composite long implication arrows. Treat imported code as literal text
  instead of stripping its punctuation as LaTeX syntax.
- Preserve argument character positions through verified custom formatting macros,
  and distinguish PDF word-break hyphens from literal source punctuation.
- Verify bounded alternate SyncTeX candidates when the highest-ranked location
  cannot match the selection; reject ambiguity between source spans.
- Cache repeated source normalization and add complete PDF corpus audits with
  frozen input metadata, unresolved-case reports and regression baselines, alongside
  browser tests using the shipped viewer and production source-action backend.

## 1.4.6 (2026/09/12)

- Fix exact source matching for the matroid heading and numbered passage: recognize
  heading layout commands, generated top-level enumerate numbers, literal item
  labels, math primes, and PDF.js set-difference glyphs.
- Count list items before the matching window without treating commented items or
  unexpanded command declarations as list entries. Keep unsupported numbering and
  unknown commands uncertain.
- Keep Copy source and Go to source on the same verified source span. Explicitly
  label approximate navigation in both the popup and VS Code status bar, and
  report successful exact navigation instead of leaving “Finding source…” visible.
- Add regression coverage using text extracted from the reported PDF, including
  the complete source-resolution flow and shared copy/navigation behavior.

- Expand source recognition to the unicode-math catalog (2,398 symbols and 44
  accents), standard named operators, and observed Computer Modern/AMS PDF glyphs.
- Require recognized, unambiguous text matches for **Copy source**. Unknown macros,
  uncertain matches, and missing glyphs leave the clipboard untouched; **Go to
  source** continues to support approximate navigation.
- Preserve supplementary Unicode source offsets and detect different source
  fragments that normalize to the same selected text.
- Add exhaustive catalog, real PDF text, and clipboard regression tests to the
  normal `check` and packaging workflow.

- Fix source copying for negated satisfaction formulas. Recognize PDF negation
  overlays and compare approximate matches in symbol order so neighboring equation
  fragments cannot win merely by sharing the same character pairs.

- Open **Go to source** in a persistent source tab while keeping the PDF tab open.

- Use <kbd>Cmd+C</kbd> on macOS and <kbd>Ctrl+C</kbd> on Windows and Linux to copy
  LaTeX source; add <kbd>Shift</kbd> to copy rendered PDF text without SyncTeX.
- Recover equation rows mapped to an environment's closing line, including PDF
  glyph encodings for satisfaction, equivalence, and double brackets. Label
  approximate matches and reject unmatched environment delimiters.
- Parse SyncTeX content boxes in-process for more reliable inverse search, while
  keeping the native `synctex` command as a compatibility fallback.
- Preserve every candidate returned by native SyncTeX instead of overwriting earlier
  records in a multi-candidate result.
- Refine PDF selections to original LaTeX character spans with bounded,
  macro-aware text matching and conservative fallbacks.
- Extend exact source matches over the minimal closing braces needed to keep
  nested groups balanced, without consuming unselected punctuation or row syntax.
- Resolve SyncTeX input paths across PDF-to-workspace ancestor directories and
  common UTF-8, CJK, and legacy filename encodings, with canonical workspace checks.
- Probe every selected visual PDF line and choose a geometrically ranked,
  neighboring-line consensus instead of relying only on selection endpoints.
- Add a reusable `LATEX_SETUP.md` checklist for new LaTeX projects.

## 1.4.1 (2026/08/31)

- Refresh open PDFs reliably when a builder atomically replaces the output file.
- Debounce file-system event bursts and close a preview only after confirming that
  its PDF remains deleted.
- Modernize the development stack with TypeScript 6, ESLint flat configuration,
  Prettier 3, Mocha 11, the maintained VS Code test runner, and the maintained
  VSIX packager.
- Enable strict TypeScript checks and provide a single `npm run check` quality
  command.

## 1.4.0 (2026/08/31)

- Add SyncTeX-backed **Copy source** and **Go to source** actions for PDF text
  selections.
- Document the required LaTeX compiler setup and source-mapping limitations.

## 1.3.1 (2026/08/28)

- Reliably hide the task panel after a successful matching LaTeX build, even when
  VS Code does not expose the task terminal as the active terminal.

## 1.3.0 (2026/08/28)

- Hide the task terminal when a matching LaTeX build for an open PDF succeeds.
- Keep the terminal visible when the LaTeX build fails.
- Document the supported task format for single- and multi-document projects.

## 1.2.2 (2022/12/23)

- Fix about rendering Unicode characters

## 1.2.1 (2022/12/12)

- Update PDF.js to 3.1.81-legacy
- Restore scroll position during reload (#136)
- Run under remote development (#100)

### Thank you

- @kfigiela Run extension locally when using remote development #100
- @Daniel-Atanasov fix: Fix scroll location and flickering during reload #136

## 1.2.0 (2021/12/15)

- Allow pdf viewer to work in an untrusted workspace (#102)
- Bump version of PDF.js to Stable (v2.10.377) (#120)

### Bug fixes

- Support Unicode in PDF by passing the right cMapUrl to pdf.js (#116)
- Preserve the current page number and zoom level on reload (#121)

### Thank you

- @lramos15 Added settings about untrusted workspaces. #102
- @aifreedom Fixed bug about Unicode charactors. #116
- @simon446 Bump pdf.js version. #120
- @zamzterz Fixed to preserve page number and scale on reload. #121

## 1.1.0 (2020/07/13)

- The issue about extension view is resolved.
  - Remove message shown on loaded.
- Support default viewer settings
  - cursor (**hand** or tool)
  - scale (**auto**, page-actual, etc...)
  - sidebar (**hide** or show)
  - scrollMode (**vertical**, horizontal or wrapped)
  - spreadMode (**none**, odd or even)

## 1.0.0 (2020/06/18)

- [Change extension API](https://github.com/microsoft/vscode/issues/77131)
- Resolve known issues about showing pdf preview.
- Upgrade PDF.js to 2.4.456

## 0.6.0 (2020/04/10)

- Support auto reload (#52)
- Migrate vscode-extension packages

### Thank you

- @GeorchW Implemented auto-refresh ( #11 ) #52

## 0.5.0 (2019/02/25)

- Recovery for working even VSCode 1.31.x.
- Avoid nested `<iframe>`.

## 0.4.3 (2018/11/28)

- Recovery for working even VSCode 1.30.0.

## 0.4.2 (2018/11/28)

- Revive display state on load VSCode.
- [Event-Stream Package Security Update](https://code.visualstudio.com/blogs/2018/11/26/event-stream)

## 0.4.0 (2018/11/9)

- Migrate vscode internal api. Due to [Microsoft/vscode#62630](https://github.com/Microsoft/vscode/issues/62630)
- Upgrade PDF.js to 2.1.36

## 0.3.0 (2018/6/6)

- Upgrade PDF.js to 1.9.426 (#23)

### Thank you

- @Kampfgnom bump to pdf.js version #23

## 0.2.0 (2017/1/12)

- Fixed displaying on linux (#5)
- Be able to open PDF from context menu in explorer now (#6)

### Thank you

- @serl support for context menu in explorer #6

## 0.1.0 (2016/11/30)

- Add extension icon.
- Use all PDF.js [Pre-built](https://mozilla.github.io/pdf.js/getting_started/#download) files.

## 0.0.2 (2016/11/24)

- consistent file icon

## 0.0.1 (2016/10/25)

- Initial release.
