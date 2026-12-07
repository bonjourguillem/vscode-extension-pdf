#!/usr/bin/env node
// Compiles the real LaTeX block-coverage stress-test fixture across all
// installed TeX engines (pdfLaTeX, XeLaTeX, LuaLaTeX) and asserts:
//   1. 100% visible body line coverage by Shift-mode blocks (catches missed
//      math-only bullets, dropped wrapped tail lines, etc.).
//   2. Zero degenerate/out-of-page rects, zero footnote stretch, and zero
//      non-nested sibling block overlaps.
//   3. Presence of every expected block type (and absence of `\qed`).
//   4. Cross-engine parity across pdfLaTeX, XeLaTeX, and LuaLaTeX.
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { auditPdfBlocks } = require('./audit-pdf-blocks.cjs');

const FIXTURE_PATH = path.resolve(
  __dirname,
  '../src/test/fixtures/block-coverage.tex',
);
const TEXBIN = '/Library/TeX/texbin';

function findEngine(name) {
  const macPath = path.join(TEXBIN, name);
  if (fs.existsSync(macPath)) return macPath;
  try {
    return execFileSync('which', [name], { encoding: 'utf8' }).trim();
  } catch {
    return undefined;
  }
}

function compileFixture(enginePath, engineName, workDir) {
  const dir = path.join(workDir, engineName);
  fs.mkdirSync(dir, { recursive: true });
  const texPath = path.join(dir, 'block-coverage.tex');
  fs.copyFileSync(FIXTURE_PATH, texPath);
  const args = [
    '-synctex=1',
    '-interaction=nonstopmode',
    '-halt-on-error',
    `-output-directory=${dir}`,
    texPath,
  ];
  // Two passes settle references/figures if any.
  for (let pass = 0; pass < 2; pass += 1) {
    execFileSync(enginePath, args, {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    });
  }
  const pdfPath = path.join(dir, 'block-coverage.pdf');
  assert.ok(
    fs.existsSync(pdfPath),
    `${engineName} did not produce ${pdfPath}`,
  );
  return { dir, texPath, pdfPath };
}

function lineOf(source, needle) {
  const lines = source.split(/\r?\n/u);
  const index = lines.findIndex((line) => line.includes(needle));
  assert.ok(index >= 0, `Fixture is missing expected line containing: ${needle}`);
  return index + 1;
}

function blockSignature(blocks) {
  return blocks
    .map((block) => `${block.kind}:${block.name}:${block.startLine}-${block.endLine}`)
    .sort();
}

async function run() {
  const requested = process.argv.includes('--engines')
    ? process.argv[process.argv.indexOf('--engines') + 1].split(',')
    : ['pdflatex', 'xelatex', 'lualatex'];
  const engines = requested
    .map((name) => ({ name, executable: findEngine(name) }))
    .filter((entry) => entry.executable);

  if (engines.length === 0) {
    console.error(
      `No TeX engine found (checked: ${requested.join(', ')}). Install TeX Live / MacTeX to run test:blocks.`,
    );
    process.exit(1);
  }

  const source = fs.readFileSync(FIXTURE_PATH, 'utf8');
  const expectedNeedles = [
    { label: 'section heading', needle: '\\section{Block Coverage Stress Test}', kind: 'heading', name: 'section' },
    { label: 'subsection heading', needle: '\\subsection{Math-only items', kind: 'heading', name: 'subsection' },
    { label: 'paragraph before itemize', needle: 'Another, more formal argument', kind: 'paragraph', name: 'paragraph' },
    { label: 'math-only bullet M_i', needle: '$M_i\\left(\\left\\langle M_i \\right\\rangle\\right) = 1$', kind: 'paragraph', name: 'item' },
    { label: 'math-only bullet alpha=beta', needle: '$\\alpha = \\beta$', kind: 'paragraph', name: 'item' },
    { label: 'paren inline-math bullet', needle: '\\(\\emptyset\\)', kind: 'paragraph', name: 'item' },
    { label: 'numeric bullet 42', needle: '\\item 42.', kind: 'paragraph', name: 'item' },
    { label: 'sum math-only bullet', needle: '\\sum_{i=1}^n x_i = \\sum_{i=1}^n y_i', kind: 'paragraph', name: 'item' },
    { label: 'wrapping prose bullet before end{itemize}', needle: 'deliberately wraps onto a second line', kind: 'paragraph', name: 'item' },
    { label: 'math-only enumerate item', needle: '$P + \\mathcal{O} = \\mathcal{O} + P = P$', kind: 'paragraph', name: 'item' },
    { label: 'standalone inline-math paragraph', needle: '$A = B$.', kind: 'paragraph', name: 'paragraph' },
    { label: 'paragraph with footnote + display', needle: 'Consider a paragraph with a footnote', kind: 'paragraph', name: 'paragraph' },
    { label: 'display \\[...\\]', needle: 'C(f) \\leq s(f)', kind: 'display', name: '\\[' },
    { label: 'equation environment', needle: 'V - E + F = 2.', kind: 'display', name: 'equation' },
    { label: 'align* environment', needle: 'a + b &= c', kind: 'display', name: 'align*' },
    { label: 'theorem statement', needle: 'Every finite planar graph', kind: 'statement', name: 'theorem' },
    { label: 'parag statement', needle: '\\begin{parag}{Definition: Reduction}', kind: 'statement', name: 'parag' },
    { label: 'subparag statement', needle: '\\begin{subparag}{Intuition}', kind: 'statement', name: 'subparag' },
    { label: 'headed definition statement', needle: '\\textbf{Definition 1 (Secrecy).}', kind: 'statement', name: 'definition' },
    { label: 'paragraph wrapping before center/tikz', needle: 'Define the partial assignment', kind: 'paragraph', name: 'paragraph' },
    { label: 'plain tikzpicture', needle: '\\node at (1,0.5) {Box};', kind: 'diagram', name: 'tikzpicture' },
    { label: 'resizebox-wrapped tikzpicture', needle: '\\node at (1.5,0.5) {Scaled};', kind: 'diagram', name: 'tikzpicture' },
    { label: 'tabular table', needle: 'Input & Output', kind: 'table', name: 'tabular' },
    { label: 'figure caption', needle: '\\caption{A small truth table caption.}', kind: 'paragraph', name: 'caption' },
    { label: 'verbatim listing', needle: 'Path(u, v, k):', kind: 'listing', name: 'verbatim' },
    { label: 'custom single-line block macro', needle: '\\cvheading{Selected Experience}', kind: 'macro', name: 'cvheading' },
    { label: 'custom multi-line block macro', needle: '\\cventry{Co-Founder, in charge of IT and web}', kind: 'macro', name: 'cventry' },
    { label: 'item ending with custom inline macro line', needle: '\\extlink{live-race}', kind: 'paragraph', name: 'item' },
  ];
  const qedLine = lineOf(source, '\\qed');
  const footnoteLine = lineOf(source, 'Consider a paragraph with a footnote');

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-block-test-'));
  const signatures = new Map();

  try {
    for (const { name, executable } of engines) {
      const { dir, pdfPath } = compileFixture(executable, name, workDir);
      const report = await auditPdfBlocks(pdfPath, {
        roots: [dir],
        ignoreFootnotes: true,
      });
      console.log(
        `[${name}] ${report.blockCount} blocks | ${report.coveredBodyLines}/${report.totalBodyLines} body lines covered | ${report.uncoveredLines.length} uncovered | ${report.geometryAnomalies.length} geometry anomalies | ${report.siblingOverlaps.length} sibling overlaps`,
      );

      // 1. Every visible body line must be covered by a Shift-mode block.
      assert.strictEqual(
        report.uncoveredLines.length,
        0,
        `${name} left ${report.uncoveredLines.length} uncovered body lines:\n${report.uncoveredLines
          .map((item) => `  p.${item.page} y=${item.y} [${item.category}]: ${item.text}`)
          .join('\n')}`,
      );

      // 2. Zero degenerate or out-of-page rects, zero non-nested sibling overlaps.
      assert.strictEqual(
        report.geometryAnomalies.length,
        0,
        `${name} produced geometry anomalies: ${JSON.stringify(report.geometryAnomalies, null, 2)}`,
      );
      assert.strictEqual(
        report.siblingOverlaps.length,
        0,
        `${name} produced non-nested sibling overlaps: ${JSON.stringify(report.siblingOverlaps, null, 2)}`,
      );

      // 3. Every expected block is found and placed on the page.
      for (const expected of expectedNeedles) {
        const targetLine = lineOf(source, expected.needle);
        const match = report.blocks.find(
          (block) =>
            block.kind === expected.kind &&
            block.name === expected.name &&
            block.startLine <= targetLine &&
            targetLine <= block.endLine &&
            block.rects.length > 0,
        );
        assert.ok(
          match,
          `${name} did not place expected block "${expected.label}" (${expected.kind}:${expected.name} covering line ${targetLine})`,
        );
      }

      // 4. Standalone `\qed` must never become a block.
      const qedBlock = report.blocks.find(
        (block) => block.startLine === qedLine && block.endLine === qedLine,
      );
      assert.strictEqual(
        qedBlock,
        undefined,
        `${name} unexpectedly emitted a block for \\qed: ${JSON.stringify(qedBlock)}`,
      );

      // 5. Footnote paragraph must not stretch down into the bottom footnote region.
      const footnoteBlock = report.blocks.find(
        (block) =>
          block.kind === 'paragraph' &&
          block.name === 'paragraph' &&
          block.startLine <= footnoteLine &&
          footnoteLine <= block.endLine,
      );
      assert.ok(footnoteBlock, `${name} missing footnote-bearing paragraph block`);
      const footnoteHeight = footnoteBlock.rects.reduce(
        (sum, rect) => sum + (rect.bottom - rect.top),
        0,
      );
      assert.ok(
        footnoteHeight < 140,
        `${name} stretched footnote-bearing paragraph to ${footnoteHeight.toFixed(1)}pt (likely swallowed the bottom footnote)`,
      );

      signatures.set(name, blockSignature(report.blocks));
    }

    // 6. Cross-engine parity: every engine must detect the exact same block set.
    const [baselineEngine, ...others] = [...signatures.keys()];
    const baseline = signatures.get(baselineEngine);
    for (const other of others) {
      assert.deepStrictEqual(
        signatures.get(other),
        baseline,
        `Block inventory mismatch between ${baselineEngine} and ${other}`,
      );
    }

    console.log(
      `\nPASS: All ${engines.length} engines (${engines.map((e) => e.name).join(', ')}) achieved 100% body line coverage, 0 geometry anomalies, 0 sibling overlaps, and identical block inventories.`,
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
