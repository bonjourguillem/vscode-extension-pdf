#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { performance } = require('perf_hooks');
const { instrument } = require('./instrument.cjs');
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
function inside(root, file) {
  const rel = path.relative(root, file);
  return (
    rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
  );
}
function buildUnlocked({
  root,
  entry = 'main.tex',
  output,
  tracked = true,
  config = {},
  workspace,
  engine = 'lualatex',
  passes,
  publish = true,
}) {
  root = fs.realpathSync(root);
  const input = path.resolve(root, entry);
  if (!inside(root, input) || !fs.existsSync(input))
    throw new Error('Entry must be an existing source inside the project');
  output = path.resolve(output || input.slice(0, -4) + '.pdf');
  if (!input.endsWith('.tex') || !output.endsWith('.pdf'))
    throw new Error('Expected a .tex entry and .pdf output');
  if (tracked && engine !== 'lualatex')
    throw new Error('Source tracking requires LuaLaTeX');
  workspace ||= path.join(
    root,
    '.pdf-source-build',
    entry.replace(/[^A-Za-z0-9_-]/g, '_'),
  );
  workspace = path.resolve(workspace);
  if (workspace === root || inside(workspace, root))
    throw new Error('Build workspace must not contain the source project');
  fs.mkdirSync(workspace, { recursive: true });
  const ownerFile = path.join(workspace, 'pdf-source-workspace.json');
  if (fs.existsSync(ownerFile)) {
    const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
    if (owner.root !== root)
      throw new Error('Build workspace belongs to another project');
    for (const name of fs.readdirSync(workspace)) {
      if (
        name === 'pdf-source-cache' ||
        name === 'pdf-source-workspace.json' ||
        /\.(?:aux|out|toc|fdb_latexmk)$/.test(name)
      )
        continue;
      fs.rmSync(path.join(workspace, name), { recursive: true, force: true });
    }
  } else if (
    fs.readdirSync(workspace).some((name) => name !== 'pdf-source-cache')
  )
    throw new Error('Refusing to overwrite an unowned build directory');
  fs.writeFileSync(ownerFile, JSON.stringify({ root }));
  for (const reserved of ['tracking.lua', 'pdfsourcetrack.sty'])
    if (fs.existsSync(path.join(root, reserved)))
      throw new Error('Reserved tracking filename exists: ' + reserved);
  const spans = [],
    sources = {},
    start = performance.now();
  const skip = /^(?:\.git|\.pdf-source-build|node_modules|pdf-source-cache)$/;
  const generated =
    /\.(?:aux|log|out|toc|fls|fdb_latexmk|synctex(?:\.gz)?|pdfsource\.json|pdfsource-segments\.json)$/;
  const pdfBase = path.relative(root, input).slice(0, -4);
  const copy = (directory, relative = '') => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const rel = path.join(relative, item.name),
        src = path.join(root, rel),
        dest = path.join(workspace, rel);
      if (
        src === output ||
        skip.test(item.name) ||
        generated.test(item.name) ||
        rel === pdfBase + '.pdf' ||
        item.name.endsWith('.vsix')
      )
        continue;
      if (item.isSymbolicLink())
        throw new Error(`Symlink build inputs are unsupported: ${rel}`);
      if (item.isDirectory()) {
        fs.mkdirSync(dest, { recursive: true });
        copy(src, rel);
      } else if (item.isFile()) {
        const data = fs.readFileSync(src);
        sources[rel] = { sha256: sha(data) };
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        let text =
          tracked && item.name.endsWith('.tex')
            ? instrument(data.toString('utf8'), rel, spans, config).text
            : data;
        if (src === input && engine === 'lualatex')
          text =
            '\\RequirePackage{luatex85}\\RequirePackage{pdftexcmds}\\makeatletter\\let\\pdfstrcmp\\pdf@strcmp\\makeatother' +
            text.toString();
        fs.writeFileSync(dest, text);
      }
    }
  };
  copy(root);
  if (tracked)
    for (const file of ['tracking.lua', 'pdfsourcetrack.sty'])
      fs.copyFileSync(path.join(__dirname, file), path.join(workspace, file));
  const stagedMs = performance.now() - start;
  // LuaTeX's restricted file IO needs a relative writable cache directory.
  const cache = path.join(workspace, 'pdf-source-cache');
  fs.mkdirSync(cache, { recursive: true });
  const texbin = fs.existsSync('/Library/TeX/texbin/latexmk')
    ? '/Library/TeX/texbin/'
    : '';
  const env = {
    ...process.env,
    TEXINPUTS: '.:..:',
    TEXMFCACHE: 'pdf-source-cache',
    SOURCE_DATE_EPOCH:
      process.env.SOURCE_DATE_EPOCH || String(Math.floor(Date.now() / 1000)),
    FORCE_SOURCE_DATE: '1',
  };
  const args = passes
    ? [
        '-interaction=nonstopmode',
        '-halt-on-error',
        '-file-line-error',
        '-synctex=1',
        '-recorder',
        path.relative(root, input),
      ]
    : [
        engine === 'pdflatex' ? '-pdf' : '-lualatex',
        '-g',
        '-interaction=nonstopmode',
        '-halt-on-error',
        '-file-line-error',
        '-synctex=1',
        path.relative(root, input),
      ];
  const compiler = texbin + (passes ? engine : 'latexmk');
  const compileStart = performance.now();
  for (let pass = 0; pass < (passes || 1); pass++) {
    const result = spawnSync(compiler, args, {
      cwd: workspace,
      env,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    fs.writeFileSync(
      path.join(workspace, 'tracking-build.log'),
      (result.stdout || '') + (result.stderr || ''),
    );
    if (result.status !== 0)
      throw new Error(
        `Build failed: ${path.join(workspace, 'tracking-build.log')}\n${(result.stdout || '').slice(-2500)}`,
      );
  }
  const compileMs = performance.now() - compileStart;
  const job = path.basename(input, '.tex');
  const pdfFile = path.join(workspace, job + '.pdf');
  const pdf = fs.readFileSync(pdfFile);
  let mapping;
  if (tracked) {
    const segments = JSON.parse(
      fs.readFileSync(
        path.join(workspace, job + '.pdfsource-segments.json'),
        'utf8',
      ),
    );
    // Only source files used by this build should invalidate a mapping. Recorder
    // inputs include transitive local styles/images as well as TeX source.
    const used = new Set(spans.map((s) => s.file));
    const fls = fs.readFileSync(path.join(workspace, job + '.fls'), 'utf8');
    for (const line of fls.split('\n'))
      if (line.startsWith('INPUT ')) {
        const absolute = path.resolve(workspace, line.slice(6));
        if (inside(workspace, absolute)) {
          const rel = path.relative(workspace, absolute);
          if (sources[rel]) used.add(rel);
        }
      }
    const dependencies = Object.fromEntries(
      Object.entries(sources).filter(([file]) => used.has(file)),
    );
    for (const [file, expected] of Object.entries(dependencies))
      if (sha(fs.readFileSync(path.join(root, file))) !== expected.sha256)
        throw new Error(`Source changed during build: ${file}`);
    mapping = {
      version: 1,
      sourceDateEpoch: Number(env.SOURCE_DATE_EPOCH),
      granularity: 'source-span',
      root: root,
      pdfSha256: sha(pdf),
      files: dependencies,
      spans: spans.filter((span) => span.end > span.start),
      segments,
    };
    fs.writeFileSync(
      path.join(workspace, job + '.pdfsource.json'),
      JSON.stringify(mapping),
    );
  }
  const synctexFile = path.join(workspace, job + '.synctex.gz');
  let synctex;
  if (fs.existsSync(synctexFile)) {
    const lines = zlib
      .gunzipSync(fs.readFileSync(synctexFile))
      .toString('utf8')
      .split('\n');
    synctex = zlib.gzipSync(
      lines
        .map((line) => {
          const m = /^(Input:\d+:)(.+)$/.exec(line);
          if (!m) return line;
          const file = path.resolve(workspace, m[2]);
          const rel = path.relative(workspace, file);
          if (inside(workspace, file) && sources[rel])
            return m[1] + path.join(root, rel);
          if (['tracking.lua', 'pdfsourcetrack.sty'].includes(rel))
            return m[1] + path.join(__dirname, rel);
          return line;
        })
        .join('\n'),
    );
  }
  if (publish) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    if (mapping)
      fs.writeFileSync(
        output.slice(0, -4) + '.pdfsource.json',
        JSON.stringify(mapping),
      );
    if (synctex) fs.writeFileSync(output.slice(0, -4) + '.synctex.gz', synctex);
    // Mixed selections still need the numbers TeX resolved for headings and
    // references. Publish label data from this same build, including child aux
    // files, without changing the authored project's own compilation state.
    const labelLines = [], seenAux = new Set();
    const collectLabels = (file) => {
      const real = fs.realpathSync(file);
      if (!inside(workspace, real) || seenAux.has(real)) return;
      seenAux.add(real);
      for (const line of fs.readFileSync(real, 'utf8').split('\n')) {
        if (/^\\newlabel\{/.test(line)) labelLines.push(line);
        const input = /^\\@input\{([^{}\\\r\n]+\.aux)\}\s*$/.exec(line);
        if (input) collectLabels(path.resolve(path.dirname(real), input[1]));
      }
    };
    collectLabels(path.join(workspace, job + '.aux'));
    fs.writeFileSync(output.slice(0, -4) + '.aux', labelLines.join('\n') + '\n');
    const recorder = path.join(workspace, job + '.fls');
    if (fs.existsSync(recorder)) {
      const remapped = fs
        .readFileSync(recorder, 'utf8')
        .split('\n')
        .map((line) => {
          if (!line.startsWith('INPUT ')) return line;
          const absolute = path.resolve(workspace, line.slice(6));
          const rel = path.relative(workspace, absolute);
          if (inside(workspace, absolute) && sources[rel])
            return 'INPUT ' + path.join(root, rel);
          if (['tracking.lua', 'pdfsourcetrack.sty'].includes(rel))
            return 'INPUT ' + path.join(__dirname, rel);
          return line;
        })
        .join('\n');
      fs.writeFileSync(output.slice(0, -4) + '.fls', remapped);
    }
    fs.writeFileSync(output + '.tmp', pdf);
    fs.renameSync(output + '.tmp', output);
  }
  return {
    workspace,
    pdf: pdfFile,
    mapping: tracked
      ? path.join(workspace, job + '.pdfsource.json')
      : undefined,
    stagedMs,
    compileMs,
    totalMs: performance.now() - start,
    pdfBytes: pdf.length,
    mapBytes: mapping ? Buffer.byteLength(JSON.stringify(mapping)) : 0,
    spans: spans.length,
    segments: mapping?.segments.length || 0,
  };
}
function build(options) {
  const root = fs.realpathSync(options.root);
  const workspace = path.resolve(
    options.workspace ||
      path.join(
        root,
        '.pdf-source-build',
        (options.entry || 'main.tex').replace(/[^A-Za-z0-9_-]/g, '_'),
      ),
  );
  if (
    workspace === root ||
    inside(workspace, root) ||
    (inside(root, workspace) &&
      !inside(path.join(root, '.pdf-source-build'), workspace))
  )
    throw new Error(
      'Use the reserved .pdf-source-build directory or an external build directory',
    );
  fs.mkdirSync(path.dirname(workspace), { recursive: true });
  const lock = workspace + '.lock';
  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error(
        'This tracked build is already running. If a previous build was interrupted, remove its .lock directory.',
      );
    throw error;
  }
  try {
    return buildUnlocked({ ...options, root, workspace });
  } finally {
    fs.rmdirSync(lock);
  }
}
module.exports = { build };
if (require.main === module) {
  const args = process.argv.slice(2),
    get = (key, fallback) => {
      const n = args.indexOf(key);
      return n < 0 ? fallback : args[n + 1];
    };
  try {
    const configFile = get('--config');
    const result = build({
      root: get('--root', process.cwd()),
      entry: get('--entry', 'main.tex'),
      output: get('--output'),
      workspace: get('--workspace'),
      tracked: !args.includes('--baseline'),
      config: configFile ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {},
      engine: get('--engine', 'lualatex'),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
