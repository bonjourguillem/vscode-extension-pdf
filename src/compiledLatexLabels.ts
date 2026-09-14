import * as fs from 'fs';
import * as path from 'path';
import { isInsideRoot } from './sourcePathResolver';

export interface CompiledLatexLabel {
  number: string;
  page: string;
  title: string;
  anchor: string;
}

/** Read data from LaTeX's auxiliary output; never execute auxiliary TeX. */
export function parseCompiledLatexLabels(
  text: string,
): Map<string, CompiledLatexLabel> {
  const result = new Map<string, CompiledLatexLabel>();
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    const prefix = /^\\newlabel\{([^{}\\\s]+)\}/u.exec(line);
    if (!prefix) continue;
    const key = prefix[1];
    if (seen.has(key)) {
      result.delete(key);
      continue;
    }
    seen.add(key);
    const outer = readAuxGroup(line, prefix[0].length);
    if (!outer || line.slice(outer.end).trim()) continue;
    const fields: string[] = [];
    let cursor = 0;
    while (cursor < outer.text.length) {
      const field = readAuxGroup(outer.text, cursor);
      if (!field) break;
      fields.push(field.text);
      cursor = field.end;
    }
    if (cursor !== outer.text.length || fields.length < 2) continue;
    // Braces around enumitem identifiers are grouping, not visible output.
    const number = fields[0].replace(/[{}]/gu, '');
    if (!/^[A-Za-z0-9]+(?:[.:-][A-Za-z0-9]+)*$/u.test(number)) continue;
    result.set(key, {
      number,
      page: fields[1],
      title: fields[2] ?? '',
      anchor: fields[3] ?? '',
    });
  }
  return result;
}

function readAuxGroup(
  text: string,
  at: number,
): { text: string; end: number } | undefined {
  if (text[at] !== '{') return undefined;
  let depth = 1;
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0)
      return { text: text.slice(at + 1, i), end: i + 1 };
  }
  return undefined;
}

/** Follow only literal local auxiliary inputs, with bounded reads and realpath
 * containment. A missing/unsupported value leaves matching unverified. */
export function loadCompiledLatexLabels(
  pdf: string,
  roots: readonly string[],
): Map<string, CompiledLatexLabel> {
  const allowed = roots.map((root) => fs.realpathSync(root));
  const seen = new Set<string>();
  const chunks: string[] = [];
  let bytes = 0;
  const visit = (file: string): void => {
    try {
      const real = fs.realpathSync(file);
      if (
        seen.has(real) ||
        seen.size >= 48 ||
        !allowed.some((root) => isInsideRoot(real, root))
      )
        return;
      seen.add(real);
      const size = fs.statSync(real).size;
      if (size > 1024 * 1024 || bytes + size > 4 * 1024 * 1024) return;
      bytes += size;
      const text = fs.readFileSync(real, 'utf8');
      chunks.push(text);
      for (const match of text.matchAll(
        /^\\@input\{([^{}\\\r\n]+\.aux)\}\s*$/gmu,
      ))
        visit(path.resolve(path.dirname(real), match[1]));
    } catch {
      // No usable compilation output: keep the existing conservative fallback.
    }
  };
  visit(pdf.replace(/\.pdf$/iu, '.aux'));
  return parseCompiledLatexLabels(chunks.join('\n'));
}
