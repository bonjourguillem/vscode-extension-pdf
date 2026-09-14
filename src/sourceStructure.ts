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
