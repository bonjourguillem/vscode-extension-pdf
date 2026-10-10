import * as fs from 'fs';
import * as path from 'path';
import { resolveSynctexSourcePath } from './sourcePathResolver';
import { findSourceBlocks, SourceBlock } from './sourceStructure';
import { displayPathFor } from './synctex';
import { readSynctex, SYNCTEX_UNIT, synctexPathForPdf } from './synctexIndex';

const BLOCK_SOURCE_EXTENSIONS = new Set(['.tex', '.ltx', '.tikz']);
const RECT_PADDING = 2;
const MAX_BODY_SEARCH_DEPTH = 6;
/** The largest statement box offered, as a fraction of the page body. */
const MAX_STATEMENT_HEIGHT = 0.5;
/** How far into the side margins block content may reach, in points. */
const MARGIN_TOLERANCE = 24;

/** A region in PDF points, measured from the page's top-left corner like
 * SyncTeX coordinates and selection probes.
 */
export interface PdfRect {
  page: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PdfSourceBlock extends SourceBlock {
  filePath: string;
  displayPath: string;
  /** One region per page the block appears on, in page order. */
  rects: PdfRect[];
}

interface Extent {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface LocatedBlock {
  block: PdfSourceBlock;
  extents: Map<number, Extent>;
}

interface InputBlocks {
  byLine: Map<number, LocatedBlock[]>;
}

interface PointRecord {
  input: number;
  line: number;
  extent: Extent;
}

interface Container {
  vertical: boolean;
  input: number;
  line: number;
  extent: Extent;
  height: number;
  depth: number;
  points: PointRecord[];
  /** Source line span of the glyph records inside, per block source input. */
  spans: Map<number, [number, number]>;
}

const boxRecord =
  /^([[(vh])(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(-?\d+):(-?\d+),(-?\d+),(-?\d+)/u;
const pointRecord =
  /^([xkg$r])(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/u;

const round = (value: number): number => Math.round(value * 100) / 100;

function union(left: Extent | undefined, right: Extent): Extent {
  return left
    ? {
        left: Math.min(left.left, right.left),
        top: Math.min(left.top, right.top),
        right: Math.max(left.right, right.right),
        bottom: Math.max(left.bottom, right.bottom),
      }
    : { ...right };
}

/** LaTeX ships each page as header, body, and footer boxes, and SyncTeX
 * attributes the header and footer to whatever body line triggered the page
 * break. The body box has the same position and size on most pages; find it
 * so content outside it is not mistaken for part of a block.
 */
function findBodyBox(
  lines: readonly string[],
  xOffset: number,
  yOffset: number,
): { extent: Extent; pages: Set<number> } | undefined {
  const pagesByKey = new Map<string, Set<number>>();
  const geometry = new Map<string, Extent>();
  let page: number | undefined;
  let depth = 0;
  let candidates: { key: string; height: number }[] = [];
  const finishPage = (): void => {
    if (page === undefined) return;
    const tallest = Math.max(0, ...candidates.map((value) => value.height));
    for (const candidate of candidates) {
      if (candidate.height < tallest / 2) continue;
      const pages = pagesByKey.get(candidate.key) ?? new Set<number>();
      pages.add(page);
      pagesByKey.set(candidate.key, pages);
    }
    candidates = [];
  };
  for (const line of lines) {
    const first = line[0];
    if (first === '{') {
      finishPage();
      page = Number(line.slice(1));
      depth = 0;
    } else if (first === '}') {
      finishPage();
      page = undefined;
    } else if (page !== undefined && (first === '[' || first === '(')) {
      const match = boxRecord.exec(line);
      if (match && first === '[' && depth <= MAX_BODY_SEARCH_DEPTH) {
        const left = Number(match[4]) / SYNCTEX_UNIT + xOffset;
        const top = Number(match[5]) / SYNCTEX_UNIT + yOffset;
        const width = Number(match[6]) / SYNCTEX_UNIT;
        const height = Number(match[7]) / SYNCTEX_UNIT;
        const boxDepth = Number(match[8]) / SYNCTEX_UNIT;
        if (width > 0 && height > 0) {
          const key = [left, top, width, height]
            .map((value) => value.toFixed(1))
            .join(',');
          geometry.set(key, {
            left,
            top,
            right: left + width,
            bottom: top + height + boxDepth,
          });
          candidates.push({ key, height });
        }
      }
      depth += 1;
    } else if (first === ']' || first === ')') {
      depth -= 1;
    }
  }
  finishPage();
  let best: { extent: Extent; pages: Set<number> } | undefined;
  for (const [key, pages] of pagesByKey) {
    const extent = geometry.get(key);
    if (
      extent &&
      (!best ||
        pages.size > best.pages.size ||
        (pages.size === best.pages.size &&
          extent.bottom - extent.top < best.extent.bottom - best.extent.top))
    ) {
      best = { extent, pages };
    }
  }
  return best;
}

/** Locate every source block of the LaTeX files behind a PDF on its pages.
 * Uses the SyncTeX boxes and glyph records attributed to each block's lines.
 * A box counts only when everything inside it comes from the block, because
 * TeX attributes the end of the preceding paragraph to a block's first line.
 */
export function locatePdfSourceBlocks(
  pdfPath: string,
  allowedRoots: readonly string[],
): PdfSourceBlock[] {
  const synctexPath = synctexPathForPdf(pdfPath);
  if (!synctexPath || allowedRoots.length === 0) return [];
  const realRoots = allowedRoots.map((root) => {
    try {
      return fs.realpathSync(root);
    } catch {
      return path.resolve(root);
    }
  });
  const lines = readSynctex(synctexPath).split(/\r?\n/u);
  let xOffset = 0;
  let yOffset = 0;
  for (const line of lines) {
    const offset = /^(X|Y) Offset:(-?\d+)$/u.exec(line);
    if (offset && offset[1] === 'X') xOffset = Number(offset[2]) / SYNCTEX_UNIT;
    if (offset && offset[1] === 'Y') yOffset = Number(offset[2]) / SYNCTEX_UNIT;
    if (line.startsWith('{')) break;
  }
  const body = findBodyBox(lines, xOffset, yOffset);

  const inputNames = new Map<number, string>();
  const inputs = new Map<number, InputBlocks | null>();
  const sources = new Map<string, InputBlocks>();
  const located: LocatedBlock[] = [];
  const inputBlocks = (input: number): InputBlocks | null => {
    const known = inputs.get(input);
    if (known !== undefined) return known;
    let result: InputBlocks | null = null;
    const name = inputNames.get(input);
    const filePath =
      name && BLOCK_SOURCE_EXTENSIONS.has(path.extname(name).toLowerCase())
        ? resolveSynctexSourcePath(name, pdfPath, realRoots)
        : undefined;
    if (filePath) {
      result = sources.get(filePath) ?? null;
      if (!result) {
        try {
          const source = fs.readFileSync(filePath, 'utf8');
          const displayPath = displayPathFor(filePath, realRoots);
          const byLine = new Map<number, LocatedBlock[]>();
          for (const block of findSourceBlocks(source)) {
            const entry: LocatedBlock = {
              block: { ...block, filePath, displayPath, rects: [] },
              extents: new Map(),
            };
            located.push(entry);
            for (let line = block.startLine; line <= block.endLine; line += 1) {
              const list = byLine.get(line) ?? [];
              list.push(entry);
              byLine.set(line, list);
            }
          }
          result = { byLine };
          sources.set(filePath, result);
        } catch {
          result = null;
        }
      }
    }
    inputs.set(input, result);
    return result;
  };
  const blocksAt = (input: number, line: number): LocatedBlock[] =>
    inputBlocks(input)?.byLine.get(line) ?? [];

  let page: number | undefined;
  /** The line being read when the page was shipped out. */
  let shipout: { input: number; line: number } | undefined;
  const stack: Container[] = [];
  // Points must lie in the page body; boxes must fit inside it without
  // filling it, so the page-level boxes around a block are not used.
  const add = (entry: LocatedBlock, extent: Extent, box = false): void => {
    if (page === undefined) return;
    if (body?.pages.has(page)) {
      const { left, top, right, bottom } = body.extent;
      const x = (extent.left + extent.right) / 2;
      const y = (extent.top + extent.bottom) / 2;
      if (
        x < left - MARGIN_TOLERANCE ||
        x > right + MARGIN_TOLERANCE ||
        y < top - 1 ||
        y > bottom + 1 ||
        (box &&
          (extent.top < top - 2 ||
            extent.bottom > bottom + 2 ||
            (extent.right - extent.left) * (extent.bottom - extent.top) >
              0.9 * (right - left) * (bottom - top)))
      )
        return;
    }
    entry.extents.set(page, union(entry.extents.get(page), extent));
  };
  const within = (
    span: [number, number] | undefined,
    block: SourceBlock,
  ): boolean =>
    !span || (block.startLine <= span[0] && span[1] <= block.endLine);
  const finish = (container: Container): void => {
    for (const point of container.points) {
      for (const entry of blocksAt(point.input, point.line)) {
        if (within(container.spans.get(point.input), entry.block)) {
          add(entry, point.extent);
        }
      }
    }
    const { extent } = container;
    // Page-level boxes are credited to the shipout line and, on a page
    // without text, contain no glyphs.
    if (
      stack.length > 0 &&
      extent.right > extent.left &&
      extent.bottom > extent.top
    ) {
      if (container.spans.size === 0) {
        // An empty box, such as a TikZ picture without text, is packaged
        // at the block's closing line. Its first line may also carry the
        // box ending the preceding paragraph.
        for (const entry of blocksAt(container.input, container.line)) {
          if (entry.block.startLine !== container.line)
            add(entry, extent, true);
        }
      } else if (container.spans.size === 1) {
        const [[input, span]] = [...container.spans];
        for (const entry of blocksAt(input, span[0])) {
          if (within(span, entry.block)) add(entry, extent, true);
        }
      }
    }
    const parent = stack[stack.length - 1];
    if (!parent) return;
    for (const [input, [first, last]] of container.spans) {
      const span = parent.spans.get(input);
      parent.spans.set(
        input,
        span
          ? [Math.min(span[0], first), Math.max(span[1], last)]
          : [first, last],
      );
    }
  };
  const containerFor = (match: RegExpExecArray): Container => {
    const x = Number(match[4]) / SYNCTEX_UNIT + xOffset;
    const y = Number(match[5]) / SYNCTEX_UNIT + yOffset;
    const width = Number(match[6]) / SYNCTEX_UNIT;
    const height = Number(match[7]) / SYNCTEX_UNIT;
    const depth = Number(match[8]) / SYNCTEX_UNIT;
    // SyncTeX places vertical boxes at their top-left corner and horizontal
    // boxes at their baseline.
    const vertical = match[1] === '[' || match[1] === 'v';
    const top = vertical ? y : y - height;
    return {
      vertical,
      input: Number(match[2]),
      line: Number(match[3]),
      extent: {
        left: Math.min(x, x + width),
        top,
        right: Math.max(x, x + width),
        bottom: vertical ? y + height + depth : y + depth,
      },
      height,
      depth,
      points: [],
      spans: new Map(),
    };
  };

  for (const line of lines) {
    const first = line[0];
    if (first === 'I' && line.startsWith('Input:')) {
      const input = /^Input:(\d+):(.*)$/u.exec(line);
      if (input) {
        inputNames.set(Number(input[1]), input[2]);
        inputs.delete(Number(input[1]));
      }
    } else if (first === '{') {
      page = Number(line.slice(1));
      shipout = undefined;
      stack.length = 0;
    } else if (first === '}') {
      page = undefined;
      stack.length = 0;
    } else if (page === undefined) {
      continue;
    } else if (first === '[' || first === '(') {
      const match = boxRecord.exec(line);
      if (!match) continue;
      const container = containerFor(match);
      if (stack.length === 0 && !shipout) {
        shipout = { input: container.input, line: container.line };
      }
      stack.push(container);
    } else if (first === ']' || first === ')') {
      const container = stack.pop();
      if (container) finish(container);
    } else if (first === 'v' || first === 'h') {
      const match = boxRecord.exec(line);
      if (match) finish(containerFor(match));
    } else {
      const match = pointRecord.exec(line);
      const parent = stack[stack.length - 1];
      if (!match || !parent) continue;
      const input = Number(match[2]);
      const sourceLine = Number(match[3]);
      if (!inputBlocks(input)) continue;
      // Nodes recreated while the page is shipped out carry the line being
      // read at that moment, often the end of a display or of a breakable
      // box, and appear all over the page. Keep them only in boxes that
      // were themselves made on that line, such as a display ending there.
      if (
        shipout?.input === input &&
        shipout.line === sourceLine &&
        (parent.input !== input || parent.line !== sourceLine)
      ) {
        continue;
      }
      // Glue is often credited to the line where its list was packaged.
      if (match[1] === 'x') {
        const span = parent.spans.get(input);
        parent.spans.set(
          input,
          span
            ? [Math.min(span[0], sourceLine), Math.max(span[1], sourceLine)]
            : [sourceLine, sourceLine],
        );
      }
      const x = Number(match[4]) / SYNCTEX_UNIT + xOffset;
      const y = Number(match[5]) / SYNCTEX_UNIT + yOffset;
      const width = match[6] ? Number(match[6]) / SYNCTEX_UNIT : 0;
      let extent: Extent | undefined;
      if (match[1] === 'r') {
        const height = Number(match[7] ?? 0) / SYNCTEX_UNIT;
        const depth = Number(match[8] ?? 0) / SYNCTEX_UNIT;
        extent = {
          left: x,
          top: y - height,
          right: x + width,
          bottom: y + depth,
        };
      } else if (!parent.vertical) {
        // Glyph, glue, kern, and math records are points on the baseline of
        // their line. Points between the lines of a vertical list carry no
        // useful extent.
        extent = {
          left: Math.min(x, x + width),
          top: y - parent.height,
          right: Math.max(x, x + width),
          bottom: y + parent.depth,
        };
      }
      if (extent && blocksAt(input, sourceLine).length > 0) {
        parent.points.push({ input, line: sourceLine, extent });
      }
    }
  }

  const result: PdfSourceBlock[] = [];
  for (const { block, extents } of located) {
    block.rects = [...extents]
      .sort(([left], [right]) => left - right)
      .map(([pageNumber, extent]) => ({
        page: pageNumber,
        left: round(extent.left - RECT_PADDING),
        top: round(extent.top - RECT_PADDING),
        right: round(extent.right + RECT_PADDING),
        bottom: round(extent.bottom + RECT_PADDING),
      }));
    if (block.rects.length === 0) continue;
    // A statement box holding a long solution or proof is not a block.
    if (
      block.kind === 'statement' &&
      (block.rects.length > 1 ||
        (body &&
          block.rects[0].bottom - block.rects[0].top >
            MAX_STATEMENT_HEIGHT * (body.extent.bottom - body.extent.top)))
    ) {
      continue;
    }
    result.push(block);
  }
  return result;
}
