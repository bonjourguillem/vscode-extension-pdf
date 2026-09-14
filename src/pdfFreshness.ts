import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import {
  isInsideRoot,
  resolveSynctexSourcePath,
  sourceSearchBases,
} from './sourcePathResolver';

const MAX_METADATA_BYTES = 16 * 1024 * 1024;

export interface PdfFreshnessStatus {
  state: 'fresh' | 'stale' | 'unknown';
  reason?: string;
  changedPaths: string[];
  savedChangedPaths?: string[];
  dependencyPaths: string[];
}

interface DependencyMetadata {
  signature: string;
  paths: string[];
  outputs: string[];
  readable: boolean;
}

function canonicalPath(filePath: string): string {
  try {
    return fs.realpathSync.native(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

async function signature(filePath: string): Promise<string> {
  try {
    const stats = await fs.promises.stat(filePath);
    return `${stats.mtimeMs}:${stats.ctimeMs}:${stats.size}`;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code ?? 'unreadable';
  }
}

/** Read only the SyncTeX preamble, including for very large compressed maps. */
async function synctexInputs(filePath: string): Promise<string[]> {
  const source = fs.createReadStream(filePath);
  const stream = filePath.endsWith('.gz')
    ? source.pipe(zlib.createGunzip())
    : source;
  if (stream !== source) {
    source.on('error', (error) => stream.destroy(error));
  }
  let preamble = '';
  let complete = false;
  try {
    for await (const chunk of stream) {
      preamble += (chunk as Buffer).toString('latin1');
      const end = preamble.indexOf('\nContent:');
      if (end >= 0) {
        preamble = preamble.slice(0, end);
        complete = true;
        break;
      }
      if (preamble.length > MAX_METADATA_BYTES) {
        throw new Error('SyncTeX preamble is too large.');
      }
    }
  } finally {
    stream.destroy();
    source.destroy();
  }
  if (!complete || !/^SyncTeX Version:/mu.test(preamble)) {
    throw new Error('Invalid SyncTeX preamble.');
  }
  return [...preamble.matchAll(/^Input:\d+:(.+)$/gmu)].map((match) =>
    match[1].replace(/\r$/u, ''),
  );
}

interface RecorderInputs {
  cwd: string | undefined;
  inputs: string[];
  outputs: string[];
}

function parseRecorder(content: string): RecorderInputs {
  const result: RecorderInputs = {
    cwd: undefined,
    inputs: [],
    outputs: [],
  };
  for (const line of content.split(/\r?\n/u)) {
    if (line.startsWith('PWD ')) {
      result.cwd = line.slice(4);
    } else if (line.startsWith('INPUT ')) {
      result.inputs.push(line.slice(6));
    } else if (line.startsWith('OUTPUT ')) {
      result.outputs.push(line.slice(7));
    }
  }
  return result;
}

/**
 * Freshness is evidence from saved/unsaved project inputs, not a guess from
 * PDF/SyncTeX timestamp differences. TeX can finish these two files at different
 * times, and a copied PDF can retain a different modification time.
 *
 * The host calls check on document/file events and viewer activation. Parsing
 * is cached until companion metadata changes; selection/mouse events need not
 * call this helper. System TeX inputs and generated recorder outputs are ignored.
 */
export class PdfFreshnessTracker {
  public readonly companionPaths: readonly string[];
  private readonly pdfPath: string;
  private readonly roots: string[];
  private readonly metadata = new Map<string, DependencyMetadata>();
  private dependencies = new Set<string>();
  private checks: Promise<void> = Promise.resolve();

  constructor(pdfPath: string, workspaceRoots: readonly string[]) {
    this.pdfPath = canonicalPath(pdfPath);
    this.roots = workspaceRoots.map(canonicalPath);
    const stem = this.pdfPath.slice(0, -path.extname(this.pdfPath).length);
    this.companionPaths = [
      this.pdfPath,
      `${stem}.fls`,
      `${stem}.synctex.gz`,
      `${stem}.synctex`,
    ];
  }

  public isRelevantPath(filePath: string): boolean {
    const lexical = path.resolve(filePath);
    if (
      this.dependencies.has(lexical) ||
      this.companionPaths.includes(lexical)
    ) {
      return true;
    }
    const resolved = canonicalPath(filePath);
    return (
      this.dependencies.has(resolved) || this.companionPaths.includes(resolved)
    );
  }

  private resolveInput(input: string, cwd?: string): string | undefined {
    const candidate =
      cwd && !path.isAbsolute(input) ? path.resolve(cwd, input) : input;
    // Do not reinterpret installed TeX packages as similarly named project
    // files, or spend time testing encoding variants for the system TeX tree.
    if (
      path.isAbsolute(candidate) &&
      !this.roots.some((root) =>
        isInsideRoot(canonicalPath(candidate), root),
      ) &&
      fs.existsSync(candidate)
    ) {
      return undefined;
    }
    const resolved = resolveSynctexSourcePath(
      candidate,
      this.pdfPath,
      this.roots,
    );
    if (resolved) {
      return resolved;
    }
    const expected = path.isAbsolute(candidate)
      ? canonicalPath(candidate)
      : path.resolve(
          sourceSearchBases(this.pdfPath, this.roots)[0] ??
            path.dirname(this.pdfPath),
          candidate,
        );
    // Keep missing project inputs visible to the caller as unknown, and retain
    // their paths so recreating them triggers a new freshness check.
    return this.roots.some((root) => isInsideRoot(expected, root)) &&
      !fs.existsSync(expected)
      ? expected
      : undefined;
  }

  private async loadMetadata(filePath: string): Promise<DependencyMetadata> {
    const nextSignature = await signature(filePath);
    const cached = this.metadata.get(filePath);
    if (cached?.signature === nextSignature) {
      return cached;
    }
    let paths: string[];
    let outputs: string[] = [];
    let readable = false;
    try {
      if (filePath.endsWith('.fls')) {
        const stats = await fs.promises.stat(filePath);
        if (stats.size > MAX_METADATA_BYTES) {
          throw new Error('TeX recorder file is too large.');
        }
        const recorder = parseRecorder(
          await fs.promises.readFile(filePath, 'utf8'),
        );
        outputs = recorder.outputs
          .map((input) => this.resolveInput(input, recorder.cwd))
          .filter((input): input is string => input !== undefined);
        paths = recorder.inputs
          .map((input) => this.resolveInput(input, recorder.cwd))
          .filter(
            (input): input is string =>
              input !== undefined &&
              input !== this.pdfPath &&
              !outputs.includes(input),
          );
        readable = recorder.inputs.length > 0;
      } else {
        paths = (await synctexInputs(filePath))
          .map((input) => this.resolveInput(input))
          .filter((input): input is string => input !== undefined);
        readable = true;
      }
    } catch {
      // Missing, in-progress, or unreadable metadata is not evidence of stale
      // content. Retain known inputs so later edits still trigger a recheck.
      paths = cached?.paths ?? [];
      outputs = cached?.outputs ?? [];
    }
    const result = { signature: nextSignature, paths, outputs, readable };
    this.metadata.set(filePath, result);
    return result;
  }

  public check(
    dirtyFilePaths: readonly string[] = [],
  ): Promise<PdfFreshnessStatus> {
    const dirtySnapshot = [...dirtyFilePaths];
    const result = this.checks.then(() => this.evaluate(dirtySnapshot));
    // Multiple editor/file events can overlap. Keep metadata/dependency cache
    // updates in request order, including when a read unexpectedly fails.
    this.checks = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async evaluate(
    dirtyFilePaths: readonly string[],
  ): Promise<PdfFreshnessStatus> {
    const records = await Promise.all(
      this.companionPaths
        .slice(1)
        .map((filePath) => this.loadMetadata(filePath)),
    );
    const generatedOutputs = new Set(
      records.flatMap((record) => record.outputs),
    );
    this.dependencies = new Set(
      records
        .flatMap((record) => record.paths)
        .filter(
          (filePath) =>
            filePath !== this.pdfPath &&
            !generatedOutputs.has(filePath) &&
            // SyncTeX also lists auxiliary files. They are generated during a build,
            // sometimes after the PDF write, and do not represent editable sources.
            !/\.(?:aux|toc|lof|lot|out|nav|snm|vrb)$/iu.test(filePath),
        ),
    );
    const dependencyPaths = [...this.dependencies];
    const unknown: PdfFreshnessStatus = {
      state: 'unknown',
      changedPaths: [],
      dependencyPaths,
    };
    let pdfStats: fs.Stats;
    try {
      pdfStats = await fs.promises.stat(this.pdfPath);
      if (!pdfStats.isFile() || pdfStats.size === 0) {
        return {
          ...unknown,
          reason: 'PDF unavailable while the document is being rebuilt.',
        };
      }
    } catch {
      return {
        ...unknown,
        reason: 'PDF unavailable while the document is being rebuilt.',
      };
    }
    const dirtyPaths = dirtyFilePaths
      .map(canonicalPath)
      .filter((filePath) => this.dependencies.has(filePath));
    const stats = await Promise.all(
      dependencyPaths.map(async (filePath) => {
        try {
          return { filePath, stats: await fs.promises.stat(filePath) };
        } catch {
          return { filePath, stats: undefined };
        }
      }),
    );
    const changedPaths = stats
      .filter((item) => item.stats && item.stats.mtimeMs > pdfStats.mtimeMs)
      .map((item) => item.filePath);
    if (dirtyPaths.length > 0) {
      return {
        state: 'stale',
        reason: 'The LaTeX project has unsaved source changes.',
        changedPaths: [...new Set(dirtyPaths)],
        dependencyPaths,
        savedChangedPaths: changedPaths,
      };
    }
    if (changedPaths.length > 0) {
      return {
        state: 'stale',
        reason: 'LaTeX project inputs changed after this PDF was compiled.',
        changedPaths,
        savedChangedPaths: changedPaths,
        dependencyPaths,
      };
    }
    if (
      dependencyPaths.length === 0 ||
      !records.some((record) => record.readable) ||
      stats.some((item) => !item.stats)
    ) {
      return unknown;
    }
    return { state: 'fresh', changedPaths: [], dependencyPaths };
  }
}
