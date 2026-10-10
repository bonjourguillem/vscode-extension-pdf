// Compiles src/test/fixtures/display-delimiters.tex with LuaLaTeX, once with the
// default Computer Modern fonts and once with unicode-math, and records the text
// that the bundled PDF.js extracts from each display. Requires lualatex.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const fixtures = new URL('../src/test/fixtures/', import.meta.url);
const specimen = readFileSync(new URL('display-delimiters.tex', fixtures), 'utf8');
const sources = [...specimen.matchAll(/\\\[\n([\s\S]*?)\n\\\]/gu)].map((m) => m[1]);
const pdfjs = await import('../lib/build/pdf.mjs');
const fonts = {
  'computer-modern': specimen,
  'unicode-math': specimen.replace(
    '\\usepackage{amsmath}',
    '\\usepackage{amsmath}\n\\usepackage{unicode-math}',
  ),
};
const entries = [];
const directory = mkdtempSync(path.join(tmpdir(), 'display-delimiters-'));
try {
  for (const [font, document] of Object.entries(fonts)) {
    const input = path.join(directory, `${font}.tex`);
    writeFileSync(input, document);
    execFileSync('lualatex', ['-interaction=nonstopmode', '-halt-on-error', input], {
      cwd: directory,
      stdio: 'pipe',
    });
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(readFileSync(input.replace(/\.tex$/u, '.pdf'))),
      verbosity: 0,
    }).promise;
    if (pdf.numPages !== sources.length) {
      throw new Error(`Expected ${sources.length} pages for ${font}; got ${pdf.numPages}.`);
    }
    for (let page = 1; page <= pdf.numPages; page += 1) {
      const content = await (await pdf.getPage(page)).getTextContent({
        includeMarkedContent: true,
        disableNormalization: true,
      });
      const selected = content.items
        .filter((item) => item.str)
        .map((item) => item.str)
        .join('')
        .replace(/\s*\d+\s*$/u, '');
      entries.push({ font, source: sources[page - 1], selected });
    }
    await pdf.destroy();
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
writeFileSync(
  new URL('display-delimiters.json', fixtures),
  `${JSON.stringify(entries, null, 2)}\n`,
);
console.log(`${entries.length} display selections`);
