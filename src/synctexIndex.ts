import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import type { PdfSourceProbe } from './synctex';

export const SYNCTEX_UNIT = 65_781.76;
const MAX_COMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const MAX_QUERY_RESULTS = 12;
const MAX_CACHED_INDEXES = 4;

interface ContainerGeometry {
  height: number;
}

interface SynctexElement {
  input: string;
  line: number;
  page: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface IndexedSynctexLocation {
  input: string;
  line: number;
  column: number;
}

export interface SynctexIndex {
  elementsByPage: ReadonlyMap<number, readonly SynctexElement[]>;
}

interface CachedIndex {
  modifiedAt: number;
  size: number;
  index: SynctexIndex;
}

const indexCache = new Map<string, CachedIndex>();

export function readSynctex(pathname: string): string {
  const stats = fs.statSync(pathname);
  if (stats.size > MAX_COMPRESSED_BYTES) {
    throw new Error(`SyncTeX data is too large to parse safely: ${pathname}`);
  }
  const data = fs.readFileSync(pathname);
  const content = pathname.endsWith('.gz') ? zlib.gunzipSync(data) : data;
  if (content.byteLength > MAX_UNCOMPRESSED_BYTES) {
    throw new Error(
      `Expanded SyncTeX data is too large to parse safely: ${pathname}`,
    );
  }
  // Input records do not declare their filename encoding. Preserve every byte
  // so source-path resolution can try UTF-8 and common legacy encodings without
  // irreversible replacement characters.
  return content.toString('latin1');
}

export function parseSynctexIndex(content: string): SynctexIndex {
  const inputs = new Map<number, string>();
  const elementsByPage = new Map<number, SynctexElement[]>();
  const containers: ContainerGeometry[] = [];
  let page: number | undefined;
  let xOffset = 0;
  let yOffset = 0;

  for (const line of content.split(/\r?\n/u)) {
    const input = /^Input:(\d+):(.*)$/u.exec(line);
    if (input) {
      inputs.set(Number(input[1]), input[2]);
      continue;
    }

    const offset = /^(X|Y) Offset:(-?\d+)$/u.exec(line);
    if (offset) {
      if (offset[1] === 'X') {
        xOffset = Number(offset[2]) / SYNCTEX_UNIT;
      } else {
        yOffset = Number(offset[2]) / SYNCTEX_UNIT;
      }
      continue;
    }

    const openedPage = /^\{(\d+)$/u.exec(line);
    if (openedPage) {
      page = Number(openedPage[1]);
      containers.length = 0;
      continue;
    }
    if (/^\}\d*$/u.test(line)) {
      page = undefined;
      containers.length = 0;
      continue;
    }

    const container =
      /^[[(](\d+),(\d+):(-?\d+),(-?\d+):(-?\d+),(-?\d+),(-?\d+)/u.exec(line);
    if (container) {
      containers.push({ height: Number(container[6]) / SYNCTEX_UNIT });
      continue;
    }
    if (line === ']' || line === ')') {
      containers.pop();
      continue;
    }

    const element = /^(.)(\d+),(\d+):(-?\d+),(-?\d+)(?::(-?\d+))?/u.exec(line);
    const parent = containers[containers.length - 1];
    if (!element || page === undefined || !parent) {
      continue;
    }

    const type = element[1];
    // Kern and rule nodes often inherit a later environment-closing line and
    // are a common source of wildly incorrect inverse-search candidates.
    if (type === 'k' || type === 'r') {
      continue;
    }
    const inputPath = inputs.get(Number(element[2]));
    const sourceLine = Number(element[3]);
    if (!inputPath || !Number.isFinite(sourceLine) || sourceLine <= 0) {
      continue;
    }

    const left = Number(element[4]) / SYNCTEX_UNIT + xOffset;
    const bottom = Number(element[5]) / SYNCTEX_UNIT + yOffset;
    const width = element[6] ? Number(element[6]) / SYNCTEX_UNIT : 0;
    const pageElements = elementsByPage.get(page) ?? [];
    pageElements.push({
      input: inputPath,
      line: sourceLine,
      page,
      left: Math.min(left, left + width),
      right: Math.max(left, left + width),
      top: bottom - Math.abs(parent.height),
      bottom,
    });
    elementsByPage.set(page, pageElements);
  }

  return { elementsByPage };
}

export function loadSynctexIndex(synctexPath: string): SynctexIndex {
  const realPath = fs.realpathSync(synctexPath);
  const stats = fs.statSync(realPath);
  const cached = indexCache.get(realPath);
  if (
    cached &&
    cached.modifiedAt === stats.mtimeMs &&
    cached.size === stats.size
  ) {
    indexCache.delete(realPath);
    indexCache.set(realPath, cached);
    return cached.index;
  }

  const index = parseSynctexIndex(readSynctex(realPath));
  indexCache.set(realPath, {
    modifiedAt: stats.mtimeMs,
    size: stats.size,
    index,
  });
  while (indexCache.size > MAX_CACHED_INDEXES) {
    const oldest = indexCache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    indexCache.delete(oldest);
  }
  return index;
}

function distanceToRange(value: number, start: number, end: number): number {
  if (value < start) {
    return start - value;
  }
  if (value > end) {
    return value - end;
  }
  return 0;
}

function distanceToElement(
  element: SynctexElement,
  x: number,
  y: number,
): number {
  const dx = distanceToRange(x, element.left, element.right);
  const dy = distanceToRange(y, element.top, element.bottom);
  return Math.hypot(dx, dy);
}

function distanceFromCenter(
  element: SynctexElement,
  x: number,
  y: number,
): number {
  return Math.hypot(
    (element.left + element.right) / 2 - x,
    (element.top + element.bottom) / 2 - y,
  );
}

export function querySynctexIndex(
  index: SynctexIndex,
  probe: PdfSourceProbe,
): IndexedSynctexLocation[] {
  const elements = index.elementsByPage.get(probe.page) ?? [];
  const ranked = elements
    .map((element) => ({
      element,
      edgeDistance: distanceToElement(element, probe.x, probe.y),
      centerDistance: distanceFromCenter(element, probe.x, probe.y),
    }))
    .sort((left, right) => {
      return (
        left.edgeDistance - right.edgeDistance ||
        left.centerDistance - right.centerDistance
      );
    });

  const locations: IndexedSynctexLocation[] = [];
  const seen = new Set<string>();
  for (const candidate of ranked) {
    const key = `${candidate.element.input}\u0000${candidate.element.line}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    locations.push({
      input: candidate.element.input,
      line: candidate.element.line,
      column: -1,
    });
    if (locations.length >= MAX_QUERY_RESULTS) {
      break;
    }
  }
  return locations;
}

export function synctexPathForPdf(pdfPath: string): string | undefined {
  const outputWithoutExtension = pdfPath.slice(
    0,
    -path.extname(pdfPath).length,
  );
  return [
    `${outputWithoutExtension}.synctex.gz`,
    `${outputWithoutExtension}.synctex`,
  ].find((candidate) => fs.existsSync(candidate));
}
