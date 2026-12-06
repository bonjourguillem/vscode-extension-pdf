#!/usr/bin/env node
// Audits Shift-mode block outlines (`locatePdfSourceBlocks`) against every
// visible text line extracted by the shipped PDF.js library. Catches missed
// bullet points, dropped wrapped tail lines, degenerate/out-of-bounds rects,
// and non-nested sibling block overlaps on any compiled LaTeX PDF.
const fs = require('fs');
const path = require('path');
global.DOMMatrix ??= class {};
global.Path2D ??= class {};
const { locatePdfSourceBlocks } = require('../out/src/pdfSourceBlocks.js');

function groupVisualLines(items, pageHeight, headerMargin, footerMargin) {
  const lines = [];
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;
    const x = item.transform[4];
    const y = pageHeight - item.transform[5];
    const width = item.width > 0 ? item.width : 4;
    const height = Math.abs(item.transform[3]) || item.height || 8;
    if (y < headerMargin || y > pageHeight - footerMargin) continue;
    let line = lines.find((candidate) => Math.abs(candidate.y - y) < 4);
    if (!line) {
      line = {
        y,
        left: x,
        right: x + width,
        top: y - height,
        bottom: y + 2,
        fontSize: height,
        items: [{ x, str: item.str }],
      };
      lines.push(line);
    } else {
      line.left = Math.min(line.left, x);
      line.right = Math.max(line.right, x + width);
      line.top = Math.min(line.top, y - height);
      line.bottom = Math.max(line.bottom, y + 2);
      line.fontSize = Math.max(line.fontSize, height);
      line.items.push({ x, str: item.str });
    }
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items
      .map((entry) => entry.str)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
  }
  lines.sort((a, b) => a.y - b.y || a.left - b.left);
  return lines;
}

function classifyUncoveredLine(line, pageHeight) {
  const text = line.text;
  if (
    !text ||
    !text.replace(/[\s\u0000-\u001f\uE000-\uF8FF]/gu, '') ||
    /^(?:□|\u25a1|\u220e|\d+(?:\.\d+)*|[ivxlcdm]+)$/iu.test(text) ||
    /(?:\.\s*){4,}/u.test(text)
  ) {
    return 'toc-or-chrome';
  }
  if (
    line.y > pageHeight * 0.78 &&
    line.fontSize <= 9.5 &&
    /^\d+\s+\S/u.test(text)
  ) {
    return 'footnote';
  }
  if (/^(?:[•◦▪‣–—-]|\d+\.|\([a-z0-9]+\))\s/u.test(text)) {
    return 'bullet-or-list-item';
  }
  if (/[=<>≤≥∈∉⊆⊂→⇒⇔∑∏∫√⊗†⟨⟩〈〉∣]/u.test(text)) {
    return 'math-or-formula';
  }
  return 'prose-or-tail';
}

function isLineCovered(line, rects) {
  const lineHeight = Math.max(1, line.bottom - line.top);
  return rects.some((rect) => {
    const hOverlap = Math.min(line.right, rect.right) - Math.max(line.left, rect.left);
    const vOverlap = Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top);
    return hOverlap > 0 && vOverlap >= 0.3 * lineHeight;
  });
}

async function auditPdfBlocks(pdfPath, options = {}) {
  const resolvedPdf = path.resolve(pdfPath);
  const roots = (options.roots || [path.dirname(resolvedPdf)]).map((root) =>
    path.resolve(root),
  );
  const headerMargin = options.headerMargin ?? 62;
  const footerMargin = options.footerMargin ?? 62;
  const maxPages = options.maxPages ?? Infinity;
  const startPage = options.startPage ?? 1;

  const blocks = locatePdfSourceBlocks(resolvedPdf, roots);
  const rectsByPage = new Map();
  const geometryAnomalies = [];

  for (const block of blocks) {
    for (const rect of block.rects) {
      if (
        !Number.isFinite(rect.left) ||
        !Number.isFinite(rect.top) ||
        !Number.isFinite(rect.right) ||
        !Number.isFinite(rect.bottom) ||
        rect.right <= rect.left ||
        rect.bottom <= rect.top
      ) {
        geometryAnomalies.push({
          type: 'degenerate-rect',
          page: rect.page,
          block: `${block.kind}:${block.name}@${block.displayPath}:${block.startLine}-${block.endLine}`,
          rect,
        });
        continue;
      }
      const list = rectsByPage.get(rect.page) || [];
      list.push({ ...rect, block });
      rectsByPage.set(rect.page, list);
    }
  }

  const siblingOverlaps = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const a = blocks[i];
    for (let j = i + 1; j < blocks.length; j += 1) {
      const b = blocks[j];
      if (a.filePath !== b.filePath) continue;
      if (
        (a.startOffset <= b.startOffset && b.endOffset <= a.endOffset) ||
        (b.startOffset <= a.startOffset && a.endOffset <= b.endOffset)
      ) {
        continue;
      }
      for (const ra of a.rects) {
        for (const rb of b.rects) {
          if (ra.page !== rb.page) continue;
          const vOverlap =
            Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          const hOverlap =
            Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          if (vOverlap > 8 && hOverlap > 20) {
            siblingOverlaps.push({
              page: ra.page,
              a: `${a.kind}:${a.name}@${a.displayPath}:${a.startLine}-${a.endLine}`,
              b: `${b.kind}:${b.name}@${b.displayPath}:${b.startLine}-${b.endLine}`,
              vOverlap: Math.round(vOverlap * 100) / 100,
              hOverlap: Math.round(hOverlap * 100) / 100,
            });
          }
        }
      }
    }
  }

  const pdfjs = await import('../lib/build/pdf.mjs');
  const document = await pdfjs.getDocument({
    data: new Uint8Array(fs.readFileSync(resolvedPdf)),
    disableFontFace: true,
    verbosity: 0,
  }).promise;

  const uncoveredLines = [];
  const ignoredLines = [];
  let totalBodyLines = 0;
  let coveredBodyLines = 0;

  try {
    const endPage = Math.min(document.numPages, maxPages);
    for (let pageNumber = startPage; pageNumber <= endPage; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const [, , pageWidth, pageHeight] = page.view;
      const rects = rectsByPage.get(pageNumber) || [];

      for (const rect of rects) {
        if (
          rect.left < -30 ||
          rect.right > pageWidth + 30 ||
          rect.top < -10 ||
          rect.bottom > pageHeight + 10
        ) {
          geometryAnomalies.push({
            type: 'out-of-page-rect',
            page: pageNumber,
            block: `${rect.block.kind}:${rect.block.name}@${rect.block.displayPath}:${rect.block.startLine}-${rect.block.endLine}`,
            rect: {
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
            },
          });
        }
      }

      const content = await page.getTextContent();
      const visualLines = groupVisualLines(
        content.items,
        pageHeight,
        headerMargin,
        footerMargin,
      );

      for (const line of visualLines) {
        if (isLineCovered(line, rects)) {
          totalBodyLines += 1;
          coveredBodyLines += 1;
          continue;
        }
        const category = classifyUncoveredLine(line, pageHeight);
        if (category === 'toc-or-chrome') {
          ignoredLines.push({
            page: pageNumber,
            y: Math.round(line.y),
            category,
            text: line.text.slice(0, 120),
          });
          continue;
        }
        if (category === 'footnote' && options.ignoreFootnotes !== false) {
          ignoredLines.push({
            page: pageNumber,
            y: Math.round(line.y),
            category,
            text: line.text.slice(0, 120),
          });
          continue;
        }
        totalBodyLines += 1;
        uncoveredLines.push({
          page: pageNumber,
          y: Math.round(line.y),
          left: Math.round(line.left),
          right: Math.round(line.right),
          top: Math.round(line.top),
          bottom: Math.round(line.bottom),
          category,
          text: line.text.slice(0, 120),
        });
      }
      page.cleanup();
    }
  } finally {
    await document.destroy();
  }

  const byCategory = {};
  for (const item of uncoveredLines) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
  }

  return {
    pdf: resolvedPdf,
    roots,
    blockCount: blocks.length,
    blocks,
    totalBodyLines,
    coveredBodyLines,
    coverageRatio:
      totalBodyLines > 0
        ? Math.round((coveredBodyLines / totalBodyLines) * 10000) / 10000
        : 1,
    uncoveredByCategory: byCategory,
    uncoveredLines,
    ignoredLines,
    geometryAnomalies,
    siblingOverlaps,
  };
}

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function hasFlag(name) {
  return process.argv.includes(name);
}

async function main() {
  const pdf = argument('--pdf');
  const config = argument('--config');
  if (!pdf && !config) {
    console.error(
      'Usage: node scripts/audit-pdf-blocks.cjs --pdf <file.pdf> [--root <dir>] [--start-page N] [--max-pages N] [--max-uncovered N] [--strict] [--output report.json]',
    );
    console.error(
      '   or: node scripts/audit-pdf-blocks.cjs --config <corpus.json> [--max-uncovered N] [--strict] [--output report.json]',
    );
    process.exit(2);
  }
  const targets = [];
  if (pdf) {
    targets.push({
      name: path.basename(pdf),
      pdf: path.resolve(pdf),
      roots: [path.resolve(argument('--root', path.dirname(pdf)))],
    });
  } else {
    const { readCorpusConfig } = require('./corpus-files.cjs');
    const parsed = readCorpusConfig(config);
    for (const entry of parsed.documents) {
      targets.push({
        name: entry.name,
        pdf: entry.pdf,
        roots: entry.roots || [path.dirname(entry.pdf)],
      });
    }
  }

  const strict = hasFlag('--strict');
  const maxUncovered = argument('--max-uncovered');
  const threshold =
    maxUncovered !== undefined
      ? Number(maxUncovered)
      : strict
        ? 0
        : Infinity;
  const startPage = Number(argument('--start-page', 1));
  const maxPages = Number(argument('--max-pages', Infinity));
  const headerMargin = Number(argument('--header-margin', 62));
  const footerMargin = Number(argument('--footer-margin', 62));
  const output = argument('--output');
  const reports = [];
  let failed = false;

  for (const target of targets) {
    const result = await auditPdfBlocks(target.pdf, {
      roots: target.roots,
      startPage,
      maxPages,
      headerMargin,
      footerMargin,
      ignoreFootnotes: !hasFlag('--include-footnotes'),
    });
    const pct = (result.coverageRatio * 100).toFixed(2);
    console.log(
      `\n[${target.name}] ${result.blockCount} blocks | ${result.coveredBodyLines}/${result.totalBodyLines} body lines covered (${pct}%) | ${result.uncoveredLines.length} uncovered | ${result.geometryAnomalies.length} geometry anomalies | ${result.siblingOverlaps.length} sibling overlaps`,
    );
    if (result.uncoveredLines.length > 0) {
      console.log('  Uncovered by category:', result.uncoveredByCategory);
      for (const item of result.uncoveredLines.slice(0, 40)) {
        console.log(
          `    p.${item.page} y=${item.y} [${item.category}]: ${item.text}`,
        );
      }
      if (result.uncoveredLines.length > 40) {
        console.log(
          `    ... and ${result.uncoveredLines.length - 40} more uncovered lines`,
        );
      }
    }
    if (result.geometryAnomalies.length > 0) {
      console.log('  Geometry anomalies:');
      for (const anomaly of result.geometryAnomalies.slice(0, 20)) {
        console.log(
          `    p.${anomaly.page} [${anomaly.type}] ${anomaly.block}`,
        );
      }
    }
    if (
      result.uncoveredLines.length > threshold ||
      (strict && result.geometryAnomalies.length > 0)
    ) {
      failed = true;
    }
    reports.push({
      name: target.name,
      ...result,
      blocks: undefined,
    });
  }

  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(
      output,
      JSON.stringify(
        { generatedAt: new Date().toISOString(), documents: reports },
        null,
        2,
      ),
    );
    console.log(`\nWrote block audit report to ${output}`);
  }
  if (failed) {
    process.exitCode = 1;
  }
}

module.exports = { auditPdfBlocks, groupVisualLines, classifyUncoveredLine };

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
