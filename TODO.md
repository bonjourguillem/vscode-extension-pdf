# Follow-up work

Version 1.5.0 fixes the reported matroid selections, clipboard focus, diagram
navigation, stale-PDF warnings, and view restoration. The whole-PDF audit also
keeps unresolved cases visible. Scanning every page does not mean every possible
selection has an exact, copyable source span.

## Start with the saved dataset

Run the frozen Algorithms II, Quantum Information Theory, and first-order logic
corpus before changing the matcher:

```sh
npm run test:corpus -- --config test-data/corpus-1.5.0/corpus.json --output reports/current.json --baseline reports/corpus-1.5.0.json
```

See `reports/corpus-1.5.0.json` for every unresolved selection, PDF coordinates,
source candidates, and heuristic category. See `docs/regression-testing.md` for
browser, native clipboard, and VS Code task tests. Dataset and report files are
local and excluded from Git and the VSIX.

## Remaining matching work

- Improve two-dimensional math selection mapping: fractions, stacked scripts,
  limits, matrices, and decorations often have a different PDF text order from
  their LaTeX source. Use geometry and independently compiled fixtures; never
  erase negations, bars, or literal operators merely to obtain an exact match.
- Resolve short selections and generated content where evidence supports it:
  one-character symbols, list and theorem counters, section numbers, references,
  headers, and footers. Distinguish generated output from literal source text.
- Extend explicit argument provenance to more custom macros and environments.
  Generated, duplicated, reordered, or conditional output still needs a stronger
  mapping model. Audit remaining ordinary-text cases before treating them as
  inherent limitations.
- Investigate remaining font-specific or missing PDF glyphs. A catalog of LaTeX
  symbols cannot recover a glyph absent from the extracted PDF text.
- Improve text selections crossing diagram layouts or multiple source files.
  Alt/Option-click already navigates to drawing environments without requiring
  selectable text; mixed selections need a clear source-range representation.
- When SyncTeX points only at an environment boundary and text cannot be
  verified, consider allowing explicitly approximate navigation to that boundary
  while keeping source copying blocked.

## Further integration coverage

- Run native clipboard and rebuild checks on Windows and Linux; this release's
  native integration was exercised on macOS.
- Consider ShellExecution tasks, more compiler wrappers, and external build
  integrations. Current automatic PDF reveal recognizes direct compiler process
  tasks, including the supplied workspace's main/current-document tasks.
- Freshness uses unsaved edits and recorded dependency timestamps. Preserved
  timestamps or PDF/SyncTeX files mixed between builds can evade that signal;
  stronger build provenance would require compiler-side integration.
- Keep measuring cold and warm lookup latency and cache use on larger documents.
  Preserve the bounded searches and ambiguity checks when expanding coverage.

Require each previously exact sample to keep the same file, source span, and
excerpt. Review intentional safety corrections individually when updating a
baseline; an unchanged success count is not sufficient evidence.
