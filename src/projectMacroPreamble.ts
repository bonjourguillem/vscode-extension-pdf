import * as fs from 'fs';
import * as path from 'path';
import { isInsideRoot } from './sourcePathResolver';

const MAX_FILES = 48;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_CACHED_FILES = 64;
const fileCache = new Map<
  string,
  { mtime: number; size: number; text: string }
>();

function readLocalFile(
  file: string,
  roots: readonly string[],
): string | undefined {
  try {
    const resolved = fs.realpathSync(file);
    if (!roots.some((root) => isInsideRoot(resolved, root))) return undefined;
    const stats = fs.statSync(resolved);
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return undefined;
    const cached = fileCache.get(resolved);
    if (cached?.mtime === stats.mtimeMs && cached.size === stats.size)
      return cached.text;
    const text = fs.readFileSync(resolved, 'utf8');
    fileCache.set(resolved, { mtime: stats.mtimeMs, size: stats.size, text });
    if (fileCache.size > MAX_CACHED_FILES)
      fileCache.delete(fileCache.keys().next().value!);
    return text;
  } catch {
    return undefined;
  }
}

/** Read literal project-local package/input dependencies without running TeX or
 * searching the TeX distribution. The root preamble is included for child files;
 * document bodies from unrelated lecture inputs do not override local macros.
 */
export function loadProjectMacroPreamble(
  sourcePath: string,
  pdfPath: string,
  allowedRoots: readonly string[],
): string {
  const roots = allowedRoots.map((root) => {
    try {
      return fs.realpathSync(root);
    } catch {
      return path.resolve(root);
    }
  });
  const output: string[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  const sourceFile = path.resolve(sourcePath);
  const pdfDirectory = path.dirname(pdfPath);
  const visit = (file: string, includeOwn: boolean): void => {
    const resolved = path.resolve(file);
    if (
      seen.has(resolved) ||
      seen.size >= MAX_FILES ||
      bytes >= MAX_TOTAL_BYTES
    )
      return;
    const text = readLocalFile(resolved, roots);
    if (text === undefined) return;
    seen.add(resolved);
    bytes += text.length;
    const preamble = text.split(/\\begin\s*\{document\}/u)[0];
    const imports =
      /\\(usepackage|RequirePackage|input|include)\s*(?:\[[^\]]*\]\s*)?\{([^{}\\]+)\}/gu;
    // Strip comments before scanning so disabled packages cannot alter mapping.
    const uncommented = preamble.replace(/(?<!\\)%[^\n]*/gu, (comment) =>
      ' '.repeat(comment.length),
    );
    let cursor = 0;
    for (const match of uncommented.matchAll(imports)) {
      if (includeOwn && resolved !== sourceFile)
        output.push(preamble.slice(cursor, match.index));
      cursor = match.index + match[0].length;
      const extension = /package/i.test(match[1]) ? '.sty' : '.tex';
      for (const name of match[2].split(',').map((name) => name.trim())) {
        const filename = path.extname(name) ? name : `${name}${extension}`;
        for (const base of [path.dirname(resolved), pdfDirectory, ...roots]) {
          const candidate = path.resolve(base, filename);
          if (readLocalFile(candidate, roots) !== undefined) {
            visit(candidate, true);
            break;
          }
        }
      }
    }
    if (includeOwn && resolved !== sourceFile)
      output.push(preamble.slice(cursor));
  };
  // TeX normally names its output after the master source. This also handles
  // first_order_logic_prerequisites.pdf built from a nested source directory.
  visit(pdfPath.slice(0, -path.extname(pdfPath).length) + '.tex', true);
  visit(sourceFile, false);
  return output.join('\n');
}
