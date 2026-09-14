# PDF.js and LaTeX `animate` support

The viewer supports interactive PDFs produced by LaTeX's `animate` package. The
implementation was validated with PDF.js 4.10.38 and an eight-frame TikZ
animation using `autoplay` and `loop`.

## How it works

`animate` does not embed a GIF. It writes each frame as PDF content and adds PDF
form fields, annotations, optional-content state, and JavaScript actions that
change the visible frame. PDF.js must therefore render annotations and run the
document's JavaScript in its scripting sandbox.

The runtime assets are:

- `lib/build/pdf.mjs`
- `lib/build/pdf.worker.mjs`
- `lib/build/pdf.sandbox.mjs`
- `lib/web/viewer.mjs`, `viewer.html`, and `viewer.css`
- the Fluent localization files under `lib/web/locale`

`src/pdfPreview.ts` converts those files to webview resource URIs, configures the
worker and sandbox bundle before PDF.js initializes, and allows the worker,
sandbox, fonts, and WebAssembly operations in the content security policy.

## Integration constraints

### Use PDF.js 4.10.38 or newer animation-capable code

PDF.js 3.1.81 rendered an `animate` document as a static first frame. PDF.js
4.10.38 was selected because it is the final 4.x release, works with the existing
viewer integration, and was directly verified to advance all eight frames. A
future major-version update should be treated as a viewer migration, not a simple
file replacement.

### Preload the worker module in VS Code webviews

An ordinary browser can create a module worker from the served PDF.js files. A VS
Code webview has a `vscode-webview:` document origin while extension resources use
the `https://file+.vscode-resource.vscode-cdn.net` resource origin. PDF.js's
cross-origin module-worker wrapper stalled in that environment before requesting
the PDF.

Load `pdf.worker.mjs` as a module in the webview document before `viewer.mjs`.
This exposes `globalThis.pdfjsWorker.WorkerMessageHandler`, causing PDF.js to use
its supported main-thread worker fallback. Do not remove that script merely
because the ordinary browser test still passes without it; the native VS Code
smoke test is what detects this failure.

### Configure PDF.js before its native initial open

The default PDF URL and the worker, sandbox, font, CMap, cursor, sidebar, scroll,
spread, and zoom options are set during `webviewerloaded`. Let PDF.js perform its
native initial document open. The `animate` page-open JavaScript is tied to that
lifecycle.

Custom view restoration must wait for `documentinit`, `pagesPromise`, and the next
paint. PDF.js can perform a second initial-view pass for mixed-size documents;
restoring earlier allows that pass to overwrite the saved page and zoom.

### Convert numeric zoom settings

The extension documents numeric zoom values as scale factors: `1.0` means 100%
and `1.25` means 125%. PDF.js 4's viewer interprets numeric strings as percentages,
so passing `1.0` directly produces a 1% page. Convert configured scale factors to
percentage strings before setting `defaultZoomValue`.

Saved view state from older releases can also contain 1-based numeric values.
`lib/main.js` migrates positive numeric values up to 10 by multiplying them by
100 before restoration. New PDF.js percentage values and named modes such as
`page-width` pass through unchanged.

### Accept both marked-content ID formats

PDF.js 3 exposed marked-content elements as `_mcidN`; PDF.js 4 uses `_mcN`.
Compiled source tracking accepts both forms. Text-selection tests must target leaf
spans with `.textLayer span:not(.markedContent)` because the wrapper
`span.markedContent` deliberately has zero height.

## Regression tests

Run the ordinary browser integration test with an installed Chromium binary:

```sh
BROWSER_EXECUTABLE='/path/to/chrome' npm run test:webview
```

The test compiles a real `animate`/TikZ fixture twice with `pdflatex`, opens it in
the shipped viewer, samples visible annotation IDs, and requires more than one
frame state. Annotation visibility is a more precise signal than screenshot hashes,
which can change while a static page is still settling.

Also run the native VS Code smoke test:

```sh
VSCODE_EXECUTABLE_PATH='/path/to/Code' \
BROWSER_EXECUTABLE='/path/to/chrome' \
npm run test:native-webview
```

The native test verifies that PDF loading completes under the actual VS Code
webview resource scheme and that source-copy behavior still works. Run
`npm run test:tracking` as well; it protects the PDF.js 3/4 marked-content ID
compatibility used by compiler-recorded source attribution.

When upgrading PDF.js again, copy a matched `build/` and `web/` distribution,
retain the module loading order, run all three tests above, and inspect the VSIX
file list to confirm the worker, sandbox, viewer, localization, CMap, and standard
font assets are packaged.
