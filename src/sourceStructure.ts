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
