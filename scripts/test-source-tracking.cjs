#!/usr/bin/env node
'use strict';
const assert = require('assert/strict'),
  fs = require('fs'),
  path = require('path'),
  os = require('os');
const { instrument } = require('./source-tracking/instrument.cjs');
const { inspect } = require('./source-tracking/inspect.cjs');
const { resolveCompiledSource } = require('../out/src/compiledSourceMap.js');
const args = process.argv.slice(2),
  at = args.indexOf('--pdf');
let pdf;
if (at < 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-tracking-fixture-'));
  fs.cpSync(
    path.join(__dirname, '../src/test/fixtures/source-tracking'),
    root,
    { recursive: true },
  );
  const config = JSON.parse(
    fs.readFileSync(path.join(root, 'config.json'), 'utf8'),
  );
  const result = require('./source-tracking/build.cjs').build({
    root,
    config,
    output: path.join(root, 'main.pdf'),
  });
  pdf = path.join(root, 'main.pdf');
  console.log(
    'Compiled fixture: ' +
      pdf +
      ' (' +
      result.compileMs.toFixed(0) +
      ' ms including initial font cache setup)',
  );
} else pdf = args[at + 1];
const map = JSON.parse(
  fs.readFileSync(pdf.replace(/\.pdf$/, '.pdfsource.json'), 'utf8'),
);
const source = fs.readFileSync(path.join(map.root, 'main.tex'), 'utf8');
const byId = new Map(map.spans.map((s) => [s.id, s]));
const routes = new Map(map.segments.map(([p, id, s]) => [`${p}:${id}`, s]));
(async () => {
  const pages = await inspect(pdf);
  const groups = new Map();
  for (const runs of pages)
    for (const run of runs) {
      if (!run.id) continue;
      const match = run.id.match(/_mc(?:id)?(\d+)$/);
      assert.ok(match, 'PDF.js mark has a recognized content identifier');
      const id = routes.get(`${run.page}:${match[1]}`);
      assert.ok(id, 'every compiler mark has a source route');
      const group = groups.get(id) || { text: '', marks: [] };
      group.text += run.text;
      group.marks.push({ page: run.page, id: run.id });
      groups.set(id, group);
    }
  let assertions = 0;
  for (const [id, group] of groups) {
    if (!group.text.trim()) continue;
    const span = byId.get(id);
    const refs = resolveCompiledSource(pdf, [map.root], {
      complete: true,
      marks: group.marks,
    });
    assert.equal(refs.length, 1);
    assert.equal(refs[0].matchKind, 'tracked');
    assert.equal(
      refs[0].excerpt,
      fs
        .readFileSync(path.join(map.root, span.file), 'utf8')
        .slice(span.start, span.end),
    );
    assertions++;
  }
  const found = (text) =>
    [...groups].find(([, g]) =>
      g.text.replace(/\s/g, '').includes(text.replace(/\s/g, '')),
    );
  const generated = found('(vii)');
  assert.ok(generated, 'generated number was recorded');
  assert.equal(
    source.slice(byId.get(generated[0]).start, byId.get(generated[0]).end),
    String.raw`\proofstep{Generated seven}`,
  );
  for (const text of [
    'FIRST',
    'SECOND',
    'Repeated office efficient affinity',
    'Diagram',
    'Duplicate',
    'Edge',
  ])
    assert.ok(found(text), text);
  const duplicate = [...groups].filter(
    ([, g]) => g.text.trim() === 'Duplicate',
  );
  assert.equal(duplicate.length, 2);
  assert.notEqual(duplicate[0][0], duplicate[1][0]);
  for (const [visible, expected] of [
    ['FIRST', 'FIRST'],
    ['SECOND', 'SECOND'],
    [
      'Repeated office efficient affinity',
      'Repeated office efficient affinity',
    ],
    ['Diagram', 'Diagram $x^2$ label'],
    ['Edge', 'Edge $w(e)$'],
    ['(viii)', String.raw`\proofstep{Nested heading}`],
  ]) {
    const matched = found(visible);
    assert.ok(matched, visible);
    const span = byId.get(matched[0]);
    assert.equal(
      source.slice(span.start, span.end),
      expected,
      visible + ' must point to its independently expected source',
    );
  }
  assert.deepEqual(
    duplicate.map(([id]) => byId.get(id).start).sort((a, b) => a - b),
    [source.indexOf('{Duplicate}') + 1, source.lastIndexOf('{Duplicate}') + 1],
  );
  const heading = found('Generated seven');
  const refs = resolveCompiledSource(pdf, [map.root], {
    complete: true,
    marks: [...generated[1].marks, ...heading[1].marks],
  });
  assert.equal(refs.length, 1);
  assert.equal(refs[0].excerpt, String.raw`\proofstep{Generated seven}`);
  assert.equal(
    resolveCompiledSource(pdf, [map.root], {
      complete: false,
      marks: generated[1].marks,
    }),
    undefined,
  );
  assert.equal(
    resolveCompiledSource(pdf, [map.root], {
      complete: true,
      marks: [{ page: 1, id: 'page0_mcid999999' }],
    }),
    undefined,
  );
  assert.throws(() =>
    resolveCompiledSource(pdf, [os.tmpdir() + '/unrelated'], {
      complete: true,
      marks: generated[1].marks,
    }),
  );
  const filename = path.join(map.root, 'main.tex');
  try {
    fs.writeFileSync(filename, source + '% changed');
    assert.throws(
      () =>
        resolveCompiledSource(pdf, [map.root], {
          complete: true,
          marks: generated[1].marks,
        }),
      /inputs changed/,
    );
  } finally {
    fs.writeFileSync(filename, source);
  }
  for (const body of [
    String.raw`\proofstep Unbraced`,
    String.raw`\proofstep[optional]{Title}`,
    String.raw`\proofstep{\verb|bad|}`,
    String.raw`\catcode`,
  ]) {
    assert.throws(() => instrument('\\begin{document}' + body, 'test.tex', []));
  }
  const spans = [];
  const untouched = String.raw`\newcommand{\proofstep}[1]{#1}\begin{document}% \proofstep{ignored}
\proofstep{Actual}`;
  const transformed = instrument(untouched, 'test.tex', spans);
  assert.equal(spans.length, 2);
  assert.ok(transformed.text.includes('% \\proofstep{ignored}'));
  console.log(
    `PASS ${assertions} emitted source spans, generated counters, reordered/repeated arguments, ligatures, nested boxes, distinct diagram labels, containment, unsupported syntax, and stale-input rejection`,
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
