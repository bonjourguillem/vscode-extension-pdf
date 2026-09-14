import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { isInsideRoot } from './sourcePathResolver';
import type { SourceReference } from './synctex';

export interface CompiledSourceSelection {
  complete: boolean;
  marks: { page: number; id: string }[];
}
interface Span {
  id: number;
  file: string;
  start: number;
  end: number;
  kind: 'invocation' | 'argument' | 'diagram-label';
  parent?: number;
}
interface Mapping {
  version: number;
  root: string;
  pdfSha256: string;
  files: Record<string, { sha256: string }>;
  spans: Span[];
  segments: [number, number, number][];
}
interface LoadedMap {
  stamp: string;
  mapping: Mapping;
  spans: Map<number, Span>;
  segments: Map<string, number>;
}
const cache = new Map<string, LoadedMap>();
const sha = (data: Buffer): string =>
  createHash('sha256').update(data).digest('hex');
const stamp = (file: string): string => {
  const s = fs.statSync(file);
  return `${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
};

/** Compiler-recorded attribution: no interpretation of macro bodies, generated
 * labels, or selected PDF text. Partial selections return their attributed span.
 * Invalid/stale maps fail closed; incomplete tracking uses the legacy resolver.
 */
export function resolveCompiledSource(
  pdf: string,
  roots: readonly string[],
  selection: CompiledSourceSelection | undefined,
): SourceReference[] | undefined {
  const mapPath = pdf.replace(/\.pdf$/iu, '.pdfsource.json');
  if (!fs.existsSync(mapPath)) return undefined;
  if (
    selection &&
    (!Array.isArray(selection.marks) || selection.marks.length > 4096)
  )
    throw new Error('Tracked selection is too large.');
  const current = `${stamp(pdf)}:${stamp(mapPath)}`;
  let loaded = cache.get(pdf);
  if (loaded?.stamp !== current) {
    if (fs.statSync(mapPath).size > 32 * 1024 * 1024)
      throw new Error('Source map exceeds the size limit.');
    const mapping = JSON.parse(fs.readFileSync(mapPath, 'utf8')) as Mapping;
    if (
      mapping.version !== 1 ||
      !Array.isArray(mapping.spans) ||
      !Array.isArray(mapping.segments) ||
      !mapping.files ||
      typeof mapping.root !== 'string'
    )
      throw new Error('Unsupported compiled source map.');
    if (sha(fs.readFileSync(pdf)) !== mapping.pdfSha256)
      throw new Error(
        'Compiled source map does not match this PDF. Rebuild the tracked document.',
      );
    const spans = new Map<number, Span>();
    for (const span of mapping.spans) {
      if (
        !Number.isSafeInteger(span.id) ||
        spans.has(span.id) ||
        typeof span.file !== 'string' ||
        !Number.isSafeInteger(span.start) ||
        !Number.isSafeInteger(span.end) ||
        span.start < 0 ||
        span.end <= span.start
      )
        throw new Error('Invalid compiled source span.');
      spans.set(span.id, span);
    }
    const segments = new Map<string, number>();
    for (const [page, id, span] of mapping.segments) {
      const key = `${page}:${id}`;
      if (
        !Number.isSafeInteger(page) ||
        page < 1 ||
        !Number.isSafeInteger(id) ||
        id < 1 ||
        !spans.has(span) ||
        segments.has(key)
      )
        throw new Error('Invalid compiled PDF mark.');
      segments.set(key, span);
    }
    loaded = { stamp: current, mapping, spans, segments };
    cache.set(pdf, loaded);
    if (cache.size > 4) cache.delete(cache.keys().next().value!);
  }
  const { mapping, spans, segments } = loaded;
  const realRoots = roots.map((root) => fs.realpathSync(root));
  const root = fs.realpathSync(mapping.root);
  if (!realRoots.some((allowed) => isInsideRoot(root, allowed)))
    throw new Error('Compiled source project is outside the open workspace.');
  // Hash saved inputs, including styles, on every lookup. This deliberately also
  // detects timestamp-preserving edits. Benchmark this complete validation path.
  const sources = new Map<string, string>();
  if (Object.keys(mapping.files).length > 2048)
    throw new Error('Too many compiled source dependencies.');
  for (const [relative, expected] of Object.entries(mapping.files)) {
    const file = fs.realpathSync(path.resolve(root, relative));
    if (
      !isInsideRoot(file, root) ||
      !realRoots.some((allowed) => isInsideRoot(file, allowed))
    )
      throw new Error(
        'Compiled source dependency is outside the open workspace.',
      );
    const data = fs.readFileSync(file);
    if (sha(data) !== expected.sha256)
      throw new Error(
        'Compiled source inputs changed. Rebuild the tracked document before copying.',
      );
    sources.set(relative, data.toString('utf8'));
  }
  if (!selection?.complete || !selection.marks?.length) return undefined;
  const selected = new Map<number, Span>();
  for (const mark of selection.marks) {
    // PDF.js 3 used `_mcidN`; PDF.js 4 shortens the same DOM identifier to
    // `_mcN`. Accept both so saved maps and either viewer generation resolve.
    const match =
      typeof mark.id === 'string' && /_mc(?:id)?(\d+)$/u.exec(mark.id);
    const id = match && segments.get(`${mark.page}:${match[1]}`);
    if (!id) return undefined;
    selected.set(id, spans.get(id)!);
  }
  // A generated prefix plus its argument resolves to their containing invocation.
  // Reordered or repeated arguments retain their own original spans.
  const result = [...selected.values()].filter(
    (span) =>
      ![...selected.values()].some(
        (other) =>
          other.id !== span.id &&
          other.file === span.file &&
          other.start <= span.start &&
          other.end >= span.end,
      ),
  );
  result.sort((a, b) => a.file.localeCompare(b.file) || a.start - b.start);
  return result.map((span) => {
    const source = sources.get(span.file);
    if (source === undefined || span.end > source.length)
      throw new Error('Compiled source span is out of bounds.');
    const first = source.slice(0, span.start).split('\n');
    const last = source.slice(0, span.end).split('\n');
    return {
      matchKind: 'tracked',
      filePath: path.resolve(root, span.file),
      displayPath: span.file,
      startLine: first.length,
      startColumn: first[first.length - 1].length,
      endLine: last.length,
      endColumn: last[last.length - 1].length,
      excerpt: source.slice(span.start, span.end),
    };
  });
}
