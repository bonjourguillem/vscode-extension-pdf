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
  'parag',
  'subparag',
]);

/** Block macros and their number of mandatory brace arguments. */
export const DEFAULT_BLOCK_MACROS: Readonly<Record<string, number>> = {
  notetheorem: 3,
  noteidea: 2,
};

export interface SourceBlockOptions {
  /** Additional preamble text (for example from project-local `.sty` or root
   * `.tex` files) scanned alongside `source`'s own preamble for custom block
   * and inline macros.
   */
  macroPreamble?: string;
}

/** Standard inline formatting, reference, and math commands that stay inside
 * prose paragraphs rather than acting as standalone block macros or separators.
 */
const inlineFormattingCommands = new Set([
  'text',
  'textbf',
  'textit',
  'texttt',
  'textrm',
  'textsf',
  'textsc',
  'textmd',
  'textup',
  'textsl',
  'textnormal',
  'textcolor',
  'emph',
  'underline',
  'href',
  'url',
  'mbox',
  'fbox',
  'colorbox',
  'cite',
  'citet',
  'citep',
  'autocite',
  'ref',
  'eqref',
  'pageref',
  'cref',
  'Cref',
  'autoref',
  'nameref',
  'footnote',
  'footnotetext',
  'ensuremath',
  'operatorname',
  'mathcal',
  'mathbb',
  'mathbf',
  'mathrm',
  'mathsf',
  'mathit',
  'mathtt',
  'mathfrak',
  'boldsymbol',
  'bm',
  'tilde',
  'hat',
  'bar',
  'vec',
  'overline',
  'overbrace',
  'underbrace',
  'sqrt',
  'frac',
  'dfrac',
  'tfrac',
]);

/** Non-rendering setup, counter, and metadata commands that separate
 * paragraphs without ever becoming copyable blocks themselves.
 */
const nonRenderingCommands = new Set([
  'addcontentsline',
  'addtocontents',
  'addtocounter',
  'addtolength',
  'bibliography',
  'bibliographystyle',
  'color',
  'definecolor',
  'documentclass',
  'fontsize',
  'glossary',
  'hspace',
  'hypersetup',
  'include',
  'index',
  'input',
  'label',
  'markboth',
  'markright',
  'newcommand',
  'newenvironment',
  'newtheorem',
  'numberwithin',
  'pagenumbering',
  'pagestyle',
  'pdfbookmark',
  'phantomsection',
  'providecommand',
  'refstepcounter',
  'renewcommand',
  'renewenvironment',
  'RequirePackage',
  'setcounter',
  'setlength',
  'setlist',
  'stepcounter',
  'thispagestyle',
  'usepackage',
]);

/** Math-internal environments that may appear inside inline macros without
 * making the macro a block-level layout element.
 */
const inlineMathEnvironments = new Set([
  'matrix',
  'pmatrix',
  'bmatrix',
  'Bmatrix',
  'vmatrix',
  'Vmatrix',
  'smallmatrix',
  'cases',
  'dcases',
  'rcases',
  'array',
  'aligned',
  'gathered',
  'split',
  'subarray',
  'math',
]);

/** Layout, heading, and paragraph commands indicating a custom macro sets its
 * own visual block.
 */
const blockMacroBodyCommand =
  /\\(?:par|vspace|vskip|addvspace|bigskip|medskip|smallskip|hrule|parbox|noindent|item|centerline|part|chapter|section|subsection|subsubsection|paragraph|subparagraph|notehead|proofstep|lecture|caption|captionof)\b/u;

/** Pure metadata/setup commands inside a macro body. */
const metadataBodyCommand =
  /\\(?:addcontentsline|addtocontents|setcounter|stepcounter|refstepcounter|addtocounter|gdef|xdef|def|edef|let|label|index|glossary|markboth|markright|pagestyle|thispagestyle|pagenumbering|hypersetup|pdfbookmark|phantomsection|definecolor|setlength|addtolength|write|immediate|typeout|message)\b/u;

/** Output/formatting commands indicating a non-block macro still typesets
 * inline content.
 */
const visibleInlineBodyCommand =
  /\\(?:href|url|text[a-z]*|emph|underline|math[a-z]*|mbox|fbox|colorbox|color|cite[a-z]*|ref|eqref|footnote|operatorname|ensuremath|bm|boldsymbol)\b/u;

/** What may precede a standalone discovered block macro on its opening line. */
const standaloneMacroLead =
  /^[ \t]*(?:\\(?:noindent|par|smallskip|medskip|bigskip)(?![A-Za-z@])[ \t]*)*$/u;

/** Displayed headings and their number of mandatory brace arguments (tried in
 * order when a command has variants such as 4- or 3-argument `\lecture`). A
 * starred form and optional arguments are allowed. Run-in headings such as
 * `\paragraph` are set with the text after them, so they are not blocks.
 */
const headingCommands: Readonly<Record<string, number | readonly number[]>> = {
  part: 1,
  chapter: 1,
  section: 1,
  subsection: 1,
  subsubsection: 1,
  notehead: 1,
  proofstep: 1,
  lecture: [4, 3],
};
/** Scaling/boxing wrappers that hold a diagram or table as their final brace
 * argument. TeX reads all arguments before typesetting them, so SyncTeX
 * attributes the wrapped diagram or table to the wrapper's closing line.
 */
const boxWrapperCommands: Readonly<Record<string, number>> = {
  resizebox: 3,
  scalebox: 2,
  adjustbox: 2,
};
/** What may follow a heading on its line when the heading is its own block. */
const headingLineRest = /^[ \t]*(?:\\label\{[^{}\n]*\}[ \t]*)?(?:%.*)?\r?$/u;
/** Captions and their number of mandatory brace arguments. A caption is set
 * as a paragraph of its own.
 */
const captionCommands: Readonly<Record<string, number>> = {
  caption: 1,
  captionof: 2,
};

export type SourceBlockKind =
  | 'display'
  | 'diagram'
  | 'table'
  | 'listing'
  | 'statement'
  | 'macro'
  | 'heading'
  | 'paragraph';

/** A source unit typeset as one self-contained visual block: a displayed
 * formula, diagram, table, listing, statement such as an `exercise` or a
 * paragraph led by `\textbf{Theorem 1.6.}`, heading, or paragraph, list item,
 * or caption. Offsets span from the opening delimiter, or a paragraph's first
 * character, to just after the end.
 */
export interface SourceBlock extends SourceLineRange {
  kind: SourceBlockKind;
  name: string;
  startOffset: number;
  endOffset: number;
  /** The start offset of the enclosing block this one stands in for when
   * that block is too tall: for a `part` of a paragraph, the paragraph's;
   * for the first paragraph of a longer statement, the statement's.
   */
  within?: number;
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

function skipSpaceAndComments(source: string, offset: number): number {
  let index = offset;
  while (index < source.length) {
    const ch = source[index];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      index += 1;
    } else if (ch === '%') {
      const end = source.indexOf('\n', index);
      if (end < 0) return source.length;
      index = end + 1;
    } else {
      break;
    }
  }
  return index;
}

/** Skip whitespace and `%` comments between consecutive arguments of an
 * unrecognized command, stopping if a blank line separates them.
 */
function skipArgGap(source: string, offset: number): number {
  let index = offset;
  let newlines = 0;
  while (index < source.length) {
    const ch = source[index];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      index += 1;
    } else if (ch === '\n') {
      newlines += 1;
      if (newlines > 1) return -1;
      index += 1;
    } else if (ch === '%') {
      const end = source.indexOf('\n', index);
      if (end < 0) return source.length;
      newlines += 1;
      if (newlines > 1) return -1;
      index = end + 1;
    } else {
      break;
    }
  }
  return index;
}

function macroEnd(
  source: string,
  offset: number,
  argumentCount: number,
): number | undefined {
  let index = offset;
  for (let argument = 0; argument < argumentCount; argument += 1) {
    index = skipSpaceAndComments(source, index);
    while (source[index] === '[') {
      const end = groupEnd(source, index, '[', ']');
      if (end === undefined) return undefined;
      index = skipSpaceAndComments(source, end);
    }
    if (source[index] !== '{') return undefined;
    const end = groupEnd(source, index, '{', '}');
    if (end === undefined) return undefined;
    index = end;
  }
  return index;
}

function countXparseMandatoryArgs(spec: string): number {
  let count = 0;
  let index = 0;
  while (index < spec.length) {
    const ch = spec[index];
    if (/\s|[+!]/u.test(ch)) {
      index += 1;
      continue;
    }
    if (ch === '>') {
      index += 1;
      if (spec[index] === '{') {
        const end = groupEnd(spec, index, '{', '}');
        if (end === undefined) break;
        index = end;
      }
      continue;
    }
    if (ch === 'm') {
      count += 1;
      index += 1;
      continue;
    }
    if (ch === 'o' || ch === 's' || ch === 'g' || ch === 'v') {
      index += 1;
      continue;
    }
    if (ch === 't') {
      index += 2;
      continue;
    }
    if (ch === 'O' || ch === 'G' || ch === 'e') {
      index += 1;
      if (spec[index] === '{') {
        const end = groupEnd(spec, index, '{', '}');
        if (end === undefined) break;
        index = end;
      }
      continue;
    }
    if (ch === 'd' || ch === 'r') {
      index += 3;
      continue;
    }
    if (ch === 'D' || ch === 'R') {
      index += 3;
      if (spec[index] === '{') {
        const end = groupEnd(spec, index, '{', '}');
        if (end === undefined) break;
        index = end;
      }
      continue;
    }
    if (ch === 'E') {
      index += 1;
      for (let group = 0; group < 2; group += 1) {
        if (spec[index] === '{') {
          const end = groupEnd(spec, index, '{', '}');
          if (end === undefined) return count;
          index = end;
        }
      }
      continue;
    }
    index += 1;
  }
  return count;
}

interface DiscoveredPreambleMacros {
  /** Custom macros whose bodies set their own block (name -> mandatory arg count). */
  blockMacros: Record<string, number>;
  /** Custom macros whose bodies set inline content (exempt from `commandOnly`). */
  inlineMacros: Set<string>;
}

/** Parse `\newcommand`/`\renewcommand`/`\providecommand` and `xparse`
 * `\NewDocumentCommand` definitions in preamble text, classifying macros with
 * at least one mandatory argument as block-level, inline, or metadata-only.
 */
function discoverPreambleMacros(
  preambleText: string,
  explicitMacros: Readonly<Record<string, number>>,
): DiscoveredPreambleMacros {
  const blockMacros: Record<string, number> = {};
  const inlineMacros = new Set<string>();
  if (!preambleText) return { blockMacros, inlineMacros };

  // Remove `%` comments while keeping newlines so blank lines in bodies remain.
  const uncommented = preambleText.replace(
    /(^|[^\\])((?:\\\\)*)%[^\n]*/gmu,
    '$1$2',
  );
  const raw = new Map<string, { mandatoryCount: number; body: string }>();

  const readDeclaredName = (
    text: string,
    offset: number,
  ): { name: string; end: number } | undefined => {
    let index = skipSpaceAndComments(text, offset);
    let braced = false;
    if (text[index] === '{') {
      braced = true;
      index = skipSpaceAndComments(text, index + 1);
    }
    const match = /^\\([A-Za-z@]+)/u.exec(text.slice(index));
    if (!match) return undefined;
    index += match[0].length;
    if (braced) {
      index = skipSpaceAndComments(text, index);
      if (text[index] !== '}') return undefined;
      index += 1;
    }
    return { name: match[1], end: index };
  };

  const classicDecl = /\\(?:newcommand|renewcommand|providecommand)\*?/gu;
  while (classicDecl.exec(uncommented)) {
    const nameToken = readDeclaredName(uncommented, classicDecl.lastIndex);
    if (!nameToken) continue;
    let index = skipSpaceAndComments(uncommented, nameToken.end);
    let argCount = 0;
    let hasDefault = false;
    if (uncommented[index] === '[') {
      const countEnd = groupEnd(uncommented, index, '[', ']');
      if (countEnd === undefined) continue;
      const countText = uncommented.slice(index + 1, countEnd - 1).trim();
      if (/^[0-9]$/u.test(countText)) {
        argCount = Number(countText);
        index = skipSpaceAndComments(uncommented, countEnd);
        if (uncommented[index] === '[') {
          const defaultEnd = groupEnd(uncommented, index, '[', ']');
          if (defaultEnd === undefined) continue;
          hasDefault = true;
          index = skipSpaceAndComments(uncommented, defaultEnd);
        }
      }
    }
    if (uncommented[index] !== '{') continue;
    const bodyEnd = groupEnd(uncommented, index, '{', '}');
    if (bodyEnd === undefined) continue;
    const mandatoryCount = hasDefault ? argCount - 1 : argCount;
    if (mandatoryCount >= 1) {
      raw.set(nameToken.name, {
        mandatoryCount,
        body: uncommented.slice(index + 1, bodyEnd - 1),
      });
    }
    classicDecl.lastIndex = bodyEnd;
  }

  const xparseDecl = /\\(?:New|Renew|Provide|Declare)DocumentCommand\b/gu;
  while (xparseDecl.exec(uncommented)) {
    const nameToken = readDeclaredName(uncommented, xparseDecl.lastIndex);
    if (!nameToken) continue;
    let index = skipSpaceAndComments(uncommented, nameToken.end);
    if (uncommented[index] !== '{') continue;
    const specEnd = groupEnd(uncommented, index, '{', '}');
    if (specEnd === undefined) continue;
    const spec = uncommented.slice(index + 1, specEnd - 1);
    index = skipSpaceAndComments(uncommented, specEnd);
    if (uncommented[index] !== '{') continue;
    const bodyEnd = groupEnd(uncommented, index, '{', '}');
    if (bodyEnd === undefined) continue;
    const mandatoryCount = countXparseMandatoryArgs(spec);
    if (mandatoryCount >= 1) {
      raw.set(nameToken.name, {
        mandatoryCount,
        body: uncommented.slice(index + 1, bodyEnd - 1),
      });
    }
    xparseDecl.lastIndex = bodyEnd;
  }

  const isProtected = (name: string): boolean =>
    Object.prototype.hasOwnProperty.call(explicitMacros, name) ||
    Object.prototype.hasOwnProperty.call(headingCommands, name) ||
    Object.prototype.hasOwnProperty.call(captionCommands, name) ||
    Object.prototype.hasOwnProperty.call(boxWrapperCommands, name) ||
    inlineFormattingCommands.has(name) ||
    nonRenderingCommands.has(name);

  const hasBlockEnvironment = (body: string): boolean => {
    for (const env of body.matchAll(/\\begin\s*\{([A-Za-z@]+\*?)\}/gu)) {
      const base = env[1].replace(/\*$/u, '');
      if (!inlineMathEnvironments.has(base)) return true;
    }
    return false;
  };

  const isDirectlyBlockBody = (body: string): boolean =>
    /\r?\n[ \t]*\r?\n/u.test(body) ||
    blockMacroBodyCommand.test(body) ||
    hasBlockEnvironment(body);

  const knownBlockNames = new Set(Object.keys(explicitMacros));
  for (const [name, info] of raw) {
    if (isProtected(name)) continue;
    if (isDirectlyBlockBody(info.body)) {
      blockMacros[name] = info.mandatoryCount;
      knownBlockNames.add(name);
    }
  }
  // Propagate through thin wrappers (e.g. `\newcommand{\myentry}[2]{\cventry{#1}{#2}}`).
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const [name, info] of raw) {
      if (isProtected(name) || knownBlockNames.has(name)) continue;
      for (const call of info.body.matchAll(/\\([A-Za-z@]+)/gu)) {
        if (knownBlockNames.has(call[1])) {
          blockMacros[name] = info.mandatoryCount;
          knownBlockNames.add(name);
          changed = true;
          break;
        }
      }
    }
    if (!changed) break;
  }

  for (const [name, info] of raw) {
    if (isProtected(name) || knownBlockNames.has(name)) continue;
    const trimmed = info.body.trim();
    if (!trimmed) continue;
    if (
      metadataBodyCommand.test(trimmed) &&
      !visibleInlineBodyCommand.test(trimmed)
    ) {
      continue;
    }
    inlineMacros.add(name);
  }

  return { blockMacros, inlineMacros };
}

/** Every copyable block in a LaTeX source, ordered by position: displayed
 * formulas, diagrams, tables, listings, statement environments such as
 * `exercise`, headings, captions, block macros, and the paragraphs and
 * statements of `findParagraphs`. Other environments, such as proofs
 * and lists, are not blocks, but the blocks inside them are. A formula inside an
 * exercise is a block of its own. Nothing inside a formula, diagram, table,
 * or block macro is: TeX typesets a macro's arguments only after reading all
 * of them, so SyncTeX cannot place blocks inside them. Blocks before
 * `\begin{document}` are ignored when the file has one.
 */
export function findSourceBlocks(
  source: string,
  macros: Readonly<Record<string, number>> = DEFAULT_BLOCK_MACROS,
  options?: SourceBlockOptions,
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

  const documentMatch = /^[^%\n]*\\begin\s*\{document\}/mu.exec(source);
  const ownPreamble = documentMatch
    ? source.slice(0, documentMatch.index)
    : source;
  const combinedPreamble = options?.macroPreamble
    ? `${options.macroPreamble}\n${ownPreamble}`
    : ownPreamble;
  const {
    blockMacros: discoveredBlockMacros,
    inlineMacros: discoveredInlineMacros,
  } = discoverPreambleMacros(combinedPreamble, macros);

  const blocks: SourceBlock[] = [];
  const stack: OpenBlock[] = [];
  let inBody = !documentMatch;
  let bodyStartLine = 0;
  const skipped: SourceLineRange[] = [];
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
      if (base === 'document') {
        inBody = true;
        bodyStartLine = lineAt(start);
      }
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
        } else {
          skipped.push({
            startLine: lineAt(start),
            endLine: lineAt(tokens.lastIndex - 1),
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
      Object.prototype.hasOwnProperty.call(headingCommands, value.slice(1))
    ) {
      // SyncTeX credits a heading and text after it on its line to the same
      // line, so such a heading starts the paragraph instead.
      const offset =
        tokens.lastIndex + (source[tokens.lastIndex] === '*' ? 1 : 0);
      const spec = headingCommands[value.slice(1)];
      const counts: readonly number[] =
        typeof spec === 'number' ? [spec] : spec;
      let end: number | undefined;
      for (const count of counts) {
        const candidate = macroEnd(source, offset, count);
        if (candidate === undefined) continue;
        const lineEnd = source.indexOf('\n', candidate);
        if (
          headingLineRest.test(
            source.slice(candidate, lineEnd < 0 ? undefined : lineEnd),
          )
        ) {
          end = candidate;
          break;
        }
      }
      if (end === undefined) continue;
      blocks.push({
        kind: 'heading',
        name: value.slice(1),
        startLine: lineAt(start),
        endLine: lineAt(end - 1),
        startOffset: start,
        endOffset: end,
      });
      tokens.lastIndex = end;
    } else if (
      canOpenBlock &&
      Object.prototype.hasOwnProperty.call(boxWrapperCommands, value.slice(1))
    ) {
      const offset =
        tokens.lastIndex + (source[tokens.lastIndex] === '*' ? 1 : 0);
      const end = macroEnd(source, offset, boxWrapperCommands[value.slice(1)]);
      if (end === undefined) continue;
      const body = source.slice(offset, end).replace(/(^|[^\\])%.*$/gmu, '$1');
      let wrapped: { kind: 'diagram' | 'table'; name: string } | undefined;
      for (const match of body.matchAll(/\\begin\s*\{([A-Za-z@]+\*?)\}/gu)) {
        const base = match[1].replace(/\*$/u, '');
        if (blockDiagramEnvironments.has(base)) {
          wrapped = { kind: 'diagram', name: match[1] };
          break;
        }
        if (tableEnvironments.has(base)) {
          wrapped = { kind: 'table', name: match[1] };
          break;
        }
      }
      if (!wrapped) continue;
      blocks.push({
        kind: wrapped.kind,
        name: wrapped.name,
        startLine: lineAt(start),
        endLine: lineAt(end - 1),
        startOffset: start,
        endOffset: end,
      });
      tokens.lastIndex = end;
    } else if (
      canOpenBlock &&
      Object.prototype.hasOwnProperty.call(captionCommands, value.slice(1))
    ) {
      const offset =
        tokens.lastIndex + (source[tokens.lastIndex] === '*' ? 1 : 0);
      const end = macroEnd(source, offset, captionCommands[value.slice(1)]);
      if (end === undefined) continue;
      blocks.push({
        kind: 'paragraph',
        name: 'caption',
        startLine: lineAt(start),
        endLine: lineAt(end - 1),
        startOffset: start,
        endOffset: end,
      });
      tokens.lastIndex = end;
    } else if (
      canOpenBlock &&
      Object.prototype.hasOwnProperty.call(macros, value.slice(1))
    ) {
      const offset =
        tokens.lastIndex + (source[tokens.lastIndex] === '*' ? 1 : 0);
      const end = macroEnd(source, offset, macros[value.slice(1)]);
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
    } else if (
      canOpenBlock &&
      Object.prototype.hasOwnProperty.call(
        discoveredBlockMacros,
        value.slice(1),
      )
    ) {
      const lineStart = source.lastIndexOf('\n', start - 1) + 1;
      if (!standaloneMacroLead.test(source.slice(lineStart, start))) continue;
      const offset =
        tokens.lastIndex + (source[tokens.lastIndex] === '*' ? 1 : 0);
      const end = macroEnd(
        source,
        offset,
        discoveredBlockMacros[value.slice(1)],
      );
      if (end === undefined) continue;
      const lineEnd = source.indexOf('\n', end);
      if (
        !headingLineRest.test(
          source.slice(end, lineEnd < 0 ? undefined : lineEnd),
        )
      ) {
        continue;
      }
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
  closeMacros(source.length);
  blocks.push(
    ...findParagraphs(
      source,
      lineStarts,
      blocks,
      skipped,
      bodyStartLine,
      discoveredInlineMacros,
    ),
  );
  return blocks.sort(
    (left, right) =>
      left.startOffset - right.startOffset || right.endOffset - left.endOffset,
  );
}

/** Lines that end a paragraph and belong to none: headings, environment
 * boundaries, and vertical spacing.
 */
const paragraphBreak = new RegExp(
  String.raw`^\s*(?:\\(?:begin|end)\s*\{|\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|notehead|proofstep|caption|captionof|maketitle|tableofcontents|newpage|clearpage|pagebreak|par|bigskip|medskip|smallskip|vspace|vskip|item)\b)`,
  'u',
);
/** Match the leading command of a line holding an unrecognized command call. */
const leadingCommand = /^([ \t]*)\\([A-Za-z@]+)\*?/u;
/** A heading opening a line, displayed or run-in. */
const headingStart = new RegExp(
  String.raw`^\s*\\(?:${[...Object.keys(headingCommands), 'paragraph', 'subparagraph'].join('|')})\b`,
  'u',
);
/** Environments whose opening argument is typeset as a run-in heading on
 * the same visual line as their first paragraph.
 */
const runInEnvironmentStart = /^\s*\\begin\s*\{(?:parag|subparag)\*?\}/u;
/** Lines that neither start nor end a paragraph. */
const paragraphIgnorable = /^\s*(?:%.*|\\label\{[^{}]*\}\s*(?:%.*)?)$/u;
/** Vertical spacing and environment delimiters that may lead a line before
 * its text, as in `\par\medskip\noindent\textbf{Theorem 1.6.}` or
 * `\begin{quote}\small ...`.
 */
const leadingBreaks = new RegExp(
  String.raw`^\s*(?:(?:\\(?:par|noindent|indent|smallskip|medskip|bigskip|newpage|clearpage|pagebreak|centering)(?![A-Za-z@])|\\vspace\*?\s*\{[^{}\n]*\}|\\(?:begin|end)\s*\{[^{}\n]*\}(?:\s*\[[^\]\n]*\]|\s*\{(?:[^{}\n]|\{[^{}\n]*\})*\})*)\s*)+`,
  'u',
);
/** A bold or emphasized lead naming a statement or a proof, such as
 * `\textbf{Theorem 1.6.}`.
 */
const statementLead =
  /^\\(?:textbf|textsc|textit|emph)\{\s*(Theorem|Lemma|Proposition|Corollary|Definition|Claim|Conjecture|Exercise|Example|Remark|Algorithm|Fact|Observation|Problem|Proof)\b/u;

/** Whether `text` contains a closed, non-empty inline math span (`$...$` or
 * `\(...\)`). Display delimiters (`$$`, `\[`), escaped `$`, and unclosed `$`
 * are ignored.
 */
function hasInlineMath(text: string): boolean {
  let mode: '$' | '\\(' | undefined;
  let hasNonSpace = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '\\') {
      const next = text[index + 1];
      if (next === undefined) break;
      if (!mode && next === '(') {
        mode = '\\(';
        hasNonSpace = false;
      } else if (mode === '\\(' && next === ')') {
        if (hasNonSpace) return true;
        mode = undefined;
      } else if (mode) {
        hasNonSpace = true;
      }
      index += 1;
    } else if (character === '$') {
      if (text[index + 1] === '$') {
        index += 1;
        continue;
      }
      if (mode === '$') {
        if (hasNonSpace) return true;
        mode = undefined;
      } else if (!mode) {
        mode = '$';
        hasNonSpace = false;
      }
    } else if (mode && !/\s/u.test(character)) {
      hasNonSpace = true;
    }
  }
  return false;
}

/** Paragraphs and list items between blank lines, headings, and environment
 * boundaries, as TeX would set them. A displayed formula belongs to the
 * paragraph around it; other blocks, such as diagrams, separate paragraphs.
 * A paragraph that is only one block, or has no visible content, is not
 * offered.
 *
 * A paragraph led by a statement name, such as `\textbf{Theorem 1.6.}`, opens
 * a statement running to the first blank line outside the environments
 * opened in it, so a definition with a list is one block. The statement
 * replaces that paragraph, which is offered only when the statement is too
 * tall.
 */
function findParagraphs(
  source: string,
  lineStarts: readonly number[],
  blocks: readonly SourceBlock[],
  skipped: readonly SourceLineRange[],
  bodyStartLine: number,
  discoveredInlineMacros: ReadonlySet<string>,
): SourceBlock[] {
  const lines = source.split('\n');
  // 0: ordinary, 1: inside a displayed formula, 2: separator.
  const role = new Uint8Array(lines.length + 2);
  for (const block of blocks) {
    if (block.kind === 'statement') continue;
    for (let line = block.startLine; line <= block.endLine; line += 1) {
      role[line] = block.kind === 'display' ? Math.max(role[line], 1) : 2;
    }
  }
  for (const range of skipped) {
    for (let line = range.startLine; line <= range.endLine; line += 1) {
      role[line] = 2;
    }
  }
  const paragraphs: SourceBlock[] = [];
  const displays = blocks.filter((block) => block.kind === 'display');
  const statements = blocks.filter((block) => block.kind === 'statement');
  const enclosingStatement = (
    startOffset: number,
    endOffset: number,
  ): SourceBlock | undefined => {
    let best: SourceBlock | undefined;
    for (const statement of statements) {
      if (
        statement.startOffset <= startOffset &&
        endOffset <= statement.endOffset &&
        (!best ||
          statement.endOffset - statement.startOffset <
            best.endOffset - best.startOffset)
      ) {
        best = statement;
      }
    }
    return best;
  };
  const hasContent = (from: number, to: number, isItem = false): boolean => {
    const visible = source
      .slice(from, to)
      .replace(/(^|[^\\])%.*$/gmu, '$1')
      .replace(/\\(?:label|ref|eqref|cite|begin|end)\{[^{}]*\}/gu, '');
    if (hasInlineMath(visible)) return true;
    const stripped = visible.replace(/\\[A-Za-z@]+/gu, '');
    if (/\p{L}{2}/u.test(stripped)) return true;
    return isItem && /[\p{L}\d]/u.test(stripped);
  };
  const lineAt = (offset: number): number => {
    let line = 1;
    while (line < lineStarts.length && lineStarts[line] <= offset) line += 1;
    return line;
  };
  const textStart = (line: number): number =>
    lineStarts[line - 1] + (/^[ \t]*/u.exec(lines[line - 1])?.[0].length ?? 0);
  const textEnd = (line: number): number =>
    lineStarts[line - 1] + lines[line - 1].replace(/\s+$/u, '').length;
  const leadOf = (text: string): string | undefined =>
    statementLead.exec(
      text.slice(leadingBreaks.exec(text)?.[0].length ?? 0),
    )?.[1];
  /** The last line of a statement led on `start`: before the first blank
   * line outside environments opened in it, the next heading, statement or
   * proof, or the end of an environment enclosing it.
   */
  const statementEnd = (start: number): number => {
    let depth = 0;
    let end = start;
    for (let line = start; line <= lines.length; line += 1) {
      const text = lines[line - 1];
      if (/^\s*$/u.test(text)) {
        if (depth === 0 && role[line] === 0) break;
        continue;
      }
      if (
        line > start &&
        depth === 0 &&
        (leadOf(text) ||
          headingStart.test(text) ||
          /^\s*\\begin\s*\{proof\}/u.test(text))
      ) {
        break;
      }
      if (role[line] === 0) {
        const code = text.replace(/(^|[^\\])%.*$/u, '$1');
        depth +=
          (code.match(/\\begin\s*\{/gu) ?? []).length -
          (code.match(/\\end\s*\{/gu) ?? []).length;
        if (depth < 0) break;
      }
      if (!paragraphIgnorable.test(text)) end = line;
    }
    return end;
  };
  /** Parse an unrecognized standalone command invocation starting on `line`
   * (such as `\cventry{...}\n  {...}` from an external class) across all of
   * its consecutive `[...]` / `{...}` arguments, stopping at blank lines.
   */
  const standaloneCommandAt = (
    line: number,
  ):
    | {
        name: string;
        indent: number;
        startOffset: number;
        endOffset: number;
        startLine: number;
        endLine: number;
        braceArgs: number;
      }
    | undefined => {
    const text = lines[line - 1];
    const lead = leadingCommand.exec(text);
    if (!lead) return undefined;
    const indent = lead[1].length;
    const name = lead[2];
    if (
      inlineFormattingCommands.has(name) ||
      discoveredInlineMacros.has(name)
    ) {
      return undefined;
    }
    const startOffset = lineStarts[line - 1] + indent;
    let cursor = lineStarts[line - 1] + lead[0].length;
    let lastEnd = cursor;
    let braceArgs = 0;
    while (cursor < source.length) {
      const next = skipArgGap(source, cursor);
      if (next < 0 || next >= source.length) break;
      const ch = source[next];
      if (ch === '[') {
        const end = groupEnd(source, next, '[', ']');
        if (end === undefined) return undefined;
        cursor = end;
        lastEnd = end;
      } else if (ch === '{') {
        const end = groupEnd(source, next, '{', '}');
        if (end === undefined) return undefined;
        braceArgs += 1;
        cursor = end;
        lastEnd = end;
      } else {
        break;
      }
    }
    if (braceArgs === 0) return undefined;
    const lineEnd = source.indexOf('\n', lastEnd);
    if (
      !headingLineRest.test(
        source.slice(lastEnd, lineEnd < 0 ? undefined : lineEnd),
      )
    ) {
      return undefined;
    }
    const endLine = lineAt(Math.max(startOffset, lastEnd - 1));
    for (let currentLine = line; currentLine <= endLine; currentLine += 1) {
      if (role[currentLine] === 2) return undefined;
    }
    return {
      name,
      indent,
      startOffset,
      endOffset: lastEnd,
      startLine: line,
      endLine,
      braceArgs,
    };
  };
  let first = 0;
  let last = 0;
  const finish = (): void => {
    if (first === 0) return;
    const startOffset = textStart(first);
    const endOffset = textEnd(last);
    const lead = leadOf(lines[first - 1]);
    first = 0;
    const covered = blocks.some(
      (block) =>
        block.kind !== 'statement' &&
        block.startOffset <= startOffset &&
        endOffset <= block.endOffset,
    );
    const isItem = /^\s*\\item\b/u.test(source.slice(startOffset, endOffset));
    if (covered || !hasContent(startOffset, endOffset, isItem)) return;
    const enclosing = enclosingStatement(startOffset, endOffset);
    const paragraph: SourceBlock = {
      kind: 'paragraph',
      name: isItem ? 'item' : 'paragraph',
      startLine: lineAt(startOffset),
      endLine: lineAt(endOffset - 1),
      startOffset,
      endOffset,
      ...(enclosing ? { within: enclosing.startOffset } : {}),
    };
    if (lead && lead !== 'Proof') {
      const end = statementEnd(paragraph.startLine);
      const statementEndOffset = textEnd(end);
      paragraphs.push({
        kind: 'statement',
        name: lead.toLowerCase(),
        startLine: paragraph.startLine,
        endLine: end,
        startOffset,
        endOffset: statementEndOffset,
        ...(enclosing ? { within: enclosing.startOffset } : {}),
      });
      if (statementEndOffset > endOffset) {
        paragraphs.push({ ...paragraph, within: startOffset });
      } else if (statementEndOffset < endOffset) {
        paragraphs.push(paragraph);
      }
    } else {
      paragraphs.push(paragraph);
    }
    // Parts of a paragraph with formulas: the text leading into each
    // formula together with it, and the text after the last one. They are
    // offered when the whole paragraph is too long.
    let partStart = startOffset;
    const parts: SourceBlock[] = [];
    const addPart = (to: number): void => {
      if (hasContent(partStart, to)) {
        parts.push({
          kind: 'paragraph',
          name: 'part',
          startLine: lineAt(partStart),
          endLine: lineAt(to - 1),
          startOffset: partStart,
          endOffset: to,
          within: startOffset,
        });
      }
    };
    for (const display of displays) {
      if (display.startOffset < partStart || display.endOffset > endOffset) {
        continue;
      }
      if (hasContent(partStart, display.startOffset)) {
        addPart(display.endOffset);
      }
      partStart =
        display.endLine < lines.length
          ? textStart(display.endLine + 1)
          : endOffset;
    }
    if (parts.length > 0 && partStart < endOffset) addPart(endOffset);
    if (parts.length > 1) paragraphs.push(...parts);
  };
  for (let line = bodyStartLine + 1; line <= lines.length; line += 1) {
    const text = lines[line - 1];
    if (role[line] === 1) {
      if (first === 0) first = line;
      last = line;
    } else if (role[line] === 2 || /^\s*$/u.test(text)) {
      finish();
    } else if (paragraphIgnorable.test(text)) {
      continue;
    } else if (paragraphBreak.test(text)) {
      finish();
      // A list item starts a paragraph of its own, and so do a heading with
      // text on its line, a run-in heading such as `\paragraph{Convexity.}`
      // on the line before its text, and text after vertical spacing or an
      // environment delimiter.
      const leading = leadingBreaks.exec(text)?.[0].length ?? 0;
      if (
        /^\s*\\item\b/u.test(text) ||
        headingStart.test(text) ||
        runInEnvironmentStart.test(text) ||
        hasContent(lineStarts[line - 1] + leading, textEnd(line))
      ) {
        first = line;
        last = line;
      }
    } else {
      const command = standaloneCommandAt(line);
      if (command) {
        // An indented single-argument unknown command inside an open paragraph
        // or list item (such as `\link{...}` from an external style) continues
        // that item rather than breaking it.
        const firstIndent =
          first > 0 ? (/^[ \t]*/u.exec(lines[first - 1])?.[0].length ?? 0) : 0;
        const continuesItem =
          first > 0 &&
          !nonRenderingCommands.has(command.name) &&
          command.braceArgs === 1 &&
          command.startLine === command.endLine &&
          command.indent > firstIndent;
        if (continuesItem) {
          last = line;
        } else {
          finish();
          if (
            !nonRenderingCommands.has(command.name) &&
            hasContent(command.startOffset, command.endOffset)
          ) {
            paragraphs.push({
              kind: 'macro',
              name: command.name,
              startLine: command.startLine,
              endLine: command.endLine,
              startOffset: command.startOffset,
              endOffset: command.endOffset,
            });
          }
          line = command.endLine;
        }
      } else {
        if (first === 0) first = line;
        last = line;
      }
    }
  }
  finish();
  return paragraphs;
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
