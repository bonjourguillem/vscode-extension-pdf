#!/usr/bin/env node
'use strict';
const fs = require('fs'),
  path = require('path'),
  { spawnSync } = require('child_process'),
  { performance } = require('perf_hooks');
const { inspect } = require('./source-tracking/inspect.cjs');
const { resolveCompiledSource } = require('../out/src/compiledSourceMap.js');
const args = process.argv.slice(2),
  get = (key, fallback) => {
    const i = args.indexOf(key);
    return i < 0 ? fallback : args[i + 1];
  };
const base = get('--baseline'),
  tracked = get('--tracked'),
  output = get('--output', 'benchmark-source-tracking.json');
if (!base || !tracked)
  throw new Error('Pass --baseline and --tracked build directories');
const epoch = String(
  JSON.parse(fs.readFileSync(path.join(tracked, 'main.pdfsource.json'), 'utf8'))
    .sourceDateEpoch || 1789344000,
);
const repeats = Number(get('--repeats', '5')),
  texbin = '/Library/TeX/texbin/';
const report = {
  date: new Date().toISOString(),
  repeats,
  engine: spawnSync(texbin + 'lualatex', ['--version'], {
    encoding: 'utf8',
  }).stdout.split('\n')[0],
  runs: { baseline: [], tracked: [] },
};
function run(directory, kind, warm = false) {
  const start = performance.now();
  const result = spawnSync(
    '/usr/bin/time',
    [
      '-l',
      texbin + 'lualatex',
      '-interaction=nonstopmode',
      '-halt-on-error',
      '-file-line-error',
      '-synctex=1',
      '-recorder',
      'main.tex',
    ],
    {
      cwd: directory,
      env: {
        ...process.env,
        TEXINPUTS: '.:..:',
        TEXMFCACHE: 'pdf-source-cache',
        SOURCE_DATE_EPOCH: epoch,
        FORCE_SOURCE_DATE: '1',
      },
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const wallMs = performance.now() - start;
  if (result.status !== 0)
    throw new Error(result.stdout.slice(-2000) + result.stderr);
  const maxRSS = Number(
    /(\d+)\s+maximum resident set size/.exec(result.stderr)?.[1],
  );
  if (!warm) report.runs[kind].push({ wallMs, maxRSS });
  console.log(
    `${warm ? 'warmup ' : ''}${kind}: ${wallMs.toFixed(1)} ms, RSS ${(maxRSS / 1024 / 1024).toFixed(1)} MiB`,
  );
}
const percentile = (values, p) =>
  [...values].sort((a, b) => a - b)[
    Math.min(values.length - 1, Math.floor(values.length * p))
  ];
(async () => {
  run(base, 'baseline', true);
  run(tracked, 'tracked', true);
  for (let i = 0; i < repeats; i++)
    for (const kind of i % 2
      ? ['tracked', 'baseline']
      : ['baseline', 'tracked'])
      run(kind === 'tracked' ? tracked : base, kind);
  const median = (kind) =>
    percentile(
      report.runs[kind].map((r) => r.wallMs),
      0.5,
    );
  report.compilation = {
    baselineMedianMs: median('baseline'),
    trackedMedianMs: median('tracked'),
    overheadPercent: 100 * (median('tracked') / median('baseline') - 1),
  };
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  const pdf = path.join(tracked, 'main.pdf'),
    mapPath = path.join(tracked, 'main.pdfsource.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  // Repeated deterministic recompilations must produce the PDF this map names.
  const sha = require('crypto')
    .createHash('sha256')
    .update(fs.readFileSync(pdf))
    .digest('hex');
  if (sha !== map.pdfSha256)
    throw new Error(
      'Repeated compile changed the PDF; source map no longer identifies these bytes',
    );
  const pages = await inspect(pdf),
    groups = new Map();
  let totalText = 0,
    trackedText = 0;
  for (const runs of pages)
    for (const run of runs) {
      totalText += run.text.replace(/\s/g, '').length;
      if (!run.id) continue;
      trackedText += run.text.replace(/\s/g, '').length;
      const key = `${run.page}:${run.id}`;
      if (!groups.has(key)) groups.set(key, { page: run.page, id: run.id });
    }
  const selections = [...groups.values()];
  const cold = performance.now();
  resolveCompiledSource(pdf, [map.root], {
    complete: true,
    marks: [selections[0]],
  });
  report.lookup = { coldMs: performance.now() - cold };
  const latencies = [];
  let resolved = 0;
  for (const mark of selections) {
    const t = performance.now();
    const refs = resolveCompiledSource(pdf, [map.root], {
      complete: true,
      marks: [mark],
    });
    latencies.push(performance.now() - t);
    if (refs?.length) resolved++;
    else throw new Error('Emitted mark failed to resolve');
  }
  Object.assign(report.lookup, {
    samples: latencies.length,
    resolved,
    medianMs: percentile(latencies, 0.5),
    p95Ms: percentile(latencies, 0.95),
    maxMs: Math.max(...latencies),
  });
  report.coverage = {
    pages: pages.length,
    trackedNonspaceCharacters: trackedText,
    totalNonspaceCharacters: totalText,
    trackingPercent: (100 * trackedText) / totalText,
    emittedMarks: selections.length,
  };
  report.storage = {
    baselinePdfBytes: fs.statSync(path.join(base, 'main.pdf')).size,
    trackedPdfBytes: fs.statSync(pdf).size,
    mapBytes: fs.statSync(mapPath).size,
  };
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
