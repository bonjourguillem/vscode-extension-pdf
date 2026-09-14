import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';
import {
  resolveCompiledSource,
  CompiledSourceSelection,
} from '../../compiledSourceMap';
const hash = (value: string): string =>
  createHash('sha256').update(value).digest('hex');
suite('Compiler-recorded source attribution', () => {
  let root: string, pdf: string, source: string;
  let mapping: {
    version: number;
    root: string;
    pdfSha256: string;
    files: Record<string, { sha256: string }>;
    spans: {
      id: number;
      file: string;
      start: number;
      end: number;
      kind: string;
    }[];
    segments: number[][];
  };
  const selection: CompiledSourceSelection = {
    complete: true,
    marks: [{ page: 1, id: 'page3R_mc1' }],
  };
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'compiled-map-'));
    pdf = path.join(root, 'main.pdf');
    source = String.raw`\proofstep{Generated title}`;
    fs.writeFileSync(pdf, 'PDF fixture');
    fs.writeFileSync(path.join(root, 'main.tex'), source);
    mapping = {
      version: 1,
      root,
      pdfSha256: hash('PDF fixture'),
      files: { 'main.tex': { sha256: hash(source) } },
      spans: [
        {
          id: 1,
          file: 'main.tex',
          start: 0,
          end: source.length,
          kind: 'invocation',
        },
      ],
      segments: [[1, 1, 1]],
    };
  });
  teardown(() => fs.rmSync(root, { recursive: true, force: true }));
  const save = (): void =>
    fs.writeFileSync(
      pdf.replace('.pdf', '.pdfsource.json'),
      JSON.stringify(mapping),
    );
  test('resolves generated output without text matching', () => {
    save();
    assert.equal(
      resolveCompiledSource(pdf, [root], selection)?.[0].excerpt,
      source,
    );
  });
  test('accepts legacy PDF.js marked-content identifiers', () => {
    save();
    assert.equal(
      resolveCompiledSource(pdf, [root], {
        complete: true,
        marks: [{ page: 1, id: 'page3R_mcid1' }],
      })?.[0].excerpt,
      source,
    );
  });
  test('rejects a map belonging to different PDF bytes', () => {
    save();
    fs.writeFileSync(pdf, 'Different PDF');
    assert.throws(
      () => resolveCompiledSource(pdf, [root], selection),
      /does not match/u,
    );
  });
  test('rejects changed styles even when their timestamps are preserved', () => {
    fs.writeFileSync(path.join(root, 'style.sty'), 'old');
    mapping.files['style.sty'] = { sha256: hash('old') };
    save();
    resolveCompiledSource(pdf, [root], selection);
    const stat = fs.statSync(path.join(root, 'style.sty'));
    fs.writeFileSync(path.join(root, 'style.sty'), 'new');
    fs.utimesSync(path.join(root, 'style.sty'), stat.atime, stat.mtime);
    assert.throws(
      () => resolveCompiledSource(pdf, [root], selection),
      /inputs changed/u,
    );
  });
  test('rejects a dependency outside the project', () => {
    mapping.files['../outside.tex'] = { sha256: hash('') };
    save();
    assert.throws(() => resolveCompiledSource(pdf, [root], selection));
  });
  test('rejects duplicate marks and invalid offsets', () => {
    mapping.segments.push([1, 1, 1]);
    save();
    assert.throws(
      () => resolveCompiledSource(pdf, [root], selection),
      /Invalid compiled PDF mark/u,
    );
    mapping.segments.pop();
    mapping.spans[0].start = -1;
    save();
    assert.throws(
      () => resolveCompiledSource(pdf, [root], selection),
      /Invalid compiled source span/u,
    );
  });
  test('incomplete and untracked selections retain the existing fallback', () => {
    save();
    assert.equal(
      resolveCompiledSource(pdf, [root], { ...selection, complete: false }),
      undefined,
    );
    assert.equal(
      resolveCompiledSource(pdf, [root], {
        complete: true,
        marks: [{ page: 1, id: 'unknown' }],
      }),
      undefined,
    );
  });
});
