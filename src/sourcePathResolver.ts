import * as fs from 'fs';
import * as path from 'path';
import { TextDecoder } from 'util';

const SYNCTEX_PATH_ENCODINGS = [
  'utf-8',
  'shift_jis',
  'euc-jp',
  'gb18030',
  'euc-kr',
  'big5',
  'windows-874',
  'windows-1250',
  'windows-1251',
  'windows-1252',
  'windows-1253',
  'windows-1254',
  'windows-1255',
  'windows-1256',
  'windows-1257',
  'windows-1258',
  'iso-8859-2',
  'iso-8859-7',
  'iso-8859-15',
  'koi8-r',
  'koi8-u',
] as const;

const MAX_RELOCATED_SUFFIX_SEGMENTS = 6;

function addUnicodeVariants(values: Set<string>, value: string): void {
  if (!value || value.includes('\u0000') || value.includes('\ufffd')) {
    return;
  }
  values.add(value);
  values.add(value.normalize('NFC'));
  values.add(value.normalize('NFD'));
}

/**
 * SyncTeX does not declare the encoding used for Input records. The built-in
 * parser preserves their bytes in a latin-1 string, and this function produces
 * conservative filename interpretations that are later verified on disk.
 */
export function decodeSynctexPathCandidates(input: string): string[] {
  const candidates = new Set<string>();
  addUnicodeVariants(candidates, input);

  if ([...input].every((character) => character.codePointAt(0)! <= 0xff)) {
    const bytes = Buffer.from(input, 'latin1');
    for (const encoding of SYNCTEX_PATH_ENCODINGS) {
      try {
        const decoded = new TextDecoder(encoding, { fatal: true }).decode(
          bytes,
        );
        addUnicodeVariants(candidates, decoded);
      } catch {
        // This byte sequence is not valid in this encoding.
      }
    }
  }
  return [...candidates];
}

export function isInsideRoot(filePath: string, root: string): boolean {
  const relative = path.relative(root, filePath);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

function realPathIfSourceFile(
  candidate: string,
  allowedRoots: readonly string[],
): string | undefined {
  try {
    const filePath = fs.realpathSync.native(candidate);
    if (
      fs.statSync(filePath).isFile() &&
      allowedRoots.some((root) => isInsideRoot(filePath, root))
    ) {
      return filePath;
    }
  } catch {
    // The caller will try the next interpretation or search base.
  }
  return undefined;
}

function addUnique(values: string[], seen: Set<string>, value: string): void {
  const normalized = path.normalize(value);
  if (!seen.has(normalized)) {
    seen.add(normalized);
    values.push(normalized);
  }
}

/**
 * Build directories are commonly nested below the LaTeX project directory,
 * while SyncTeX paths are relative to the compiler's working directory. Search
 * every ancestor between the PDF and its containing workspace root.
 */
export function sourceSearchBases(
  pdfPath: string,
  allowedRoots: readonly string[],
): string[] {
  const bases: string[] = [];
  const seen = new Set<string>();
  let pdfDirectory = path.dirname(path.resolve(pdfPath));
  try {
    pdfDirectory = fs.realpathSync.native(pdfDirectory);
  } catch {
    // The lexical PDF directory is still a useful search base.
  }

  for (const root of allowedRoots) {
    if (!isInsideRoot(pdfDirectory, root)) {
      continue;
    }
    let current = pdfDirectory;
    while (isInsideRoot(current, root)) {
      addUnique(bases, seen, current);
      if (current === root) {
        break;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }
  }
  for (const root of allowedRoots) {
    addUnique(bases, seen, root);
  }
  return bases;
}

function relocatedSuffixes(input: string): string[] {
  const parsed = path.parse(input);
  const relative = input.slice(parsed.root.length);
  const segments = relative.split(/[\\/]+/u).filter(Boolean);
  const suffixes: string[] = [];
  for (
    let length = Math.min(MAX_RELOCATED_SUFFIX_SEGMENTS, segments.length);
    length >= 1;
    length -= 1
  ) {
    suffixes.push(path.join(...segments.slice(-length)));
  }
  return suffixes;
}

export function resolveSynctexSourcePath(
  input: string,
  pdfPath: string,
  allowedRoots: readonly string[],
): string | undefined {
  const interpretations = decodeSynctexPathCandidates(input);
  const bases = sourceSearchBases(pdfPath, allowedRoots);

  // Prefer exact absolute paths and paths relative to known compilation bases.
  for (const interpretation of interpretations) {
    const directCandidates = path.isAbsolute(interpretation)
      ? [interpretation]
      : bases.map((base) => path.resolve(base, interpretation));
    for (const candidate of directCandidates) {
      const resolved = realPathIfSourceFile(candidate, allowedRoots);
      if (resolved) {
        return resolved;
      }
    }
  }

  // If a project was moved, an absolute path embedded by an older build can be
  // recovered by a unique trailing-path match inside the current project.
  const relocatedMatches = new Set<string>();
  for (const interpretation of interpretations) {
    if (!path.isAbsolute(interpretation)) {
      continue;
    }
    for (const suffix of relocatedSuffixes(interpretation)) {
      for (const base of bases) {
        const resolved = realPathIfSourceFile(
          path.resolve(base, suffix),
          allowedRoots,
        );
        if (resolved) {
          relocatedMatches.add(resolved);
        }
      }
      if (relocatedMatches.size > 0) {
        break;
      }
    }
  }
  return relocatedMatches.size === 1 ? [...relocatedMatches][0] : undefined;
}
