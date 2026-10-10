const diagramEnvironments = new Set([
  'tikzpicture',
  'picture',
  'circuitikz',
  'forest',
  'pspicture',
]);

export interface SourceLineRange {
  startLine: number;
  endLine: number;
}

/** SyncTeX frequently attributes a drawing to its closing environment line.
 * A point gesture asks for the drawing's source, not an exact text selection.
 * Keep the smallest complete enclosing diagram and ignore commented delimiters.
 */
export function enclosingDiagram(
  source: string,
  anchorLine: number,
): SourceLineRange | undefined {
  const stack: { name: string; startLine: number }[] = [];
  let best: SourceLineRange | undefined;
  const tokens = /\\(?:[A-Za-z@]+|[^\r\n])|%|\r?\n/gu;
  let line = 1;
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(source))) {
    if (token[0] === '\n' || token[0] === '\r\n') {
      line += 1;
    } else if (token[0] === '%') {
      const end = source.indexOf('\n', tokens.lastIndex);
      if (end < 0) {
        break;
      }
      tokens.lastIndex = end;
    } else if (token[0] === '\\begin' || token[0] === '\\end') {
      const argument = /^[ \t]*\{([A-Za-z]+\*?)\}/u.exec(
        source.slice(tokens.lastIndex),
      );
      if (
        !argument ||
        !diagramEnvironments.has(argument[1].replace(/\*$/u, ''))
      ) {
        continue;
      }
      tokens.lastIndex += argument[0].length;
      if (token[0] === '\\begin') {
        stack.push({ name: argument[1], startLine: line });
      } else {
        const opened = stack[stack.length - 1];
        if (opened?.name !== argument[1]) {
          continue;
        }
        stack.pop();
        if (
          opened.startLine <= anchorLine &&
          anchorLine <= line &&
          (!best || line - opened.startLine < best.endLine - best.startLine)
        ) {
          best = { startLine: opened.startLine, endLine: line };
        }
      }
    }
  }
  return best;
}

const displayMathEnvironments = new Set([
  'equation',
  'align',
  'alignat',
  'flalign',
  'gather',
  'multline',
  'eqnarray',
  'displaymath',
]);
const MAX_DISPLAY_LINES = 512;

/** Lines containing only environment or math-display delimiters, optionally
 * followed by sentence punctuation or a comment. SyncTeX often attributes a
 * whole display to such a line; it identifies no selected source text.
 */
export function isDelimiterOnlySource(excerpt: string): boolean {
  const delimiter = String.raw`(?:\\(?:begin|end)\s*\{[^{}]+\}(?:\s*\[[^\]\n]*\])?(?:\s*\{[^{}\n]*\})*|\\[[\]()]|\$\$)`;
  const line = new RegExp(
    String.raw`^\s*(?:${delimiter}\s*)+[.,;:]?\s*(?:%.*)?$`,
    'u',
  );
  const lines = excerpt.split(/\r?\n/u).filter((value) => value.trim());
  return lines.length > 0 && lines.every((value) => line.test(value));
}

/** The outermost displayed equation containing a source line range, so that an
 * unverified location inside a display can open the whole formula. Inline math,
 * commented delimiters and unclosed displays are ignored.
 */
export function enclosingDisplay(
  source: string,
  startLine: number,
  endLine = startLine,
): SourceLineRange | undefined {
  const stack: { name: string; startLine: number }[] = [];
  let best: SourceLineRange | undefined;
  const tokens = /\\(?:[A-Za-z@]+|[^\r\n])|\$\$|%|\r?\n/gu;
  let line = 1;
  let token: RegExpExecArray | null;
  const close = (name: string): void => {
    const opened = stack[stack.length - 1];
    if (opened?.name !== name) return;
    stack.pop();
    if (
      opened.startLine <= startLine &&
      endLine <= line &&
      line - opened.startLine < MAX_DISPLAY_LINES &&
      (!best || line - opened.startLine > best.endLine - best.startLine)
    ) {
      best = { startLine: opened.startLine, endLine: line };
    }
  };
  while ((token = tokens.exec(source))) {
    const value = token[0];
    if (value === '\n' || value === '\r\n') {
      line += 1;
    } else if (value === '%') {
      const end = source.indexOf('\n', tokens.lastIndex);
      if (end < 0) break;
      tokens.lastIndex = end;
    } else if (value === '\\[') {
      stack.push({ name: value, startLine: line });
    } else if (value === '\\]') {
      close('\\[');
    } else if (value === '$$') {
      if (stack[stack.length - 1]?.name === value) close(value);
      else stack.push({ name: value, startLine: line });
    } else if (value === '\\begin' || value === '\\end') {
      const argument = /^[ \t]*\{([A-Za-z]+\*?)\}/u.exec(
        source.slice(tokens.lastIndex),
      );
      if (
        !argument ||
        !displayMathEnvironments.has(argument[1].replace(/\*$/u, ''))
      ) {
        continue;
      }
      tokens.lastIndex += argument[0].length;
      if (value === '\\begin') {
        stack.push({ name: argument[1], startLine: line });
      } else {
        close(argument[1]);
      }
    }
  }
  return best;
}

const blockDisplayEnvironments = new Set([
  ...displayMathEnvironments,
  'dmath',
  'dgroup',
]);
const blockDiagramEnvironments = new Set([...diagramEnvironments, 'tikzcd']);
/** Environments whose contents are typeset verbatim. Only listings are
 * blocks; the others are skipped.
 */
const verbatimEnvironments = new Set([
  'verbatim',
  'Verbatim',
  'lstlisting',
  'minted',
  'comment',
  'filecontents',
]);
const listingEnvironments = new Set([
  'verbatim',
  'Verbatim',
  'lstlisting',
  'minted',
  'algorithmic',
]);
/** Tables, and `linearprogram`, which typesets a displayed linear program as
 * a table.
 */
const tableEnvironments = new Set([
  'tabular',
  'tabularx',
  'tabulary',
  'longtable',
  'linearprogram',
]);
/** Boxed or headed statements. Formulas inside them are blocks too. Proofs,
 * lists, solutions, figures, and other text environments are not blocks:
 * they are usually long, and the formulas inside them have their own
 * buttons.
 */
const statementEnvironments = new Set([
  'exercise',
  'theorem',
  'lemma',
  'proposition',
  'corollary',
  'definition',
  'claim',
  'conjecture',
]);

/** Block macros and their number of mandatory brace arguments. */
export const DEFAULT_BLOCK_MACROS: Readonly<Record<string, number>> = {
  notetheorem: 3,
  noteidea: 2,
};

export type SourceBlockKind =
  'display' | 'diagram' | 'table' | 'listing' | 'statement' | 'macro';

/** A source unit typeset as one self-contained visual block: a displayed
 * formula, diagram, table, listing, or statement box such as an `exercise`.
 * Offsets span from the opening delimiter to just after the closing one.
 */
export interface SourceBlock extends SourceLineRange {
  kind: SourceBlockKind;
  name: string;
  startOffset: number;
  endOffset: number;
}

interface OpenBlock {
  name: string;
  kind: SourceBlockKind | 'inline' | 'other';
  start: number;
  /** Nothing inside formulas, diagrams, tables, or block macros is a
   * separate block.
   */
  leaf: boolean;
  block: boolean;
  /** Block macros close at the end of their last argument. */
  end?: number;
}

/** End offset of a balanced `{...}` or `[...]` group starting at `offset`.
 * Escaped delimiters and comments are skipped.
 */
function groupEnd(
  source: string,
  offset: number,
  open: string,
  close: string,
): number | undefined {
  let depth = 0;
  for (let index = offset; index < source.length; index += 1) {
    const character = source[index];
    if (character === '\\') {
      index += 1;
    } else if (character === '%') {
      const end = source.indexOf('\n', index);
      if (end < 0) return undefined;
      index = end;
    } else if (character === open) {
      depth += 1;
    } else if (character === close) {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return undefined;
}

function macroEnd(
  source: string,
  offset: number,
  argumentCount: number,
): number | undefined {
  let index = offset;
  for (let argument = 0; argument < argumentCount; argument += 1) {
    while (/[ \t\r\n]/u.test(source[index] ?? '')) index += 1;
    while (source[index] === '[') {
      const end = groupEnd(source, index, '[', ']');
      if (end === undefined) return undefined;
      index = end;
      while (/[ \t\r\n]/u.test(source[index] ?? '')) index += 1;
    }
    if (source[index] !== '{') return undefined;
    const end = groupEnd(source, index, '{', '}');
    if (end === undefined) return undefined;
    index = end;
  }
  return index;
}

/** Every copyable block in a LaTeX source, ordered by position: displayed
 * formulas, diagrams, tables, listings, statement environments such as
 * `exercise`, and block macros. Other environments, such as proofs and
 * lists, are not blocks, but the blocks inside them are. A formula inside an
 * exercise is a block of its own. Nothing inside a formula, diagram, table,
 * or block macro is: TeX typesets a macro's arguments only after reading all
 * of them, so SyncTeX cannot place blocks inside them. Blocks before
 * `\begin{document}` are ignored when the file has one.
 */
export function findSourceBlocks(
  source: string,
  macros: Readonly<Record<string, number>> = DEFAULT_BLOCK_MACROS,
): SourceBlock[] {
  const lineStarts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\n') lineStarts.push(index + 1);
  }
  const lineAt = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };

  const blocks: SourceBlock[] = [];
  const stack: OpenBlock[] = [];
  let inBody = !/^[^%\n]*\\begin\s*\{document\}/mu.test(source);
  const findOpen = (predicate: (frame: OpenBlock) => boolean): number => {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (predicate(stack[index])) return index;
    }
    return -1;
  };
  // Closing a frame discards unclosed frames opened inside it.
  const close = (index: number, end: number): void => {
    const frame = stack[index];
    stack.length = index;
    if (frame.block && frame.kind !== 'inline' && frame.kind !== 'other') {
      blocks.push({
        kind: frame.kind,
        name: frame.name,
        startLine: lineAt(frame.start),
        endLine: lineAt(Math.max(frame.start, end - 1)),
        startOffset: frame.start,
        endOffset: end,
      });
    }
  };
  const closeMacros = (offset: number): void => {
    let index: number;
    while (
      (index = findOpen(
        (frame) => frame.end !== undefined && frame.end <= offset,
      )) >= 0
    ) {
      close(index, stack[index].end as number);
    }
  };

  const tokens = /\\(?:[A-Za-z@]+|[^\r\n])|\$\$?|%|\r?\n[ \t]*(?=\r?\n)/gu;
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(source))) {
    closeMacros(token.index);
    const value = token[0];
    const start = token.index;
    const canOpenBlock = inBody && !stack.some((frame) => frame.leaf);
    if (value === '%') {
      const end = source.indexOf('\n', tokens.lastIndex);
      if (end < 0) break;
      tokens.lastIndex = end;
    } else if (value.startsWith('\n') || value.startsWith('\r')) {
      // A blank line ends a paragraph, so unclosed inline math cannot
      // continue past it and suppress every later block.
      const index = findOpen((frame) => frame.kind === 'inline');
      if (index >= 0) stack.length = index;
    } else if (value === '\\verb') {
      const delimiter = source[tokens.lastIndex];
      const end = delimiter
        ? source.indexOf(delimiter, tokens.lastIndex + 1)
        : -1;
      if (end >= 0) tokens.lastIndex = end + 1;
    } else if (value === '\\[') {
      stack.push({
        name: value,
        kind: 'display',
        start,
        leaf: true,
        block: canOpenBlock,
      });
    } else if (value === '\\]') {
      const index = findOpen((frame) => frame.name === '\\[');
      if (index >= 0) close(index, tokens.lastIndex);
    } else if (value === '\\(') {
      stack.push({
        name: value,
        kind: 'inline',
        start,
        leaf: true,
        block: false,
      });
    } else if (value === '\\)') {
      const index = findOpen((frame) => frame.name === '\\(');
      if (index >= 0) close(index, tokens.lastIndex);
    } else if (value === '$$') {
      const index = findOpen((frame) => frame.name === '$$');
      if (index >= 0) close(index, tokens.lastIndex);
      else
        stack.push({
          name: value,
          kind: 'display',
          start,
          leaf: true,
          block: canOpenBlock,
        });
    } else if (value === '$') {
      if (stack[stack.length - 1]?.name === '$') close(stack.length - 1, 0);
      else
        stack.push({
          name: value,
          kind: 'inline',
          start,
          leaf: true,
          block: false,
        });
    } else if (value === '\\begin' || value === '\\end') {
      const argument = /^[ \t]*\{([A-Za-z@]+\*?)\}/u.exec(
        source.slice(tokens.lastIndex, tokens.lastIndex + 128),
      );
      if (!argument) continue;
      tokens.lastIndex += argument[0].length;
      const name = argument[1];
      const base = name.replace(/\*$/u, '');
      if (value === '\\end') {
        const index = findOpen(
          (frame) => frame.name === name && frame.kind !== 'macro',
        );
        if (index >= 0) close(index, tokens.lastIndex);
        continue;
      }
      if (base === 'document') inBody = true;
      if (verbatimEnvironments.has(base)) {
        const closing = `\\end{${name}}`;
        const end = source.indexOf(closing, tokens.lastIndex);
        if (end < 0) break;
        tokens.lastIndex = end + closing.length;
        if (canOpenBlock && listingEnvironments.has(base)) {
          blocks.push({
            kind: 'listing',
            name,
            startLine: lineAt(start),
            endLine: lineAt(tokens.lastIndex - 1),
            startOffset: start,
            endOffset: tokens.lastIndex,
          });
        }
        continue;
      }
      const kind: OpenBlock['kind'] = blockDisplayEnvironments.has(base)
        ? 'display'
        : blockDiagramEnvironments.has(base)
          ? 'diagram'
          : tableEnvironments.has(base)
            ? 'table'
            : listingEnvironments.has(base)
              ? 'listing'
              : statementEnvironments.has(base)
                ? 'statement'
                : base === 'math'
                  ? 'inline'
                  : 'other';
      stack.push({
        name,
        kind,
        start,
        leaf: kind !== 'statement' && kind !== 'other',
        block: canOpenBlock,
      });
    } else if (
      canOpenBlock &&
      Object.prototype.hasOwnProperty.call(macros, value.slice(1))
    ) {
      const end = macroEnd(source, tokens.lastIndex, macros[value.slice(1)]);
      if (end !== undefined) {
        stack.push({
          name: value.slice(1),
          kind: 'macro',
          start,
          leaf: true,
          block: true,
          end,
        });
      }
    }
  }
  closeMacros(source.length);
  return blocks.sort(
    (left, right) =>
      left.startOffset - right.startOffset || right.endOffset - left.endOffset,
  );
}

export interface SourceBlockExcerpt {
  text: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  omittedLines: number;
}

/** The block's source, starting at the beginning of its first line when only
 * indentation precedes it. Blocks longer than `maxLines` keep their first and
 * last lines around a comment saying how many lines were left out.
 */
export function sourceBlockExcerpt(
  source: string,
  block: SourceBlock,
  maxLines: number,
): SourceBlockExcerpt {
  const lineStart = source.lastIndexOf('\n', block.startOffset - 1) + 1;
  const start = /^[ \t]*$/u.test(source.slice(lineStart, block.startOffset))
    ? lineStart
    : block.startOffset;
  const lines = source.slice(start, block.endOffset).split(/\r?\n/u);
  const lastLineStart = source.lastIndexOf('\n', block.endOffset - 1) + 1;
  const excerpt = {
    startLine: block.startLine,
    startColumn: start - lineStart,
    endLine: block.endLine,
    endColumn: block.endOffset - lastLineStart,
    omittedLines: 0,
  };
  if (maxLines < 3 || lines.length <= maxLines) {
    return { ...excerpt, text: lines.join('\n') };
  }
  const tail = Math.floor((maxLines - 1) / 2);
  const head = maxLines - 1 - tail;
  const omittedLines = lines.length - head - tail;
  const indent = /^[ \t]*/u.exec(lines[head])?.[0] ?? '';
  return {
    ...excerpt,
    omittedLines,
    text: [
      ...lines.slice(0, head),
      `${indent}% ... ${omittedLines} lines omitted ...`,
      ...lines.slice(lines.length - tail),
    ].join('\n'),
  };
}
