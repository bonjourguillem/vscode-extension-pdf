import * as fs from 'fs';
import * as path from 'path';
import { loadProjectMacroPreamble } from './projectMacroPreamble';
import { resolveSynctexSourcePath } from './sourcePathResolver';
import {
  DEFAULT_BLOCK_MACROS,
  findSourceBlocks,
  SourceBlock,
} from './sourceStructure';
import { displayPathFor } from './synctex';
import { readSynctex, SYNCTEX_UNIT, synctexPathForPdf } from './synctexIndex';

const BLOCK_SOURCE_EXTENSIONS = new Set(['.tex', '.ltx', '.tikz']);
const RECT_PADDING = 2;
const MAX_BODY_SEARCH_DEPTH = 6;
/** The tallest statement box and paragraph offered, as a fraction of the
 * page body. Longer ones are not useful blocks to paste.
 */
const MAX_HEIGHT: Partial<Record<SourceBlock['kind'], number>> = {
  statement: 0.5,
  paragraph: 0.35,
};
/** Glyph counts are keyed by source file index and line. */
const LINE_KEY = 2 ** 21;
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
  sourceIndex: number;
  /** Vertically separated clusters of extents on each page. */
  extents: Map<number, Extent[]>;
}

interface PageLineBox {
  sourceIndex: number;
  line: number;
  extent: Extent;
}

interface InputBlocks {
  index: number;
  byLine: Map<number, LocatedBlock[]>;
  blankLines: Set<number>;
  /** Lines that end a paragraph without typesetting glyphs of their own
   * (blank lines, comments, `\label`, layout/list openers, and `\end{...}`
   * other than `\end{proof}`). SyncTeX credits wrapped tail lines to these
   * boundary lines.
   */
  glyphlessLines: Set<number>;
  /** List-environment openers (`\begin{itemize}`, `\begin{enumerate}`, etc.):
   * LaTeX defers breaking the preceding paragraph until the following `\item`,
   * so the last horizontal line of that paragraph may carry glyphs credited to
   * the line after the opener.
   */
  listOpenLines: Set<number>;
  envOpenLines: Set<number>;
}

const listOpenLine =
  /^\s*\\begin\s*\{(?:itemize|enumerate|description|trivlist|list)\*?\}(?:\s*\[[^\]\n]*\])?\s*(?:%.*)?$/u;
const glyphlessBoundaryLine =
  /^\s*(?:$|%|\\label\s*\{[^{}]*\}\s*(?:%.*)?$|\\end\s*\{(?!proof\})[A-Za-z@]+\*?\}\s*(?:%.*)?$|\\begin\s*\{(?:itemize|enumerate|description|center|flushleft|flushright|quote|quotation|trivlist|list)\*?\}(?:\s*\[[^\]\n]*\])?\s*(?:%.*)?$)/u;

interface PointRecord {
  blocks: LocatedBlock[];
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
  /** Glyph records inside, counted by source file and line. */
  glyphs: Map<number, number>;
  glyphCount: number;
  /** Fallback kern/glue records used when an engine (such as XeTeX on OpenType
   * prose) emits no `x` glyph records inside a horizontal box.
   */
  fallbackGlyphs: Map<number, number>;
  fallbackGlyphCount: number;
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

/** Maximum vertical gap (in points) merged into one extent band on a page. */
const BAND_MERGE_GAP = 14;

function addToBands(bands: Extent[], extent: Extent): void {
  let merged = { ...extent };
  let write = 0;
  for (let read = 0; read < bands.length; read += 1) {
    const band = bands[read];
    if (
      merged.top <= band.bottom + BAND_MERGE_GAP &&
      band.top <= merged.bottom + BAND_MERGE_GAP
    ) {
      merged = union(merged, band);
    } else {
      bands[write] = band;
      write += 1;
    }
  }
  bands.length = write;
  bands.push(merged);
}

interface SynctexEngineConventions {
  /** pdfTeX and XeTeX anchor vertical boxes (`[` / `v`) at their baseline
   * (`y - height` to `y + depth`), whereas LuaTeX anchors them at their
   * top-left corner (`y` to `y + height + depth`).
   */
  verticalBaseline: boolean;
  /** XeTeX omits `x` glyph records for OpenType text runs, emitting `k`/`g`
   * records instead while still emitting `x` for math symbols.
   */
  sparseGlyphRecords: boolean;
}

/** Detect the engine's SyncTeX vertical-box anchoring and glyph-record style
 * directly from the file geometry, without guessing from compiler names.
 */
function detectSynctexConventions(
  lines: readonly string[],
): SynctexEngineConventions {
  const vboxes: { y: number; height: number; depth: number }[] = [];
  const stack: { vertical: boolean; xCount: number; kgCount: number }[] = [];
  let page: number | undefined;
  let baselineVotes = 0;
  let topVotes = 0;
  let proseHboxesWithX = 0;
  let proseHboxesWithoutX = 0;
  const vote = (childY: number): void => {
    for (let index = vboxes.length - 1; index >= 0; index -= 1) {
      const vbox = vboxes[index];
      if (vbox.height <= 1) continue;
      if (childY < vbox.y - 1 && childY >= vbox.y - vbox.height - 2) {
        baselineVotes += 1;
        return;
      }
      if (
        childY > vbox.y + vbox.depth + 1 &&
        childY <= vbox.y + vbox.height + vbox.depth + 2
      ) {
        topVotes += 1;
        return;
      }
    }
  };
  for (const line of lines) {
    const first = line[0];
    if (first === '{') {
      page = Number(line.slice(1));
      vboxes.length = 0;
      stack.length = 0;
    } else if (first === '}') {
      page = undefined;
      vboxes.length = 0;
      stack.length = 0;
    } else if (page === undefined) {
      continue;
    } else if (first === '[' || first === '(') {
      const match = boxRecord.exec(line);
      if (!match) continue;
      const y = Number(match[5]) / SYNCTEX_UNIT;
      const height = Number(match[7]) / SYNCTEX_UNIT;
      const depth = Number(match[8]) / SYNCTEX_UNIT;
      if (first === '[') {
        vboxes.push({ y, height, depth });
        stack.push({ vertical: true, xCount: 0, kgCount: 0 });
      } else {
        if (baselineVotes + topVotes < 64) vote(y);
        stack.push({ vertical: false, xCount: 0, kgCount: 0 });
      }
    } else if (first === ']' || first === ')') {
      const closed = stack.pop();
      if (!closed) continue;
      if (closed.vertical) {
        vboxes.pop();
      } else if (closed.kgCount >= 3) {
        if (closed.xCount > 0) proseHboxesWithX += 1;
        else proseHboxesWithoutX += 1;
      }
    } else {
      const match = pointRecord.exec(line);
      if (match) {
        if (baselineVotes + topVotes < 64) {
          vote(Number(match[5]) / SYNCTEX_UNIT);
        }
        const top = stack[stack.length - 1];
        if (top && !top.vertical) {
          if (match[1] === 'x') top.xCount += 1;
          else if (match[1] === 'k' || match[1] === 'g') top.kgCount += 1;
        }
      }
    }
  }
  return {
    verticalBaseline: baselineVotes > topVotes,
    sparseGlyphRecords:
      proseHboxesWithoutX > 0 && proseHboxesWithoutX >= proseHboxesWithX,
  };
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
  verticalBaseline: boolean,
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
        const y = Number(match[5]) / SYNCTEX_UNIT + yOffset;
        const width = Number(match[6]) / SYNCTEX_UNIT;
        const height = Number(match[7]) / SYNCTEX_UNIT;
        const boxDepth = Number(match[8]) / SYNCTEX_UNIT;
        const top = verticalBaseline ? y - height : y;
        const bottom = verticalBaseline ? y + boxDepth : y + height + boxDepth;
        if (width > 0 && height > 0) {
          const key = [left, top, width, height]
            .map((value) => value.toFixed(1))
            .join(',');
          geometry.set(key, {
            left,
            top,
            right: left + width,
            bottom,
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
  const { verticalBaseline, sparseGlyphRecords } =
    detectSynctexConventions(lines);
  const body = findBodyBox(lines, xOffset, yOffset, verticalBaseline);

  const inputNames = new Map<number, string>();
  const inputs = new Map<number, InputBlocks | null>();
  const sources = new Map<string, InputBlocks>();
  const sourceList: InputBlocks[] = [];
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
          const blankLines = new Set<number>();
          const glyphlessLines = new Set<number>();
          const listOpenLines = new Set<number>();
          const envOpenLines = new Set<number>();
          const sourceLines = source.split(/\r?\n/u);
          for (let line = 1; line <= sourceLines.length; line += 1) {
            const text = sourceLines[line - 1];
            if (/^\s*$/u.test(text)) blankLines.add(line);
            else if (/^\s*\\begin\s*\{/u.test(text)) envOpenLines.add(line);
            if (glyphlessBoundaryLine.test(text)) glyphlessLines.add(line);
            if (listOpenLine.test(text)) listOpenLines.add(line);
          }
          const displayPath = displayPathFor(filePath, realRoots);
          const macroPreamble = loadProjectMacroPreamble(
            filePath,
            pdfPath,
            realRoots,
          );
          const byLine = new Map<number, LocatedBlock[]>();
          const index = sourceList.length;
          for (const block of findSourceBlocks(source, DEFAULT_BLOCK_MACROS, {
            macroPreamble,
          })) {
            const entry: LocatedBlock = {
              block: { ...block, filePath, displayPath, rects: [] },
              sourceIndex: index,
              extents: new Map(),
            };
            located.push(entry);
            for (let line = block.startLine; line <= block.endLine; line += 1) {
              const list = byLine.get(line) ?? [];
              list.push(entry);
              byLine.set(line, list);
            }
          }
          result = {
            index,
            byLine,
            blankLines,
            glyphlessLines,
            listOpenLines,
            envOpenLines,
          };
          sources.set(filePath, result);
          sourceList.push(result);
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
  const pageLineBoxes = new Map<number, PageLineBox[]>();
  const inPageBody = (extent: Extent, box: boolean): boolean => {
    if (page === undefined) return false;
    if (!body?.pages.has(page)) return true;
    const { left, top, right, bottom } = body.extent;
    const x = (extent.left + extent.right) / 2;
    const y = (extent.top + extent.bottom) / 2;
    return !(
      x < left - MARGIN_TOLERANCE ||
      x > right + MARGIN_TOLERANCE ||
      y < top - 1 ||
      y > bottom + 1 ||
      (box &&
        (extent.top < top - 2 ||
          extent.bottom > bottom + 2 ||
          (extent.right - extent.left) * (extent.bottom - extent.top) >
            0.9 * (right - left) * (bottom - top)))
    );
  };
  // Points must lie in the page body; boxes must fit inside it without
  // filling it, so the page-level boxes around a block are not used.
  const add = (entry: LocatedBlock, extent: Extent, box = false): void => {
    if (page === undefined || !inPageBody(extent, box)) return;
    const bands = entry.extents.get(page);
    if (bands) {
      addToBands(bands, extent);
    } else {
      entry.extents.set(page, [{ ...extent }]);
    }
  };
  const finish = (container: Container): void => {
    // A box belongs to a block when most of its glyphs come from the block's
    // lines. TeX credits a few glyphs to the line being read when it breaks
    // a paragraph into lines. So glyphs on the line just after the block are
    // neutral, and so are glyphs on its first line in a box that continues
    // earlier lines: the end of the preceding paragraph.
    const activeGlyphs =
      container.glyphCount > 0 ? container.glyphs : container.fallbackGlyphs;
    const activeGlyphCount =
      container.glyphCount > 0
        ? container.glyphCount
        : container.fallbackGlyphCount;
    const memo = new Map<LocatedBlock, boolean>();
    const belongs = (entry: LocatedBlock): boolean => {
      if (activeGlyphCount === 0) return true;
      let known = memo.get(entry);
      if (known === undefined) {
        const { startLine, endLine } = entry.block;
        const base = entry.sourceIndex * LINE_KEY;
        const sourceInfo = sourceList[entry.sourceIndex];
        const blankLines = sourceInfo?.blankLines;
        const glyphlessLines = sourceInfo?.glyphlessLines;
        const listOpenLines = sourceInfo?.listOpenLines;
        const envOpenLines = sourceInfo?.envOpenLines;
        const isProse =
          entry.block.kind === 'paragraph' || entry.block.kind === 'statement';
        // Only horizontal line boxes can carry break-trigger glyphs from the
        // first `\item` after a list opener (vertical boxes wrap whole blocks).
        const deferredBreakLine =
          isProse && !container.vertical && listOpenLines?.has(endLine + 1)
            ? endLine + 2
            : undefined;
        const continues = [...activeGlyphs.keys()].some((key) => {
          const line = key - base;
          return (
            line >= 0 &&
            line < startLine &&
            !(line === startLine - 1 && envOpenLines?.has(line))
          );
        });
        let inside = 0;
        let outside = 0;
        let hasSiblingBlock = false;
        for (const [key, count] of activeGlyphs) {
          const line = key - base;
          if (line < 0 || line >= LINE_KEY) {
            outside += count;
            if (container.vertical) {
              const otherIndex = Math.floor(key / LINE_KEY);
              const otherLine = key % LINE_KEY;
              if (
                (sourceList[otherIndex]?.byLine.get(otherLine)?.length ?? 0) > 0
              ) {
                hasSiblingBlock = true;
              }
            }
          } else if (line === endLine + 1) {
            // Blank lines and structural boundaries after a paragraph set no
            // prose glyphs of their own; SyncTeX credits wrapped tail lines to
            // them. On a horizontal line box, TeX may also credit a few
            // break-trigger glyphs to the next content line; in a vertical box
            // (such as a `figure` holding a table/diagram and its `\caption`),
            // a non-empty `endLine + 1` is a separate sibling block.
            if (isProse ? glyphlessLines?.has(line) : blankLines?.has(line)) {
              inside += count;
            } else if (container.vertical) {
              outside += count;
              if (
                sourceInfo?.byLine
                  .get(line)
                  ?.some(
                    (other) =>
                      other.block.startOffset >= entry.block.endOffset ||
                      other.block.endOffset <= entry.block.startOffset,
                  )
              ) {
                hasSiblingBlock = true;
              }
            }
          } else if (line === deferredBreakLine) {
            continue;
          } else if (continues && line === startLine) {
            continue;
          } else if (startLine <= line && line <= endLine) inside += count;
          else {
            outside += count;
            if (
              container.vertical &&
              sourceInfo?.byLine
                .get(line)
                ?.some(
                  (other) =>
                    other.block.startOffset >= entry.block.endOffset ||
                    other.block.endOffset <= entry.block.startOffset,
                )
            ) {
              hasSiblingBlock = true;
            }
          }
        }
        known = !hasSiblingBlock && inside > outside;
        memo.set(entry, known);
      }
      return known;
    };
    for (const point of container.points) {
      for (const entry of point.blocks) {
        if (belongs(entry)) add(entry, point.extent);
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
      if (activeGlyphCount === 0) {
        // An empty box, such as a TikZ picture without text, is packaged
        // at the block's closing line. Its first line may also carry the
        // box ending the preceding paragraph.
        for (const entry of blocksAt(container.input, container.line)) {
          if (entry.block.startLine !== container.line) {
            add(entry, extent, true);
          }
        }
      } else {
        // A block holding most of the glyphs holds the median one.
        const keys = [...activeGlyphs.keys()].sort((a, b) => a - b);
        let seen = 0;
        let median = keys[0];
        for (const key of keys) {
          seen += activeGlyphs.get(key) ?? 0;
          median = key;
          if (seen * 2 >= activeGlyphCount) break;
        }
        const index = Math.floor(median / LINE_KEY);
        const line = median % LINE_KEY;
        if (
          page !== undefined &&
          !container.vertical &&
          inPageBody(extent, true)
        ) {
          const boxes = pageLineBoxes.get(page) ?? [];
          boxes.push({ sourceIndex: index, line, extent });
          pageLineBoxes.set(page, boxes);
        }
        // The median glyph may sit on the neutral line after the block, or on
        // the first `\item` after a list opener on a horizontal line.
        const sourceInfo = sourceList[index];
        const byLine = sourceInfo?.byLine;
        const candidates = new Set([
          ...(byLine?.get(line) ?? []),
          ...(byLine?.get(line - 1) ?? []),
          ...(!container.vertical && sourceInfo?.listOpenLines.has(line - 1)
            ? (byLine?.get(line - 2) ?? [])
            : []),
        ]);
        for (const entry of candidates) {
          if (belongs(entry)) add(entry, extent, true);
        }
      }
    }
    const parent = stack[stack.length - 1];
    if (!parent) return;
    // Merge the smaller glyph table into the larger one.
    let [into, from] = [parent.glyphs, container.glyphs];
    if (into.size < from.size) [into, from] = [from, into];
    for (const [key, count] of from)
      into.set(key, (into.get(key) ?? 0) + count);
    parent.glyphs = into;
    parent.glyphCount += container.glyphCount;
    let [fbInto, fbFrom] = [parent.fallbackGlyphs, container.fallbackGlyphs];
    if (fbInto.size < fbFrom.size) [fbInto, fbFrom] = [fbFrom, fbInto];
    for (const [key, count] of fbFrom)
      fbInto.set(key, (fbInto.get(key) ?? 0) + count);
    parent.fallbackGlyphs = fbInto;
    parent.fallbackGlyphCount += container.fallbackGlyphCount;
  };
  const containerFor = (match: RegExpExecArray): Container => {
    const x = Number(match[4]) / SYNCTEX_UNIT + xOffset;
    const y = Number(match[5]) / SYNCTEX_UNIT + yOffset;
    const width = Number(match[6]) / SYNCTEX_UNIT;
    const height = Number(match[7]) / SYNCTEX_UNIT;
    const depth = Number(match[8]) / SYNCTEX_UNIT;
    // LuaTeX places vertical boxes at their top-left corner, whereas pdfTeX
    // and XeTeX place them at their baseline just like horizontal boxes.
    const vertical = match[1] === '[' || match[1] === 'v';
    const topAnchored = vertical && !verticalBaseline;
    const top = topAnchored ? y : y - height;
    return {
      vertical,
      input: Number(match[2]),
      line: Number(match[3]),
      extent: {
        left: Math.min(x, x + width),
        top,
        right: Math.max(x, x + width),
        bottom: topAnchored ? y + height + depth : y + depth,
      },
      height,
      depth,
      points: [],
      glyphs: new Map(),
      glyphCount: 0,
      fallbackGlyphs: new Map(),
      fallbackGlyphCount: 0,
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
      const sourceBlocks = inputBlocks(input);
      if (!sourceBlocks) continue;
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
      // Glue is often credited to the line where its list was packaged, so
      // prefer `x` glyph records; for engines like XeTeX that omit `x` on
      // OpenType prose, count `k`/`g` inside horizontal lines alongside `x`.
      if (
        match[1] === 'x' ||
        (sparseGlyphRecords &&
          !parent.vertical &&
          (match[1] === 'k' || match[1] === 'g'))
      ) {
        const key = sourceBlocks.index * LINE_KEY + sourceLine;
        parent.glyphs.set(key, (parent.glyphs.get(key) ?? 0) + 1);
        parent.glyphCount += 1;
      } else if (!parent.vertical && (match[1] === 'k' || match[1] === 'g')) {
        const key = sourceBlocks.index * LINE_KEY + sourceLine;
        parent.fallbackGlyphs.set(
          key,
          (parent.fallbackGlyphs.get(key) ?? 0) + 1,
        );
        parent.fallbackGlyphCount += 1;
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
      const blocks = sourceBlocks.byLine.get(sourceLine);
      if (extent && blocks) parent.points.push({ blocks, extent });
    }
  }

  const mergePageBands = (
    pageNumber: number,
    entry: LocatedBlock,
    bands: readonly Extent[],
  ): Extent => {
    const sorted = [...bands].sort((left, right) => left.top - right.top);
    let combined = sorted[0];
    if (sorted.length === 1) return combined;
    const isProse =
      entry.block.kind === 'paragraph' || entry.block.kind === 'statement';
    const linesOnPage = isProse ? (pageLineBoxes.get(pageNumber) ?? []) : [];
    for (let index = 1; index < sorted.length; index += 1) {
      const band = sorted[index];
      // A footnote or bottom insertion attributed to a line inside this block
      // sits below strictly later source lines from the same file; do not
      // stretch the block's box across unrelated intervening text to reach it.
      const displaced =
        isProse &&
        linesOnPage.some(
          (other) =>
            other.sourceIndex === entry.sourceIndex &&
            other.line > entry.block.endLine &&
            other.extent.top >= combined.top &&
            other.extent.bottom <= band.top + 2 &&
            other.extent.left < band.right &&
            band.left < other.extent.right,
        );
      if (!displaced) {
        combined = union(combined, band);
      }
    }
    return combined;
  };

  const result: PdfSourceBlock[] = [];
  for (const entry of located) {
    const { block, extents } = entry;
    block.rects = [...extents]
      .sort(([left], [right]) => left - right)
      .map(([pageNumber, bands]) => {
        const extent = mergePageBands(pageNumber, entry, bands);
        return {
          page: pageNumber,
          left: round(extent.left - RECT_PADDING),
          top: round(extent.top - RECT_PADDING),
          right: round(extent.right + RECT_PADDING),
          bottom: round(extent.bottom + RECT_PADDING),
        };
      });
    if (block.rects.length === 0) continue;
    const maxHeight = MAX_HEIGHT[block.kind];
    const height = block.rects.reduce(
      (total, rect) => total + rect.bottom - rect.top,
      0,
    );
    if (
      maxHeight !== undefined &&
      body &&
      height > maxHeight * (body.extent.bottom - body.extent.top)
    ) {
      continue;
    }
    result.push(block);
  }
  // Offer a block standing in for an enclosing one, such as a part of a
  // paragraph or a paragraph inside a statement, only when no offered
  // block enclosing it starts where it (or an enclosing stand-in) is `within`.
  // Larger blocks come first, so a statement too tall to offer passes to its
  // paragraphs, and a paragraph, if offered, hides its parts.
  const parentWithin = new Map<
    string,
    { endOffset: number; within: number }[]
  >();
  for (const { block } of located) {
    if (block.within !== undefined) {
      const key = `${block.filePath}\0${block.startOffset}`;
      const list = parentWithin.get(key) ?? [];
      list.push({ endOffset: block.endOffset, within: block.within });
      parentWithin.set(key, list);
    }
  }
  const offered = new Map<string, number[]>();
  const isCovered = (block: PdfSourceBlock): boolean => {
    if (block.within === undefined) return false;
    const visited = new Set<number>();
    const pending = [block.within];
    while (pending.length > 0) {
      const start = pending.pop() as number;
      if (visited.has(start)) continue;
      visited.add(start);
      const key = `${block.filePath}\0${start}`;
      if (offered.get(key)?.some((end) => end >= block.endOffset)) {
        return true;
      }
      for (const parent of parentWithin.get(key) ?? []) {
        if (parent.endOffset >= block.endOffset) pending.push(parent.within);
      }
    }
    return false;
  };
  const kept = new Set<PdfSourceBlock>();
  const bySize = [...result].sort(
    (left, right) =>
      right.endOffset - right.startOffset - (left.endOffset - left.startOffset),
  );
  for (const block of bySize) {
    if (isCovered(block)) {
      continue;
    }
    const key = `${block.filePath}\0${block.startOffset}`;
    offered.set(key, [...(offered.get(key) ?? []), block.endOffset]);
    kept.add(block);
  }
  return result.filter((block) => kept.has(block));
}
