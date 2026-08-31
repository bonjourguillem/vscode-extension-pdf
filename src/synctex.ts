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

interface SynctexLocation {
  input: string;
  line: number;
  column: number;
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

function isInsideRoot(filePath: string, root: string): boolean {
  const relative = path.relative(root, filePath);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

function resolveSourcePath(
  input: string,
  pdfPath: string,
  allowedRoots: string[],
): string | undefined {
  const candidates = path.isAbsolute(input)
    ? [input]
    : [
        path.resolve(path.dirname(pdfPath), input),
        ...allowedRoots.map((root) => path.resolve(root, input)),
      ];

  for (const candidate of candidates) {
    try {
      const filePath = fs.realpathSync(candidate);
      const stats = fs.statSync(filePath);
      if (
        stats.isFile() &&
        allowedRoots.some((root) => isInsideRoot(filePath, root))
      ) {
        return filePath;
      }
    } catch {
      // Try the next path interpretation.
    }
  }
  return undefined;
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
  const candidateSets = await Promise.all(
    probes.slice(0, 4).map(async (probe) => {
      const indexed = index ? querySynctexIndex(index, probe) : [];
      if (indexed.length > 0) {
        return indexed;
      }
      return parseSynctexOutput(
        await runSynctexEdit(executable, pdfPath, probe),
      );
    }),
  );
  const ranges = new Map<string, MutableSourceRange>();

  for (const candidates of candidateSets) {
    const location = candidates
      .map((candidate) => ({
        candidate,
        filePath: resolveSourcePath(candidate.input, pdfPath, realRoots),
      }))
      .find((value) => value.filePath !== undefined);
    if (!location || !location.filePath) {
      continue;
    }

    const existing = ranges.get(location.filePath);
    if (existing) {
      existing.startLine = Math.min(
        existing.startLine,
        location.candidate.line,
      );
      existing.endLine = Math.max(existing.endLine, location.candidate.line);
    } else {
      ranges.set(location.filePath, {
        filePath: location.filePath,
        startLine: location.candidate.line,
        endLine: location.candidate.line,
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
