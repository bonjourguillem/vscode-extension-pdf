const DEFAULT_CONTEXT_LINES = 16;
const MINIMUM_MATCH_LENGTH = 3;
const MAX_APPROXIMATE_SPAN_LINES = 12;
const APPROXIMATE_MATCH_THRESHOLD = 0.82;
const MAX_MACRO_EXPANSION_DEPTH = 12;
const MAX_BALANCE_EXTENSION = 4096;

interface SourceSpan {
  start: number;
  end: number;
}

interface NormalizedSource {
  text: string;
  spans: SourceSpan[];
}

interface ParsedGroup {
  content: string;
  end: number;
}

interface ParsedCommand {
  name: string;
  end: number;
}

interface MacroDefinition {
  body: string;
  argumentCount: number;
  defaultArgument?: string;
}

export interface LatexSourceMatch {
  startOffset: number;
  endOffset: number;
  confidence: number;
  exact: boolean;
}

const symbolCommands: Readonly<Record<string, string>> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ϵ',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  varpi: 'ϖ',
  rho: 'ρ',
  varrho: 'ϱ',
  sigma: 'σ',
  varsigma: 'ς',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'φ',
  varphi: 'ϕ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Upsilon: 'Υ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  in: '∈',
  notin: '∉',
  ni: '∋',
  subset: '⊂',
  supset: '⊃',
  subseteq: '⊆',
  supseteq: '⊇',
  cup: '∪',
  cap: '∩',
  emptyset: '∅',
  varnothing: '∅',
  times: '×',
  cdot: '⋅',
  pm: '±',
  mp: '∓',
  div: '÷',
  le: '≤',
  leq: '≤',
  ge: '≥',
  geq: '≥',
  ne: '≠',
  neq: '≠',
  approx: '≈',
  equiv: '≡',
  sim: '∼',
  simeq: '≃',
  propto: '∝',
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  mapsto: '↦',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  Leftrightarrow: '⇔',
  iff: '⇔',
  land: '∧',
  wedge: '∧',
  lor: '∨',
  vee: '∨',
  neg: '¬',
  lnot: '¬',
  forall: '∀',
  exists: '∃',
  bot: '⊥',
  top: '⊤',
  models: '⊨',
  vDash: '⊨',
  vdash: '⊢',
  dashv: '⊣',
  perp: '⟂',
  parallel: '∥',
  mid: '∣',
  sum: '∑',
  prod: '∏',
  int: '∫',
  partial: '∂',
  nabla: '∇',
  infty: '∞',
  sqrt: '√',
  ldots: '...',
  dots: '...',
  cdots: '...',
  ellipsis: '...',
  lbrace: '{',
  rbrace: '}',
  langle: '⟨',
  rangle: '⟩',
  vert: '|',
  Vert: '‖',
};

const transparentCommands = new Set([
  'mathbf',
  'mathbb',
  'mathcal',
  'mathfrak',
  'mathit',
  'mathrm',
  'mathsf',
  'mathtt',
  'mathnormal',
  'operatorname',
  'text',
  'textrm',
  'textsf',
  'texttt',
  'textbf',
  'textit',
  'textsl',
  'textsc',
  'textnormal',
  'emph',
  'underline',
  'overline',
  'widehat',
  'widetilde',
  'hat',
  'tilde',
  'bar',
  'vec',
  'dot',
  'ddot',
  'boldsymbol',
  'bm',
  'ensuremath',
  'mbox',
  'hbox',
  'fbox',
  'boxed',
  'section',
  'subsection',
  'subsubsection',
  'paragraph',
  'subparagraph',
  'chapter',
  'title',
  'author',
  'caption',
  'item',
  'frac',
  'dfrac',
  'tfrac',
  'binom',
]);

const invisibleCommands = new Set([
  'begin',
  'end',
  'label',
  'index',
  'hypertarget',
  'phantomsection',
  'nonumber',
  'notag',
  'noindent',
  'centering',
  'displaystyle',
  'textstyle',
  'scriptstyle',
  'scriptscriptstyle',
  'left',
  'right',
  'middle',
  'big',
  'Big',
  'bigg',
  'Bigg',
  'bigl',
  'bigr',
  'Bigl',
  'Bigr',
  'biggl',
  'biggr',
  'Biggl',
  'Biggr',
  'quad',
  'qquad',
  'enspace',
  'enskip',
  'thinspace',
  'medspace',
  'thickspace',
  'hfill',
  'vfill',
  'newline',
  'linebreak',
  'pagebreak',
  'allowbreak',
]);

const commandsWithInvisibleArgument = new Set([
  'begin',
  'end',
  'label',
  'index',
  'hspace',
  'hspace*',
  'vspace',
  'vspace*',
  'rule',
]);

const twoArgumentTransparentCommands = new Set([
  'frac',
  'dfrac',
  'tfrac',
  'binom',
]);

const transparentCommandsWithoutArguments = new Set(['item']);

function skipWhitespace(text: string, start: number): number {
  let index = start;
  while (index < text.length && /\s/u.test(text[index])) {
    index += 1;
  }
  return index;
}

function readCommand(text: string, start: number): ParsedCommand | undefined {
  if (text[start] !== '\\' || start + 1 >= text.length) {
    return undefined;
  }
  let end = start + 1;
  if (/[A-Za-z@]/u.test(text[end])) {
    end += 1;
    while (end < text.length && /[A-Za-z@]/u.test(text[end])) {
      end += 1;
    }
  } else {
    end += 1;
  }
  return { name: text.slice(start + 1, end), end };
}

function readDelimitedGroup(
  text: string,
  start: number,
  opening: string,
  closing: string,
): ParsedGroup | undefined {
  if (text[start] !== opening) {
    return undefined;
  }
  let depth = 1;
  let index = start + 1;
  while (index < text.length) {
    if (text[index] === '\\') {
      const escaped = readCommand(text, index);
      index = escaped?.end ?? index + 1;
      continue;
    }
    if (text[index] === opening) {
      depth += 1;
    } else if (text[index] === closing) {
      depth -= 1;
      if (depth === 0) {
        return { content: text.slice(start + 1, index), end: index + 1 };
      }
    }
    index += 1;
  }
  return undefined;
}

function readRequiredArgument(
  text: string,
  start: number,
): ParsedGroup | undefined {
  const argumentStart = skipWhitespace(text, start);
  const group = readDelimitedGroup(text, argumentStart, '{', '}');
  if (group) {
    return group;
  }
  const command = readCommand(text, argumentStart);
  if (command) {
    return {
      content: text.slice(argumentStart, command.end),
      end: command.end,
    };
  }
  if (argumentStart < text.length) {
    return {
      content: text[argumentStart],
      end: argumentStart + 1,
    };
  }
  return undefined;
}

function readMacroName(text: string, start: number): ParsedCommand | undefined {
  const nameStart = skipWhitespace(text, start);
  const grouped = readDelimitedGroup(text, nameStart, '{', '}');
  if (grouped) {
    const innerStart = skipWhitespace(grouped.content, 0);
    const command = readCommand(grouped.content, innerStart);
    if (
      command &&
      skipWhitespace(grouped.content, command.end) === grouped.content.length
    ) {
      return { name: command.name, end: grouped.end };
    }
    return undefined;
  }
  return readCommand(text, nameStart);
}

function collectMacroDefinitions(source: string): Map<string, MacroDefinition> {
  const definitions = new Map<string, MacroDefinition>();
  const declarationPattern = /\\(newcommand|renewcommand|providecommand)\*?/gu;
  while (declarationPattern.exec(source)) {
    const macro = readMacroName(source, declarationPattern.lastIndex);
    if (!macro) {
      continue;
    }
    let index = skipWhitespace(source, macro.end);
    let argumentCount = 0;
    let defaultArgument: string | undefined;
    const count = readDelimitedGroup(source, index, '[', ']');
    if (count && /^[0-9]$/u.test(count.content.trim())) {
      argumentCount = Number(count.content.trim());
      index = skipWhitespace(source, count.end);
      const defaultValue = readDelimitedGroup(source, index, '[', ']');
      if (defaultValue) {
        defaultArgument = defaultValue.content;
        index = skipWhitespace(source, defaultValue.end);
      }
    }
    const body = readDelimitedGroup(source, index, '{', '}');
    if (!body) {
      continue;
    }
    definitions.set(macro.name, {
      body: body.content,
      argumentCount,
      defaultArgument,
    });
    declarationPattern.lastIndex = body.end;
  }

  const primitivePattern = /\\(?:def|gdef|edef|xdef)\s*/gu;
  while (primitivePattern.exec(source)) {
    const macro = readCommand(source, primitivePattern.lastIndex);
    if (!macro) {
      continue;
    }
    let index = macro.end;
    let argumentCount = 0;
    while (index < source.length && source[index] !== '{') {
      const parameter = /^#([1-9])/u.exec(source.slice(index));
      if (parameter) {
        argumentCount = Math.max(argumentCount, Number(parameter[1]));
        index += parameter[0].length;
      } else {
        index += 1;
      }
    }
    const body = readDelimitedGroup(source, index, '{', '}');
    if (!body) {
      continue;
    }
    definitions.set(macro.name, { body: body.content, argumentCount });
    primitivePattern.lastIndex = body.end;
  }
  return definitions;
}

function normalizeVisibleText(value: string): string {
  let normalized = value.normalize('NFKC');
  normalized = normalized
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/gu, '')
    .replace(/\s+/gu, '')
    .replace(/[\u2010-\u2015\u2212]/gu, '-')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u201C\u201D]/gu, '"')
    .replace(/\u2026/gu, '...')
    .replace(/\u00A0/gu, '');
  return normalized;
}

export function normalizePdfSelection(value: string): string {
  return normalizeVisibleText(value);
}

function substituteMacroArguments(body: string, arguments_: string[]): string {
  return body.replace(/#([1-9])/gu, (_match, number: string) => {
    return arguments_[Number(number) - 1] ?? '';
  });
}

function normalizeLatexSource(
  source: string,
  baseOffset: number,
  definitions: ReadonlyMap<string, MacroDefinition>,
): NormalizedSource {
  const values: string[] = [];
  const spans: SourceSpan[] = [];

  const emit = (value: string, start: number, end: number): void => {
    const normalized = normalizeVisibleText(value);
    for (const character of normalized) {
      values.push(character);
      spans.push({ start, end });
    }
  };

  const visit = (
    fragment: string,
    fragmentOffset: number,
    fixedOrigin: SourceSpan | undefined,
    depth: number,
    expansionStack: ReadonlySet<string>,
  ): void => {
    let index = 0;
    while (index < fragment.length) {
      const character = fragment[index];
      const origin = (start: number, end: number): SourceSpan =>
        fixedOrigin ?? {
          start: fragmentOffset + start,
          end: fragmentOffset + end,
        };

      if (character === '%') {
        while (index < fragment.length && fragment[index] !== '\n') {
          index += 1;
        }
        continue;
      }
      if (/\s/u.test(character) || '{}$&_~'.includes(character)) {
        index += 1;
        continue;
      }
      if (character === '^') {
        index += 1;
        continue;
      }
      if (fragment.startsWith('---', index)) {
        const sourceSpan = origin(index, index + 3);
        emit('-', sourceSpan.start, sourceSpan.end);
        index += 3;
        continue;
      }
      if (fragment.startsWith('--', index)) {
        const sourceSpan = origin(index, index + 2);
        emit('-', sourceSpan.start, sourceSpan.end);
        index += 2;
        continue;
      }
      if (
        fragment.startsWith('``', index) ||
        fragment.startsWith("''", index)
      ) {
        const sourceSpan = origin(index, index + 2);
        emit('"', sourceSpan.start, sourceSpan.end);
        index += 2;
        continue;
      }
      if (character !== '\\') {
        const sourceSpan = origin(index, index + 1);
        emit(character, sourceSpan.start, sourceSpan.end);
        index += 1;
        continue;
      }

      const commandStart = index;
      const command = readCommand(fragment, index);
      if (!command) {
        index += 1;
        continue;
      }
      index = command.end;
      const commandOrigin = origin(commandStart, command.end);

      if (command.name === '\\' || ',;!: '.includes(command.name)) {
        continue;
      }
      if ('{}%$&#_'.includes(command.name)) {
        emit(command.name, commandOrigin.start, commandOrigin.end);
        continue;
      }

      const definition = definitions.get(command.name);
      if (
        definition &&
        depth < MAX_MACRO_EXPANSION_DEPTH &&
        !expansionStack.has(command.name)
      ) {
        const arguments_: string[] = [];
        let invocationEnd = index;
        if (definition.defaultArgument !== undefined) {
          const optionalStart = skipWhitespace(fragment, index);
          const optional = readDelimitedGroup(
            fragment,
            optionalStart,
            '[',
            ']',
          );
          if (optional) {
            arguments_.push(optional.content);
            index = optional.end;
            invocationEnd = optional.end;
          } else {
            arguments_.push(definition.defaultArgument);
          }
        }
        while (arguments_.length < definition.argumentCount) {
          const argument = readRequiredArgument(fragment, index);
          if (!argument) {
            break;
          }
          arguments_.push(argument.content);
          index = argument.end;
          invocationEnd = argument.end;
        }
        if (arguments_.length === definition.argumentCount) {
          const invocationOrigin = origin(commandStart, invocationEnd);
          const expanded = substituteMacroArguments(
            definition.body,
            arguments_,
          );
          const nextStack = new Set(expansionStack);
          nextStack.add(command.name);
          visit(expanded, 0, invocationOrigin, depth + 1, nextStack);
          continue;
        }
      }

      if (command.name === 'sqrt') {
        const optionalStart = skipWhitespace(fragment, index);
        const optional = readDelimitedGroup(fragment, optionalStart, '[', ']');
        if (optional) {
          index = optional.end;
        }
        const argument = readRequiredArgument(fragment, index);
        if (argument) {
          index = argument.end;
          const invocationOrigin = origin(commandStart, argument.end);
          emit('√', invocationOrigin.start, invocationOrigin.end);
          visit(
            argument.content,
            0,
            invocationOrigin,
            depth + 1,
            expansionStack,
          );
          continue;
        }
      }

      const symbol = symbolCommands[command.name];
      if (symbol !== undefined) {
        emit(symbol, commandOrigin.start, commandOrigin.end);
        continue;
      }
      if (commandsWithInvisibleArgument.has(command.name)) {
        const argument = readRequiredArgument(fragment, index);
        if (argument) {
          index = argument.end;
        }
        continue;
      }
      if (invisibleCommands.has(command.name)) {
        continue;
      }
      if (transparentCommands.has(command.name)) {
        if (transparentCommandsWithoutArguments.has(command.name)) {
          continue;
        }
        let argumentStart = skipWhitespace(fragment, index);
        const optional = readDelimitedGroup(fragment, argumentStart, '[', ']');
        if (optional) {
          argumentStart = skipWhitespace(fragment, optional.end);
        }
        const argumentCount = twoArgumentTransparentCommands.has(command.name)
          ? 2
          : 1;
        const arguments_: ParsedGroup[] = [];
        let invocationEnd = index;
        for (
          let argumentIndex = 0;
          argumentIndex < argumentCount;
          argumentIndex += 1
        ) {
          const argument = readRequiredArgument(fragment, argumentStart);
          if (!argument) {
            break;
          }
          arguments_.push(argument);
          argumentStart = argument.end;
          invocationEnd = argument.end;
        }
        if (arguments_.length === argumentCount) {
          index = invocationEnd;
          const invocationOrigin = origin(commandStart, invocationEnd);
          for (const argument of arguments_) {
            visit(
              argument.content,
              0,
              invocationOrigin,
              depth + 1,
              expansionStack,
            );
          }
        }
        continue;
      }

      // Unknown commands cannot be rendered faithfully without TeX. Keeping the
      // command name is useful for semantic project macros such as \Nstd, while
      // the confidence threshold prevents weak approximate matches from winning.
      emit(command.name, commandOrigin.start, commandOrigin.end);
    }
  };

  visit(source, baseOffset, undefined, 0, new Set());
  return { text: values.join(''), spans };
}

function lineStartsFor(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\n') {
      starts.push(index + 1);
    }
  }
  return starts;
}

function lineEndOffset(
  source: string,
  lineStarts: number[],
  oneBasedLine: number,
): number {
  const nextStart = lineStarts[oneBasedLine];
  if (nextStart === undefined) {
    return source.length;
  }
  return nextStart - 1;
}

function sourceDistance(start: number, end: number, anchor: number): number {
  if (anchor < start) {
    return start - anchor;
  }
  if (anchor > end) {
    return anchor - end;
  }
  return 0;
}

function trimSourceSpan(
  source: string,
  start: number,
  end: number,
): SourceSpan {
  let trimmedStart = start;
  let trimmedEnd = end;
  while (trimmedStart < trimmedEnd && /\s/u.test(source[trimmedStart])) {
    trimmedStart += 1;
  }
  while (trimmedEnd > trimmedStart && /\s/u.test(source[trimmedEnd - 1])) {
    trimmedEnd -= 1;
  }
  return { start: trimmedStart, end: trimmedEnd };
}

function isEscapedAt(source: string, index: number): boolean {
  let backslashes = 0;
  for (
    let previous = index - 1;
    previous >= 0 && source[previous] === '\\';
    previous -= 1
  ) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function unclosedGroupCount(
  source: string,
  startOffset: number,
  endOffset: number,
): number {
  let openGroups = 0;
  let insideComment = false;

  for (let index = startOffset; index < endOffset; index += 1) {
    const character = source[index];
    if (character === '\n') {
      insideComment = false;
      continue;
    }
    if (insideComment) {
      continue;
    }
    if (character === '%' && !isEscapedAt(source, index)) {
      insideComment = true;
      continue;
    }
    if (isEscapedAt(source, index)) {
      continue;
    }
    if (character === '{') {
      openGroups += 1;
    } else if (character === '}' && openGroups > 0) {
      openGroups -= 1;
    }
  }
  return openGroups;
}

/**
 * Include existing closing braces that belong to groups opened by an exact
 * source match. Braces are invisible in the PDF, so the final rendered
 * character can otherwise map to the byte immediately before its closing
 * brace. Only whitespace and the required braces may be consumed; punctuation
 * and row terminators remain outside the selection.
 */
function balanceExactSourceSpan(source: string, span: SourceSpan): SourceSpan {
  let remainingGroups = unclosedGroupCount(source, span.start, span.end);
  if (remainingGroups === 0) {
    return span;
  }

  const extensionLimit = Math.min(
    source.length,
    span.end + MAX_BALANCE_EXTENSION,
  );
  let cursor = span.end;
  while (remainingGroups > 0) {
    while (cursor < extensionLimit && /\s/u.test(source[cursor])) {
      cursor += 1;
    }
    if (
      cursor >= extensionLimit ||
      source[cursor] !== '}' ||
      isEscapedAt(source, cursor)
    ) {
      return span;
    }
    cursor += 1;
    remainingGroups -= 1;
  }
  return { start: span.start, end: cursor };
}

function bigramCounts(value: string): Map<string, number> {
  const counts = new Map<string, number>();
  if (value.length === 1) {
    counts.set(value, 1);
    return counts;
  }
  for (let index = 0; index + 1 < value.length; index += 1) {
    const bigram = value.slice(index, index + 2);
    counts.set(bigram, (counts.get(bigram) ?? 0) + 1);
  }
  return counts;
}

function diceSimilarity(left: string, right: string): number {
  if (left === right) {
    return 1;
  }
  if (!left || !right) {
    return 0;
  }
  const leftCounts = bigramCounts(left);
  const rightCounts = bigramCounts(right);
  let overlap = 0;
  for (const [bigram, count] of leftCounts) {
    overlap += Math.min(count, rightCounts.get(bigram) ?? 0);
  }
  const leftTotal = Math.max(1, left.length - 1);
  const rightTotal = Math.max(1, right.length - 1);
  return (2 * overlap) / (leftTotal + rightTotal);
}

function approximateSimilarity(left: string, right: string): number {
  const lengthRatio =
    Math.min(left.length, right.length) / Math.max(left.length, right.length);
  return diceSimilarity(left, right) * 0.8 + lengthRatio * 0.2;
}

export function findLatexSourceMatch(
  source: string,
  selectionText: string,
  anchorStartLine: number,
  anchorEndLine: number,
  contextLines = DEFAULT_CONTEXT_LINES,
): LatexSourceMatch | undefined {
  const selection = normalizePdfSelection(selectionText);
  if (selection.length < MINIMUM_MATCH_LENGTH) {
    return undefined;
  }

  const lineStarts = lineStartsFor(source);
  const lineCount = lineStarts.length;
  const firstAnchorLine = Math.max(1, Math.min(anchorStartLine, lineCount));
  const lastAnchorLine = Math.max(
    firstAnchorLine,
    Math.min(anchorEndLine, lineCount),
  );
  const windowStartLine = Math.max(1, firstAnchorLine - contextLines);
  const windowEndLine = Math.min(lineCount, lastAnchorLine + contextLines);
  const windowStart = lineStarts[windowStartLine - 1];
  const windowEnd = lineEndOffset(source, lineStarts, windowEndLine);
  const definitions = collectMacroDefinitions(source);
  const normalized = normalizeLatexSource(
    source.slice(windowStart, windowEnd),
    windowStart,
    definitions,
  );
  const anchorOffset = lineStarts[firstAnchorLine - 1];

  let exactMatch: LatexSourceMatch | undefined;
  let occurrence = normalized.text.indexOf(selection);
  while (occurrence >= 0) {
    const firstSpan = normalized.spans[occurrence];
    const lastSpan = normalized.spans[occurrence + selection.length - 1];
    if (firstSpan && lastSpan) {
      const balancedSpan = balanceExactSourceSpan(source, {
        start: firstSpan.start,
        end: lastSpan.end,
      });
      const candidate = {
        startOffset: balancedSpan.start,
        endOffset: balancedSpan.end,
        confidence: 1,
        exact: true,
      };
      if (
        !exactMatch ||
        sourceDistance(
          candidate.startOffset,
          candidate.endOffset,
          anchorOffset,
        ) <
          sourceDistance(
            exactMatch.startOffset,
            exactMatch.endOffset,
            anchorOffset,
          )
      ) {
        exactMatch = candidate;
      }
    }
    occurrence = normalized.text.indexOf(selection, occurrence + 1);
  }
  if (exactMatch) {
    return exactMatch;
  }

  const selectedLineCount = Math.max(1, selectionText.split(/\r?\n/u).length);
  const maximumSpan = Math.min(
    MAX_APPROXIMATE_SPAN_LINES,
    selectedLineCount + 4,
  );
  let approximateMatch: LatexSourceMatch | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (
    let startLine = windowStartLine;
    startLine <= windowEndLine;
    startLine += 1
  ) {
    for (
      let endLine = startLine;
      endLine <= windowEndLine && endLine < startLine + maximumSpan;
      endLine += 1
    ) {
      const startOffset = lineStarts[startLine - 1];
      const endOffset = lineEndOffset(source, lineStarts, endLine);
      const candidateSpan = trimSourceSpan(source, startOffset, endOffset);
      const candidate = normalizeLatexSource(
        source.slice(candidateSpan.start, candidateSpan.end),
        candidateSpan.start,
        definitions,
      );
      if (!candidate.text) {
        continue;
      }
      const confidence = approximateSimilarity(selection, candidate.text);
      if (confidence < APPROXIMATE_MATCH_THRESHOLD) {
        continue;
      }
      const distance = sourceDistance(
        candidateSpan.start,
        candidateSpan.end,
        anchorOffset,
      );
      if (
        !approximateMatch ||
        confidence > approximateMatch.confidence + 0.001 ||
        (Math.abs(confidence - approximateMatch.confidence) <= 0.001 &&
          distance < bestDistance)
      ) {
        approximateMatch = {
          startOffset: candidateSpan.start,
          endOffset: candidateSpan.end,
          confidence,
          exact: false,
        };
        bestDistance = distance;
      }
    }
  }
  return approximateMatch;
}
