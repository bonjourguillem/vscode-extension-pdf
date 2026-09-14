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

### Distinguish initial URL zoom from viewer scale

The extension documents numeric zoom values as scale factors: `1.0` means 100%
and `1.25` means 125%. PDF.js has two interfaces with different units:

- `defaultZoomValue` becomes a URL `zoom` parameter and uses percentages. Convert
  the extension's configured `1.25` to `125` when setting this option.
- `pdfViewer.currentScaleValue` uses scale factors in both PDF.js 3 and 4. Set it
  to `1.25` for 125%, and restore captured values unchanged. Named modes such as
  `page-width` also pass through unchanged.

Version 1.6.2 incorrectly multiplied saved numeric scales by 100 on restoration,
so refreshing at 125% produced 12,500%. Its regression test started with `125`
instead of `1.25`, which hid the error by testing an already extreme zoom.
Version 1.6.3 removes that conversion and asserts `currentScale` as well as the
stored scale value. Coverage includes 100%, 125%, 200%, and `page-width`.

If 1.6.2 has already persisted an extreme zoom, select the intended zoom once in
the toolbar. There is no reliable way to distinguish an accidentally multiplied
value from a deliberately selected high zoom based on the saved number alone.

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
