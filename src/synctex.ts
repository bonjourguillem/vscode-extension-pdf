import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { findLatexSourceMatch } from './latexSourceMatcher';
import {
  loadSynctexIndex,
  querySynctexIndex,
  SynctexIndex,
  synctexPathForPdf,
} from './synctexIndex';
import { isInsideRoot, resolveSynctexSourcePath } from './sourcePathResolver';

const MAX_SOURCE_PROBES = 128;
const FALLBACK_QUERY_CONCURRENCY = 4;
const CANDIDATE_RANK_COST = 3;
const FILE_SWITCH_COST = 2;
const BACKWARD_LINE_COST = 2.5;

export interface PdfSourceProbe {
  page: number;
  x: number;
  y: number;
}

export interface SourceReference {
  filePath: string;
  displayPath: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  excerpt: string;
}

export interface SynctexLocation {
  input: string;
  line: number;
  column: number;
}

export interface ResolvedSynctexLocation extends SynctexLocation {
  filePath: string;
  rank: number;
}

interface MutableSourceRange {
  filePath: string;
  startLine: number;
  endLine: number;
}

interface SourcePosition {
  line: number;
  column: number;
}

function defaultSynctexExecutable(): string {
  const macTexExecutable = '/Library/TeX/texbin/synctex';
  if (process.platform === 'darwin' && fs.existsSync(macTexExecutable)) {
    return macTexExecutable;
  }
  return 'synctex';
}

function runSynctexEdit(
  executable: string,
  pdfPath: string,
  probe: PdfSourceProbe,
): Promise<string> {
  const output = `${probe.page}:${probe.x.toFixed(3)}:${probe.y.toFixed(
    3,
  )}:${pdfPath}`;

  return new Promise((resolve, reject) => {
    execFile(
      executable,
      ['edit', '-o', output],
      {
        cwd: path.dirname(pdfPath),
        maxBuffer: 1024 * 1024,
        timeout: 5000,
      },
      (error, stdout, stderr) => {
        if (error) {
          const commandError = error as unknown as NodeJS.ErrnoException;
          if (commandError.code === 'ENOENT') {
            reject(
              new Error(
                `SyncTeX executable not found: ${executable}. Configure pdf-preview.synctex.executable.`,
              ),
            );
            return;
          }
          reject(
            new Error(
              (
                stderr ||
                stdout ||
                error.message ||
                'SyncTeX query failed'
              ).trim(),
            ),
          );
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export function parseSynctexOutput(output: string): SynctexLocation[] {
  const locations: SynctexLocation[] = [];
  let input: string | undefined;
  let line: number | undefined;
  let column = -1;

  const appendCurrent = (): void => {
    if (input && line !== undefined && line > 0) {
      locations.push({ input, line, column });
    }
    input = undefined;
    line = undefined;
    column = -1;
  };

  for (const outputLine of output.split(/\r?\n/)) {
    if (
      outputLine === 'SyncTeX result begin' ||
      outputLine.startsWith('Output:')
    ) {
      appendCurrent();
    } else if (outputLine === 'SyncTeX result end') {
      appendCurrent();
    } else if (outputLine.startsWith('Input:')) {
      if (input !== undefined || line !== undefined) {
        appendCurrent();
      }
      input = outputLine.slice('Input:'.length).trim();
    } else if (outputLine.startsWith('Line:')) {
      const parsedLine = Number(outputLine.slice('Line:'.length).trim());
      line = Number.isFinite(parsedLine) ? parsedLine : undefined;
    } else if (outputLine.startsWith('Column:')) {
      const parsedColumn = Number(outputLine.slice('Column:'.length).trim());
      column = Number.isFinite(parsedColumn) ? parsedColumn : -1;
    }
  }
  appendCurrent();
  return locations;
}

function displayPathFor(filePath: string, allowedRoots: string[]): string {
  const containingRoot = allowedRoots.find((root) =>
    isInsideRoot(filePath, root),
  );
  return containingRoot ? path.relative(containingRoot, filePath) : filePath;
}

function readSourceReference(
  range: MutableSourceRange,
  allowedRoots: string[],
  selectionText?: string,
): SourceReference {
  const source = fs.readFileSync(range.filePath, 'utf8');
  const lines = source.split(/\r?\n/);
  const startLine = Math.max(1, Math.min(range.startLine, lines.length));
  const endLine = Math.max(startLine, Math.min(range.endLine, lines.length));
  const refined = selectionText
    ? findLatexSourceMatch(source, selectionText, startLine, endLine)
    : undefined;
  if (refined) {
    const start = sourcePositionAt(source, refined.startOffset);
    const end = sourcePositionAt(source, refined.endOffset);
    return {
      filePath: range.filePath,
      displayPath: displayPathFor(range.filePath, allowedRoots),
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
      excerpt: source.slice(refined.startOffset, refined.endOffset),
    };
  }
  return {
    filePath: range.filePath,
    displayPath: displayPathFor(range.filePath, allowedRoots),
    startLine,
    startColumn: 0,
    endLine,
    endColumn: lines[endLine - 1].length,
    excerpt: lines.slice(startLine - 1, endLine).join('\n'),
  };
}

function sourcePositionAt(
  source: string,
  requestedOffset: number,
): SourcePosition {
  const offset = Math.max(0, Math.min(requestedOffset, source.length));
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < offset; index += 1) {
    if (source[index] === '\n') {
      line += 1;
      lineStart = index + 1;
    }
  }
  return { line, column: offset - lineStart };
}

function transitionCost(
  previous: ResolvedSynctexLocation,
  current: ResolvedSynctexLocation,
): number {
  if (previous.filePath !== current.filePath) {
    return FILE_SWITCH_COST;
  }
  const lineDelta = current.line - previous.line;
  return (
    Math.log1p(Math.abs(lineDelta)) + (lineDelta < 0 ? BACKWARD_LINE_COST : 0)
  );
}

/**
 * Pick one ranked SyncTeX candidate for each visual selection line. A small
 * dynamic program favors high-ranked geometric matches while using neighboring
 * probes to avoid isolated jumps to distant source lines.
 */
export function selectConsensusLocations(
  candidateSets: readonly (readonly ResolvedSynctexLocation[])[],
): ResolvedSynctexLocation[] {
  const populatedSets = candidateSets.filter((set) => set.length > 0);
  if (populatedSets.length === 0) {
    return [];
  }

  let costs = populatedSets[0].map(
    (candidate) => candidate.rank * CANDIDATE_RANK_COST,
  );
  const parents: number[][] = [populatedSets[0].map(() => -1)];

  for (let setIndex = 1; setIndex < populatedSets.length; setIndex += 1) {
    const previousSet = populatedSets[setIndex - 1];
    const currentSet = populatedSets[setIndex];
    const currentCosts = currentSet.map(() => Number.POSITIVE_INFINITY);
    const currentParents = currentSet.map(() => -1);

    for (
      let currentIndex = 0;
      currentIndex < currentSet.length;
      currentIndex += 1
    ) {
      for (
        let previousIndex = 0;
        previousIndex < previousSet.length;
        previousIndex += 1
      ) {
        const cost =
          costs[previousIndex] +
          currentSet[currentIndex].rank * CANDIDATE_RANK_COST +
          transitionCost(previousSet[previousIndex], currentSet[currentIndex]);
        if (cost < currentCosts[currentIndex]) {
          currentCosts[currentIndex] = cost;
          currentParents[currentIndex] = previousIndex;
        }
      }
    }
    costs = currentCosts;
    parents.push(currentParents);
  }

  let chosenIndex = costs.reduce(
    (best, cost, index) => (cost < costs[best] ? index : best),
    0,
  );
  const chosen = new Array<ResolvedSynctexLocation>(populatedSets.length);
  for (let setIndex = populatedSets.length - 1; setIndex >= 0; setIndex -= 1) {
    chosen[setIndex] = populatedSets[setIndex][chosenIndex];
    chosenIndex = parents[setIndex][chosenIndex];
  }
  return chosen;
}

export async function resolveSourceReferences(
  pdfPath: string,
  probes: PdfSourceProbe[],
  allowedRoots: string[],
  configuredExecutable?: string,
  selectionText?: string,
): Promise<SourceReference[]> {
  const synctexPath = synctexPathForPdf(pdfPath);
  if (!synctexPath) {
    throw new Error(
      `No SyncTeX data found beside ${path.basename(
        pdfPath,
      )}. Recompile with -synctex=1.`,
    );
  }
  if (allowedRoots.length === 0) {
    throw new Error('Open the LaTeX project folder in VS Code first.');
  }

  const realRoots = allowedRoots.map((root) => {
    try {
      return fs.realpathSync(root);
    } catch {
      return path.resolve(root);
    }
  });
  const executable =
    configuredExecutable && configuredExecutable.trim()
      ? configuredExecutable.trim()
      : defaultSynctexExecutable();
  let index: SynctexIndex | undefined;
  try {
    index = loadSynctexIndex(synctexPath);
  } catch {
    // The native command remains a compatibility fallback for SyncTeX files
    // that use records not understood by the built-in indexer.
  }
  const candidateSets: SynctexLocation[][] = [];
  const limitedProbes = probes.slice(0, MAX_SOURCE_PROBES);
  for (
    let batchStart = 0;
    batchStart < limitedProbes.length;
    batchStart += FALLBACK_QUERY_CONCURRENCY
  ) {
    const batch = limitedProbes.slice(
      batchStart,
      batchStart + FALLBACK_QUERY_CONCURRENCY,
    );
    candidateSets.push(
      ...(await Promise.all(
        batch.map(async (probe) => {
          const indexed = index ? querySynctexIndex(index, probe) : [];
          if (indexed.length > 0) {
            return indexed;
          }
          return parseSynctexOutput(
            await runSynctexEdit(executable, pdfPath, probe),
          );
        }),
      )),
    );
  }

  const resolvedPathCache = new Map<string, string | undefined>();
  const resolveInput = (input: string): string | undefined => {
    if (!resolvedPathCache.has(input)) {
      resolvedPathCache.set(
        input,
        resolveSynctexSourcePath(input, pdfPath, realRoots),
      );
    }
    return resolvedPathCache.get(input);
  };
  const resolvedCandidateSets = candidateSets.map((candidates) => {
    const resolved: ResolvedSynctexLocation[] = [];
    const seen = new Set<string>();
    candidates.forEach((candidate, rank) => {
      const filePath = resolveInput(candidate.input);
      if (!filePath) {
        return;
      }
      const key = `${filePath}\u0000${candidate.line}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      resolved.push({ ...candidate, filePath, rank });
    });
    return resolved;
  });
  const ranges = new Map<string, MutableSourceRange>();

  for (const location of selectConsensusLocations(resolvedCandidateSets)) {
    const existing = ranges.get(location.filePath);
    if (existing) {
      existing.startLine = Math.min(existing.startLine, location.line);
      existing.endLine = Math.max(existing.endLine, location.line);
    } else {
      ranges.set(location.filePath, {
        filePath: location.filePath,
        startLine: location.line,
        endLine: location.line,
      });
    }
  }

  if (ranges.size === 0) {
    throw new Error(
      'SyncTeX could not map this selection to a source file in the open workspace.',
    );
  }
  const refinementText = ranges.size === 1 ? selectionText : undefined;
  return Array.from(ranges.values()).map((range) =>
    readSourceReference(range, realRoots, refinementText),
  );
}

export function formatSourceReferences(references: SourceReference[]): string {
  return references
    .map((reference) => {
      const location =
        reference.startLine === reference.endLine
          ? `${reference.displayPath}:${reference.startLine}`
          : `${reference.displayPath}:${reference.startLine}-${reference.endLine}`;
      return `${reference.excerpt}\n${location}`;
    })
    .join('\n\n');
}
