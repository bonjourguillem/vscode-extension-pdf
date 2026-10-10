import type { CompiledLatexLabel } from './compiledLatexLabels';
import {
  unicodeMathSymbols,
  unicodeMathAccents,
  unicodeMathDecorations,
} from './unicodeMathSymbols';

const DEFAULT_CONTEXT_LINES = 16;
const MAX_ENVIRONMENT_LINES = 512;
const mathEnvironments = new Set([
  'align',
  'alignat',
  'flalign',
  'gather',
  'multline',
  'equation',
  'displaymath',
  'math',
  'aligned',
  'alignedat',
  'gathered',
  'split',
  'eqnarray',
]);
const sourceWindowEnvironments = new Set([
  ...mathEnvironments,
  'tikzpicture',
  'picture',
  'forest',
  'circuitikz',
  'tabular',
  'tabularx',
  'longtable',
  'array',
  'blockarray',
  'matrix',
  'smallmatrix',
  'pmatrix',
  'bmatrix',
  'Bmatrix',
  'vmatrix',
  'Vmatrix',
  'cases',
  'dcases',
  'rcases',
]);
const MINIMUM_MATCH_LENGTH = 3;
// A short selection located by partial context needs this many matching
// neighboring characters and must lead every other occurrence by the margin.
const MINIMUM_PARTIAL_CONTEXT = 3;
const PARTIAL_CONTEXT_MARGIN = 2;
const MAX_APPROXIMATE_SPAN_LINES = 12;
const APPROXIMATE_MATCH_THRESHOLD = 0.82;
const MAX_MACRO_EXPANSION_DEPTH = 12;
const MAX_BALANCE_EXTENSION = 4096;

interface SourceSpan {
  start: number;
  end: number;
  math?: boolean;
}

interface NormalizedSource {
  text: string;
  spans: SourceSpan[];
  uncertainSpans: SourceSpan[];
  wrappers: { source: SourceSpan; start: number; end: number }[];
}

interface ParsedGroup {
  content: string;
  start?: number;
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
  uncertain?: boolean;
}

export interface LatexSelectionContext {
  text: string;
  start: number;
  end: number;
}

export interface LatexSourceMatch {
  startOffset: number;
  endOffset: number;
  confidence: number;
  exact: boolean;
  /** Located by part of a short selection's PDF neighborhood, not all of it. */
  partialContext?: boolean;
}

const symbolCommands: Readonly<Record<string, string>> = {
  ...unicodeMathSymbols,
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
  hbar: 'ℏ',
  not: '\u0338',
  nmodels: '⊭',
  nvDash: '⊭',
  nvdash: '⊬',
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
  square: '□',
  Box: '□',
  ldots: '...',
  dots: '...',
  dotsc: '...',
  dotso: '...',
  cdots: '⋯',
  dotsb: '⋯',
  dotsm: '⋯',
  dotsi: '⋯',
  ellipsis: '...',
  llbracket: '⟦',
  rrbracket: '⟧',
  lbrace: '{',
  rbrace: '}',
  langle: '⟨',
  rangle: '⟩',
  '|': '∥',
  vert: '|',
  Vert: '‖',
};

// Composite glyphs observed in PDF.js extraction of Computer Modern / AMS
// fonts. Only try these as alternate source renderings; never globally rewrite
// ordinary letters or punctuation in a PDF selection.
const legacyPdfSymbols: Readonly<Record<string, string>> = {
  langle: '〈',
  rangle: '〉',
  setminus: '\\',
  Delta: '∆',
  cdot: '·',
  cdots: '···',
  dotsb: '···',
  dotsm: '···',
  dotsi: '···',
  // Plain TeX builds these from three text-font periods.
  vdots: '...',
  ddots: '...',
  notin: '/∈',
  mapsto: '7→',
  longmapsto: '7-→',
  llbracket: 'J',
  rrbracket: 'K',
  longrightarrow: '-→',
  longleftarrow: '←-',
  longleftrightarrow: '←→',
  Longrightarrow: '=⇒',
  Longleftarrow: '⇐=',
  Longleftrightarrow: '⇐⇒',
  hookrightarrow: ',→',
  iint: 'ZZ',
  oint: 'I',
};
const legacyPdfAccents: Readonly<Record<string, string>> = {
  dot: '\u0307',
  hat: 'ˆ',
  widehat: 'ˆ',
  bar: '\u0304',
  vec: '\u20D7',
};

const namedOperators = new Set([
  'arccos',
  'arcsin',
  'arctan',
  'arg',
  'cos',
  'cosh',
  'cot',
  'coth',
  'csc',
  'deg',
  'det',
  'dim',
  'exp',
  'gcd',
  'hom',
  'inf',
  'ker',
  'lg',
  'lim',
  'liminf',
  'limsup',
  'ln',
  'log',
  'max',
  'min',
  'Pr',
  'sec',
  'sin',
  'sinh',
  'sup',
  'tan',
  'tanh',
]);

const accentCommands: Readonly<Record<string, string>> = {
  ...unicodeMathAccents,
  '"': '\u0308',
  "'": '\u0301',
  '`': '\u0300',
  '^': '\u0302',
  '~': '\u0303',
  '=': '\u0304',
  '.': '\u0307',
  u: '\u0306',
  v: '\u030C',
  H: '\u030B',
  c: '\u0327',
  k: '\u0328',
  r: '\u030A',
  overline: '\u0305',
  underline: '\u0332',
};

const transparentCommands = new Set([
  'mathrel',
  'mathord',
  'mathop',
  'mathbin',
  'mathpunct',
  'mathopen',
  'mathclose',
  'hyperref',
  'textsuperscript',
  'textsubscript',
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
  'par',
  'nobreak',
  '@afterheading',
  'begingroup',
  'endgroup',
  'relax',
  'normalfont',
  'selectfont',
  'ignorespaces',
  'rm',
  'bf',
  'it',
  'sl',
  'sc',
  'tt',
  'sf',
  'bfseries',
  'mdseries',
  'itshape',
  'upshape',
  'slshape',
  'scshape',
  'rmfamily',
  'sffamily',
  'ttfamily',
  'boldmath',
  'unboldmath',
  'tiny',
  'scriptsize',
  'footnotesize',
  'small',
  'normalsize',
  'large',
  'Large',
  'LARGE',
  'huge',
  'Huge',
  'smallskip',
  'medskip',
  'bigskip',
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
  'addvspace',
  'everymath',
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

const commandsWithOptionalLayoutArgument = new Set([
  'nopagebreak',
  'nolinebreak',
  'pagebreak',
  'linebreak',
]);

/** Resolve ordinary enumerate labels from the whole file, so a matching window
 * beginning midway through a list does not restart its counter at one. Custom
 * labels are read literally; unsupported counter changes disable inferred labels.
 */
function collectItemLabels(source: string): ReadonlyMap<number, string> {
  const labels = new Map<number, string>();
  const lists: {
    name: string;
    count: number;
    supported: boolean;
    template?: string;
  }[] = [];
  for (let index = 0; index < source.length;) {
    if (source[index] === '%') {
      const end = source.indexOf('\n', index);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (source[index] !== '\\') {
      index += 1;
      continue;
    }
    const start = index;
    const command = readCommand(source, index);
    if (!command) {
      index += 1;
      continue;
    }
    index = command.end;
    if (
      ['newcommand', 'renewcommand', 'providecommand'].includes(command.name)
    ) {
      const macro = readMacroName(
        source,
        source[index] === '*' ? index + 1 : index,
      );
      if (macro) {
        let next = skipWhitespace(source, macro.end);
        for (let argument = 0; argument < 2; argument += 1) {
          const optional = readDelimitedGroup(source, next, '[', ']');
          if (!optional) {
            break;
          }
          next = skipWhitespace(source, optional.end);
        }
        const body = readDelimitedGroup(source, next, '{', '}');
        if (body) {
          index = body.end;
        }
      }
      continue;
    }
    if (command.name === 'begin' || command.name === 'end') {
      const argument = readRequiredArgument(source, index);
      if (!argument) {
        continue;
      }
      index = argument.end;
      const name = argument.content;
      if (!['enumerate', 'itemize', 'description'].includes(name)) {
        continue;
      }
      if (command.name === 'end') {
        if (lists[lists.length - 1]?.name === name) {
          lists.pop();
        }
      } else {
        const optional = readDelimitedGroup(
          source,
          skipWhitespace(source, index),
          '[',
          ']',
        );
        let supported = true;
        let template: string | undefined;
        if (optional) {
          for (const setting of optional.content.split(',')) {
            const separator = setting.indexOf('=');
            const key = (
              separator < 0 ? setting : setting.slice(0, separator)
            ).trim();
            let value =
              separator < 0 ? '' : setting.slice(separator + 1).trim();
            if (key === 'label' && name === 'enumerate') {
              value = value.replace(
                /^\\(?:textbf|textrm|textnormal)\{([^{}]*)\}$/u,
                '$1',
              );
              if (/^[().]*\\arabic\*[().]*$/u.test(value)) template = value;
              else supported = false;
            } else if (
              ![
                'leftmargin',
                'rightmargin',
                'topsep',
                'partopsep',
                'itemsep',
                'parsep',
                'listparindent',
                'labelsep',
                'labelwidth',
                'align',
                'wide',
                'nosep',
                'noitemsep',
              ].includes(key)
            )
              supported = false;
          }
        }
        lists.push({ name, count: 0, supported, template });
        if (optional) {
          index = optional.end;
        }
      }
    } else if (
      command.name === 'setcounter' ||
      command.name === 'addtocounter'
    ) {
      // Counter customization needs its own evaluator. Do not guess labels.
      for (const list of lists) {
        list.supported = false;
      }
    } else if (command.name === 'item') {
      const list = lists[lists.length - 1];
      const optional = readDelimitedGroup(
        source,
        skipWhitespace(source, index),
        '[',
        ']',
      );
      if (optional) {
        if (!/[\\{}]/u.test(optional.content)) {
          labels.set(start, optional.content);
        }
        index = optional.end;
      } else if (
        list?.name === 'itemize' &&
        list.supported &&
        lists.filter((entry) => entry.name === 'itemize').length === 1
      ) {
        labels.set(start, '•');
      } else if (list?.name === 'enumerate') {
        list.count += 1;
        const level = lists.filter(
          (entry) => entry.name === 'enumerate',
        ).length;
        if (list.supported && level === 1) {
          labels.set(
            start,
            list.template?.replace('\\arabic*', String(list.count)) ??
              `${list.count}.`,
          );
        }
      }
    }
  }
  return labels;
}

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
        return {
          content: text.slice(start + 1, index),
          start: start + 1,
          end: index + 1,
        };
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
      start: argumentStart,
      end: command.end,
    };
  }
  if (argumentStart < text.length) {
    return {
      content: text[argumentStart],
      start: argumentStart,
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
  source = source.replace(/(?<!\\)%[^\n]*/gu, '');
  const definitions = new Map<string, MacroDefinition>();
  const define = (name: string, definition: MacroDefinition): void => {
    const previous = definitions.get(name);
    if (
      previous &&
      (previous.uncertain ||
        previous.body !== definition.body ||
        previous.argumentCount !== definition.argumentCount ||
        previous.defaultArgument !== definition.defaultArgument)
    ) {
      definition = { ...definition, uncertain: true };
    }
    definitions.set(name, definition);
  };
  const declarationPattern =
    /\\(newcommand|renewcommand|providecommand|DeclareMathOperator)\*?/gu;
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
    define(macro.name, {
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
    define(macro.name, { body: body.content, argumentCount });
    primitivePattern.lastIndex = body.end;
  }
  const environmentPattern =
    /\\(newenvironment|renewenvironment|newtcolorbox)\*?\s*/gu;
  let environmentMatch: RegExpExecArray | null;
  while ((environmentMatch = environmentPattern.exec(source))) {
    const name = readDelimitedGroup(
      source,
      environmentPattern.lastIndex,
      '{',
      '}',
    );
    if (!name || !/^[A-Za-z]+\*?$/u.test(name.content)) continue;
    let index = skipWhitespace(source, name.end);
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
    if (!body) continue;
    if (environmentMatch[1] === 'newtcolorbox') {
      const titleStart = /(?:^|,)\s*title\s*=\s*/u.exec(body.content);
      const title =
        titleStart &&
        readDelimitedGroup(
          body.content,
          titleStart.index + titleStart[0].length,
          '{',
          '}',
        );
      if (
        title &&
        !/(?:^|,)\s*(?:notitle|title\s+after\s+break|adjusted\s+title)\b/u.test(
          body.content,
        ) &&
        [...body.content.matchAll(/(?:^|,)\s*title\s*=/gu)].length === 1 &&
        !/(?:before|after|overlay|underlay|code)\s*(?:upper|lower|app|pre)?\s*=/u.test(
          body.content,
        )
      ) {
        define(`begin:${name.content}`, {
          body: title.content,
          argumentCount,
          defaultArgument,
        });
        define(`end:${name.content}`, { body: '', argumentCount: 0 });
      }
      environmentPattern.lastIndex = body.end;
    } else {
      const ending = readDelimitedGroup(
        source,
        skipWhitespace(source, body.end),
        '{',
        '}',
      );
      if (!ending) continue;
      define(`begin:${name.content}`, {
        body: body.content,
        argumentCount,
        defaultArgument,
      });
      define(`end:${name.content}`, {
        body: ending.content,
        argumentCount: 0,
      });
      environmentPattern.lastIndex = ending.end;
    }
  }
  return definitions;
}

function normalizeVisibleText(value: string): string {
  let normalized = value.normalize('NFKD');
  normalized = normalized
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/gu, '')
    .replace(/\s+/gu, '')
    // TeX/PDF fonts may expose a negated relation as one Unicode symbol or
    // as a separate overlay before or after the relation. Keep the slash:
    // satisfaction and failure of satisfaction must remain distinguishable.
    .replace(/(\p{S})\u0338/gu, '\u0338$1')
    .replace(/⊨/gu, '|=')
    .replace(/\|\u0338=/gu, '\u0338|=')
    .replace(/\|=\u0338/gu, '\u0338|=')
    .replace(/⇔/gu, '⇐⇒')
    .replace(/[\u2010-\u2015\u2212]/gu, '-')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u201C\u201D]/gu, '"')
    .replace(/\u2026/gu, '...')
    .replace(/\u00A0/gu, '')
    // Computer Modern renders |, \vert and \mid with one glyph, and \| and
    // \parallel with another; fonts expose each as either code point.
    .replace(/\u2223/gu, '|')
    .replace(/\u2016/gu, '\u2225');
  return normalized;
}

// Extensible delimiters are assembled from several glyphs: Adobe private-use
// pieces in Computer Modern (cmex) and Unicode pieces in OpenType math fonts.
// Accept only a complete, ordered assembly, preserving every unknown glyph
// (and thus the existing fail-closed check) for incomplete selections.
const delimiterAssemblies: readonly (readonly [RegExp, string])[] = [
  [/\uF8EB\uF8EC*\uF8ED/gu, '('],
  [/\uF8F6\uF8F7*\uF8F8/gu, ')'],
  [/\uF8EE\uF8EF*\uF8F0/gu, '['],
  [/\uF8F9\uF8FA*\uF8FB/gu, ']'],
  [/\uF8F1\uF8F4*\uF8F2\uF8F4*\uF8F3/gu, '{'],
  [/\uF8FC\uF8F4*\uF8FD\uF8F4*\uF8FE/gu, '}'],
  [/\u239B\u239C*\u239D/gu, '('],
  [/\u239E\u239F*\u23A0/gu, ')'],
  [/\u23A1\u23A2*\u23A3/gu, '['],
  [/\u23A4\u23A5*\u23A6/gu, ']'],
  // Latin Modern Math exposes its brace extenders as ordinary braces.
  [/\u23A7[\u23AA{]*\u23A8[\u23AA{]*\u23A9/gu, '{'],
  [/\u23AB[\u23AA}]*\u23AC[\u23AA}]*\u23AD/gu, '}'],
];

export function normalizePdfSelection(value: string): string {
  let normalized = normalizeVisibleText(value);
  for (const [assembly, delimiter] of delimiterAssemblies)
    normalized = normalized.replace(assembly, delimiter);
  return normalized;
}

/** A tall Computer Modern bar is a run of identical pieces, but adjacent bars
 * such as the end of one norm and the start of the next look the same in the
 * extracted text. Return the single-delimiter reading as an alternative.
 */
function collapsedBarSelection(value: string): string | undefined {
  const collapsed = value
    .replace(/\u2223(?:\s*\u2223)+/gu, '\u2223')
    .replace(/\u2225(?:\s*\u2225)+/gu, '\u2225');
  return collapsed === value ? undefined : collapsed;
}

function substituteMacroArguments(body: string, arguments_: string[]): string {
  return body.replace(/#([1-9])/gu, (_match, number: string) => {
    return arguments_[Number(number) - 1] ?? '';
  });
}

const transparentMacroCache = new WeakMap<MacroDefinition, boolean>();
const macroLayoutCommands = new Set([
  'dimexpr',
  'linewidth',
  'textwidth',
  'fboxsep',
  'fboxrule',
  'textcolor',
  'colorbox',
  'fcolorbox',
  'parbox',
  'color',
  'setlength',
  'addtolength',
  'fontsize',
]);
function macroPreservesArguments(
  definition: MacroDefinition,
  definitions: ReadonlyMap<string, MacroDefinition>,
): boolean {
  const cached = transparentMacroCache.get(definition);
  if (cached !== undefined) return cached;
  transparentMacroCache.set(definition, false);
  if (definition.uncertain) return false;
  for (const match of definition.body.matchAll(/\\([A-Za-z@]+|[^A-Za-z@])/gu)) {
    const name = match[1];
    if (['begin', 'end'].includes(name)) return false;
    const nested = definitions.get(name);
    if (nested) {
      if (!macroPreservesArguments(nested, definitions)) return false;
    } else if (
      !transparentCommands.has(name) &&
      !invisibleCommands.has(name) &&
      !commandsWithInvisibleArgument.has(name) &&
      !commandsWithOptionalLayoutArgument.has(name) &&
      !macroLayoutCommands.has(name) &&
      !['[', ']', '(', ')', '\\', ',', ';', '!', ':', ' '].includes(name)
    )
      return false;
  }
  const markers = Array.from({ length: definition.argumentCount }, (_, index) =>
    String.fromCodePoint(0xf0000 + index),
  );
  const normalized = normalizeLatexSource(
    substituteMacroArguments(definition.body, markers),
    0,
    definitions,
  );
  const transparent =
    normalized.text === markers.join('') &&
    normalized.uncertainSpans.length === 0;
  transparentMacroCache.set(definition, transparent);
  return transparent;
}

/** Project arguments only through explicit mathematical delimiters. Unlike
 * arbitrary rendering macros, these cannot transform, duplicate, or hide them.
 */
function macroDelimitsArguments(definition: MacroDefinition): boolean {
  const parameters = [...definition.body.matchAll(/#([1-9])/gu)].map((m) =>
    Number(m[1]),
  );
  if (
    definition.uncertain ||
    definition.defaultArgument !== undefined ||
    parameters.length !== definition.argumentCount ||
    parameters.length === 0 ||
    parameters.some((value, index) => value !== index + 1)
  )
    return false;
  return (
    definition.body
      .replace(/\\(?:left|right|middle)\s*\./gu, '')
      .replace(
        /\\(?:left|right|middle|langle|rangle|lvert|rvert|lVert|rVert|vert|Vert|lbrace|rbrace|lbrack|rbrack)\b/gu,
        '',
      )
      .replace(/#[1-9]/gu, '')
      .replace(/[\s{}|()[\]]/gu, '') === ''
  );
}

function normalizeLatexSource(
  source: string,
  baseOffset: number,
  definitions: ReadonlyMap<string, MacroDefinition>,
  legacyPdfGlyphs = false,
  unicodeModels = false,
  itemLabels: ReadonlyMap<number, string> = new Map(),
  includeItemLabels = false,
  pdfMathPrimes = false,
  rawRanges: readonly SourceSpan[] = [],
  compiledLabels: ReadonlyMap<string, CompiledLatexLabel> = new Map(),
): NormalizedSource {
  const values: string[] = [];
  const spans: SourceSpan[] = [];
  const uncertainSpans: SourceSpan[] = [];
  const wrappers: NormalizedSource['wrappers'] = [];

  const emitValue = (
    value: string,
    start: number,
    end: number,
    math: boolean,
  ): void => {
    const normalized = normalizeVisibleText(value);
    // Match offsets use String.indexOf (UTF-16), including supplementary symbols.
    for (let index = 0; index < normalized.length; index += 1) {
      values.push(normalized[index]);
      spans.push({ start, end, math });
    }
  };

  const visit = (
    fragment: string,
    fragmentOffset: number,
    fixedOrigin: SourceSpan | undefined,
    depth: number,
    expansionStack: ReadonlySet<string>,
    inMath = false,
  ): void => {
    const emit = (value: string, start: number, end: number): void =>
      emitValue(value, start, end, inMath);
    const delimiters: {
      name: string;
      sourceStart: number;
      visibleStart: number;
    }[] = [];
    // An aligned block inside \[...\] ends without leaving display math.
    const enclosingMath: boolean[] = [];
    let index = 0;
    while (index < fragment.length) {
      if (!fixedOrigin) {
        const absolute = fragmentOffset + index;
        const raw = rawRanges.find(
          (range) => range.start <= absolute && range.end > absolute,
        );
        if (raw) {
          const end = Math.min(raw.end - fragmentOffset, fragment.length);
          for (; index < end; index += 1)
            emit(
              fragment[index],
              fragmentOffset + index,
              fragmentOffset + index + 1,
            );
          continue;
        }
      }
      const character = String.fromCodePoint(fragment.codePointAt(index)!);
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
      if (character === '$') {
        inMath = !inMath;
        index += fragment[index + 1] === '$' ? 2 : 1;
        continue;
      }
      if (
        inMath &&
        legacyPdfGlyphs &&
        (character === '_' || character === '^')
      ) {
        const first = readRequiredArgument(fragment, index + 1);
        const next = first && skipWhitespace(fragment, first.end);
        const nextMarker = next === undefined ? undefined : fragment[next];
        if (
          first &&
          next !== undefined &&
          nextMarker !== character &&
          (nextMarker === '_' || nextMarker === '^')
        ) {
          const second = readRequiredArgument(fragment, next + 1);
          if (second) {
            const scripts =
              character === '^' ? [first, second] : [second, first];
            const scriptOrigin = origin(index, second.end);
            for (const script of scripts)
              visit(
                script.content,
                0,
                scriptOrigin,
                depth + 1,
                expansionStack,
                true,
              );
            index = second.end;
            continue;
          }
        }
      }
      if (/\s/u.test(character) || '{}&_~'.includes(character)) {
        index += 1;
        continue;
      }
      if (character === '^') {
        index += 1;
        continue;
      }
      if (!inMath && fragment.startsWith('---', index)) {
        const sourceSpan = origin(index, index + 3);
        emit('-', sourceSpan.start, sourceSpan.end);
        index += 3;
        continue;
      }
      if (!inMath && fragment.startsWith('--', index)) {
        const sourceSpan = origin(index, index + 2);
        emit('-', sourceSpan.start, sourceSpan.end);
        index += 2;
        continue;
      }
      if (inMath && character === '*') {
        const sourceSpan = origin(index, index + 1);
        emit('∗', sourceSpan.start, sourceSpan.end);
        index += 1;
        continue;
      }
      if (inMath && character === "'") {
        const sourceSpan = origin(index, index + 1);
        emit(pdfMathPrimes ? '′' : character, sourceSpan.start, sourceSpan.end);
        index += 1;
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
        const sourceSpan = origin(index, index + character.length);
        emit(character, sourceSpan.start, sourceSpan.end);
        index += character.length;
        continue;
      }

      const commandStart = index;
      const command = readCommand(fragment, index);
      if (!command) {
        index += 1;
        continue;
      }
      index = command.end;
      if (command.name === 'begin' || command.name === 'end') {
        const environment = readRequiredArgument(fragment, index);
        const key = environment && `${command.name}:${environment.content}`;
        if (key && definitions.has(key)) {
          command.name = key;
          index = environment.end;
          command.end = index;
        }
      }
      const commandOrigin = origin(commandStart, command.end);

      if (
        [
          'newcommand',
          'renewcommand',
          'providecommand',
          'DeclareMathOperator',
          'newenvironment',
          'renewenvironment',
          'newtcolorbox',
        ].includes(command.name)
      ) {
        const environmentDeclaration = [
          'newenvironment',
          'renewenvironment',
          'newtcolorbox',
        ].includes(command.name);
        if (fragment[index] === '*') index += 1;
        const name = environmentDeclaration
          ? readRequiredArgument(fragment, index)
          : readMacroName(fragment, index);
        if (name) {
          index = name.end;
          for (let optionalIndex = 0; optionalIndex < 2; optionalIndex += 1) {
            const optional = readDelimitedGroup(
              fragment,
              skipWhitespace(fragment, index),
              '[',
              ']',
            );
            if (!optional) break;
            index = optional.end;
          }
          const body = readRequiredArgument(fragment, index);
          if (body) index = body.end;
          if (environmentDeclaration && command.name !== 'newtcolorbox') {
            const ending = readRequiredArgument(fragment, index);
            if (ending) index = ending.end;
          }
        }
        continue;
      }
      if (command.name === 'url' || command.name === 'nolinkurl') {
        const argument = readRequiredArgument(fragment, index);
        if (argument) {
          index = argument.end;
          const span = origin(commandStart, index);
          emit(argument.content, span.start, span.end);
        } else uncertainSpans.push(commandOrigin);
        continue;
      }
      if (command.name === 'verb' || command.name === 'lstinline') {
        if (fragment[index] === '*') index += 1;
        const optional = readDelimitedGroup(
          fragment,
          skipWhitespace(fragment, index),
          '[',
          ']',
        );
        if (optional) index = optional.end;
        const delimiter = fragment[index];
        const end = delimiter && fragment.indexOf(delimiter, index + 1);
        if (typeof end === 'number' && end > index) {
          const invocation = origin(commandStart, end + 1);
          emit(
            fragment.slice(index + 1, end),
            invocation.start,
            invocation.end,
          );
          index = end + 1;
        } else uncertainSpans.push(commandOrigin);
        continue;
      }
      if (['(', '[', ')', ']'].includes(command.name)) {
        inMath = command.name === '(' || command.name === '[';
        continue;
      }
      if (command.name === '\\' || ',;!: '.includes(command.name)) {
        if (command.name === '\\') {
          const optional = readDelimitedGroup(
            fragment,
            skipWhitespace(fragment, index),
            '[',
            ']',
          );
          if (optional) index = optional.end;
        }
        continue;
      }
      if ('{}%$&#_'.includes(command.name)) {
        emit(command.name, commandOrigin.start, commandOrigin.end);
        continue;
      }

      const definition =
        definitions.get(`${command.name}@${commandOrigin.start}`) ??
        definitions.get(command.name);
      if (definition?.uncertain) uncertainSpans.push(commandOrigin);
      if (
        definition &&
        depth < MAX_MACRO_EXPANSION_DEPTH &&
        !expansionStack.has(command.name)
      ) {
        const arguments_: string[] = [];
        const invocationArguments: ParsedGroup[] = [];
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
            invocationArguments.push(optional);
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
          invocationArguments.push(argument);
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
          const expansionStart = values.length;
          if (
            inMath &&
            invocationArguments.length === definition.argumentCount &&
            macroDelimitsArguments(definition)
          ) {
            for (const part of definition.body.split(/(#[1-9])/u)) {
              const parameter = /^#([1-9])$/u.exec(part);
              if (parameter) {
                const argument = invocationArguments[Number(parameter[1]) - 1];
                visit(
                  argument.content,
                  fragmentOffset + (argument.start ?? 0),
                  fixedOrigin,
                  depth + 1,
                  nextStack,
                  inMath,
                );
              } else {
                visit(part, 0, invocationOrigin, depth + 1, nextStack, inMath);
              }
            }
            wrappers.push({
              source: invocationOrigin,
              start: expansionStart,
              end: values.length,
            });
            continue;
          }
          const expansionWrappers = wrappers.length;
          const expansionUncertainty = uncertainSpans.length;
          visit(expanded, 0, invocationOrigin, depth + 1, nextStack, inMath);
          if (
            definition.argumentCount > 0 &&
            invocationArguments.length === definition.argumentCount &&
            macroPreservesArguments(definition, definitions) &&
            uncertainSpans.length === expansionUncertainty
          ) {
            const argumentStart = values.length;
            const argumentWrappers = wrappers.length;
            for (const argument of invocationArguments)
              visit(
                argument.content,
                fragmentOffset + (argument.start ?? 0),
                fixedOrigin,
                depth + 1,
                nextStack,
                inMath,
              );
            const projected = values.slice(argumentStart).join('');
            const actual = values.slice(expansionStart, argumentStart).join('');
            if (
              projected === actual &&
              uncertainSpans.length === expansionUncertainty
            ) {
              const expansionLength = argumentStart - expansionStart;
              values.splice(expansionStart, expansionLength);
              spans.splice(expansionStart, expansionLength);
              const argumentOnly = wrappers
                .splice(argumentWrappers)
                .map((wrapper) => ({
                  ...wrapper,
                  start: wrapper.start - expansionLength,
                  end: wrapper.end - expansionLength,
                }));
              wrappers.length = expansionWrappers;
              wrappers.push(...argumentOnly, {
                source: invocationOrigin,
                start: expansionStart,
                end: values.length,
              });
            } else {
              values.length = argumentStart;
              spans.length = argumentStart;
              wrappers.length = argumentWrappers;
              uncertainSpans.length = expansionUncertainty;
            }
          }
          continue;
        }
      }

      if (['ref', 'pageref', 'eqref'].includes(command.name)) {
        if (fragment[index] === '*' && command.name !== 'eqref') index++;
        const argument = readRequiredArgument(fragment, index);
        const label = argument && compiledLabels.get(argument.content);
        const value = command.name === 'pageref' ? label?.page : label?.number;
        if (
          argument &&
          value &&
          /^[A-Za-z0-9]+(?:[.:-][A-Za-z0-9]+)*$/u.test(value)
        ) {
          index = argument.end;
          const invocation = origin(commandStart, index);
          emit(
            command.name === 'eqref' ? `(${value})` : value,
            invocation.start,
            invocation.end,
          );
          continue;
        }
      }

      if (commandsWithOptionalLayoutArgument.has(command.name)) {
        const optional = readDelimitedGroup(
          fragment,
          skipWhitespace(fragment, index),
          '[',
          ']',
        );
        if (optional) {
          index = optional.end;
        }
        continue;
      }
      if (command.name === 'item') {
        const optional = readDelimitedGroup(
          fragment,
          skipWhitespace(fragment, index),
          '[',
          ']',
        );
        if (optional) {
          index = optional.end;
        }
        const label = itemLabels.get(commandOrigin.start);
        if (includeItemLabels && label !== undefined) {
          emit(label, commandOrigin.start, origin(commandStart, index).end);
        }
        continue;
      }

      const layoutParameters: Readonly<Record<string, number>> = {
        href: 1,
        textcolor: 1,
        colorbox: 1,
        fcolorbox: 2,
        parbox: 1,
        color: 1,
        setlength: 2,
        addtolength: 2,
        fontsize: 2,
      };
      const parameterCount = layoutParameters[command.name];
      if (parameterCount !== undefined) {
        while (fragment[skipWhitespace(fragment, index)] === '[') {
          const option = readDelimitedGroup(
            fragment,
            skipWhitespace(fragment, index),
            '[',
            ']',
          );
          if (!option) break;
          index = option.end;
        }
        for (let parameter = 0; parameter < parameterCount; parameter += 1) {
          const argument = readRequiredArgument(fragment, index);
          if (!argument) {
            uncertainSpans.push(commandOrigin);
            break;
          }
          index = argument.end;
        }
        if (
          ['href', 'textcolor', 'colorbox', 'fcolorbox', 'parbox'].includes(
            command.name,
          )
        ) {
          const visible = readRequiredArgument(fragment, index);
          if (visible) {
            index = visible.end;
            const wrapperStart = values.length;
            visit(
              visible.content,
              fragmentOffset + (visible.start ?? 0),
              fixedOrigin,
              depth + 1,
              expansionStack,
              inMath,
            );
            wrappers.push({
              source: origin(commandStart, index),
              start: wrapperStart,
              end: values.length,
            });
          } else uncertainSpans.push(commandOrigin);
        }
        continue;
      }

      if (namedOperators.has(command.name)) {
        emit(command.name, commandOrigin.start, commandOrigin.end);
        continue;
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
            inMath,
          );
          continue;
        }
      }

      const accent = Object.prototype.hasOwnProperty.call(
        accentCommands,
        command.name,
      )
        ? accentCommands[command.name]
        : undefined;
      if (accent !== undefined) {
        const argument = readRequiredArgument(fragment, index);
        if (argument) {
          index = argument.end;
          const invocationOrigin = origin(commandStart, argument.end);
          const prefixAccent =
            legacyPdfGlyphs &&
            Object.prototype.hasOwnProperty.call(legacyPdfAccents, command.name)
              ? legacyPdfAccents[command.name]
              : undefined;
          if (prefixAccent !== undefined) {
            emit(prefixAccent, invocationOrigin.start, invocationOrigin.end);
          } else if (accent === '\u0338') {
            emit(accent, invocationOrigin.start, invocationOrigin.end);
          }
          visit(
            argument.content,
            0,
            invocationOrigin,
            depth + 1,
            expansionStack,
            inMath,
          );
          if (prefixAccent === undefined && accent !== '\u0338') {
            emit(accent, invocationOrigin.start, invocationOrigin.end);
          }
        } else {
          uncertainSpans.push(commandOrigin);
        }
        continue;
      }
      if (
        Object.prototype.hasOwnProperty.call(
          unicodeMathDecorations,
          command.name,
        )
      ) {
        // Over/under braces and brackets have two-dimensional text order.
        // Keep them available for navigation without asserting an exact match.
        uncertainSpans.push(commandOrigin);
        emit(
          unicodeMathDecorations[command.name],
          commandOrigin.start,
          commandOrigin.end,
        );
        continue;
      }

      const symbol =
        legacyPdfGlyphs &&
        Object.prototype.hasOwnProperty.call(legacyPdfSymbols, command.name)
          ? legacyPdfSymbols[command.name]
          : unicodeModels && command.name === 'models'
            ? '⊧'
            : Object.prototype.hasOwnProperty.call(symbolCommands, command.name)
              ? symbolCommands[command.name]
              : undefined;
      if (symbol !== undefined) {
        emit(symbol, commandOrigin.start, commandOrigin.end);
        continue;
      }
      if (commandsWithInvisibleArgument.has(command.name)) {
        const argument = readRequiredArgument(fragment, index);
        if (argument) {
          index = argument.end;
          if (command.name === 'begin') {
            const layoutCounts: Readonly<Record<string, number>> = {
              enumerate: 0,
              itemize: 0,
              description: 0,
              tabular: 1,
              'tabular*': 2,
              tabularx: 2,
              longtable: 1,
              array: 1,
              subarray: 1,
              blockarray: 1,
              block: 1,
              alignat: 1,
              'alignat*': 1,
              alignedat: 1,
              minipage: 1,
              multicols: 1,
              'multicols*': 1,
            };
            const count = layoutCounts[argument.content];
            if (count !== undefined) {
              const optional = readDelimitedGroup(
                fragment,
                skipWhitespace(fragment, index),
                '[',
                ']',
              );
              if (optional) index = optional.end;
              for (let parameter = 0; parameter < count; parameter += 1) {
                const group = readRequiredArgument(fragment, index);
                if (group) index = group.end;
                else uncertainSpans.push(commandOrigin);
              }
            }
          }
          if (command.name === 'begin' || command.name === 'end') {
            const delimiterPairs: Readonly<
              Record<string, readonly [string, string]>
            > = {
              pmatrix: ['(', ')'],
              bmatrix: ['[', ']'],
              Bmatrix: ['{', '}'],
              vmatrix: ['|', '|'],
              Vmatrix: ['∥', '∥'],
              cases: ['{', ''],
            };
            const pair = delimiterPairs[argument.content];
            if (pair) {
              if (command.name === 'begin')
                delimiters.push({
                  name: argument.content,
                  sourceStart: commandOrigin.start,
                  visibleStart: values.length,
                });
              emit(
                pair[command.name === 'begin' ? 0 : 1],
                commandOrigin.start,
                origin(commandStart, index).end,
              );
              if (
                command.name === 'end' &&
                delimiters.at(-1)?.name === argument.content
              ) {
                const opening = delimiters.pop()!;
                wrappers.push({
                  source: {
                    start: opening.sourceStart,
                    end: origin(commandStart, index).end,
                  },
                  start: opening.visibleStart,
                  end: values.length,
                });
              }
            }
          }
          if (mathEnvironments.has(argument.content.replace(/\*$/u, ''))) {
            if (command.name === 'begin') {
              enclosingMath.push(inMath);
              inMath = true;
            } else if (command.name === 'end') {
              inMath = enclosingMath.pop() ?? false;
            }
          }
        }
        continue;
      }
      if (invisibleCommands.has(command.name)) {
        if (
          ['left', 'right', 'middle'].includes(command.name) &&
          fragment[index] === '.'
        )
          index += 1;
        continue;
      }
      if (transparentCommands.has(command.name)) {
        if (transparentCommandsWithoutArguments.has(command.name)) {
          continue;
        }
        if (
          fragment[index] === '*' &&
          [
            'section',
            'subsection',
            'subsubsection',
            'paragraph',
            'subparagraph',
            'chapter',
            'operatorname',
          ].includes(command.name)
        )
          index += 1;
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
          if (
            /^(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph)$/u.test(
              command.name,
            ) &&
            fragment[command.end] !== '*'
          ) {
            const following = fragment
              .slice(index)
              .replace(/^(?:\s|%[^\n]*(?:\n|$))*/u, '');
            const labelName = /^\\label\s*\{([^{}\\]+)\}/u.exec(following)?.[1];
            const label = labelName && compiledLabels.get(labelName);
            if (
              label &&
              label.anchor === `${command.name}.${label.number}` &&
              label.title.trim() === arguments_[0].content.trim()
            )
              emit(label.number, invocationOrigin.start, invocationOrigin.end);
          }
          const wrapperStart = values.length;
          for (const argument of arguments_) {
            visit(
              argument.content,
              fragmentOffset + (argument.start ?? 0),
              fixedOrigin,
              depth + 1,
              expansionStack,
              inMath,
            );
          }
          wrappers.push({
            source: invocationOrigin,
            start: wrapperStart,
            end: values.length,
          });
        }
        continue;
      }

      // Unknown commands may still guide navigation, but a coincidental match
      // to their names must never authorize copying source as an exact match.
      uncertainSpans.push(commandOrigin);
      emit(command.name, commandOrigin.start, commandOrigin.end);
    }
  };

  visit(source, baseOffset, undefined, 0, new Set());
  return { text: values.join(''), spans, uncertainSpans, wrappers };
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

/** Ordered edit similarity: shared symbols in a different order must not make
 * adjacent halves of unrelated equations look like the selected equation.
 * Bound the dynamic program by the accepted error budget to keep long
 * selections and unrelated candidates inexpensive.
 */
function approximateSimilarity(left: string, right: string): number {
  if (left === right) {
    return 1;
  }
  const length = Math.max(left.length, right.length);
  if (!left || !right) {
    return 0;
  }
  const budget = Math.floor(length * (1 - APPROXIMATE_MATCH_THRESHOLD));
  if (Math.abs(left.length - right.length) > budget) {
    return 0;
  }
  const beyondBudget = budget + 1;
  let previous = new Array<number>(right.length + 1).fill(beyondBudget);
  let current = new Array<number>(right.length + 1).fill(beyondBudget);
  for (let column = 0; column <= Math.min(right.length, budget); column += 1) {
    previous[column] = column;
  }
  for (let row = 1; row <= left.length; row += 1) {
    const firstColumn = Math.max(1, row - budget);
    const lastColumn = Math.min(right.length, row + budget);
    current[0] = row <= budget ? row : beyondBudget;
    if (firstColumn > 1) {
      current[firstColumn - 1] = beyondBudget;
    }
    let minimum = current[0];
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
      minimum = Math.min(minimum, current[column]);
    }
    if (minimum > budget) {
      return 0;
    }
    if (lastColumn < right.length) {
      current[lastColumn + 1] = beyondBudget;
    }
    [previous, current] = [current, previous];
  }
  return 1 - previous[right.length] / length;
}

/** Expand an approximate SyncTeX anchor to its enclosing math display or
 * environment. TeX typesets a display when it reaches the closing delimiter, so
 * SyncTeX can assign every row to that line. Keep expansion bounded and ignore
 * commented delimiters, including escaped percent signs in real text.
 */
function mathEnvironmentWindow(
  source: string,
  anchorStartLine: number,
  anchorEndLine: number,
): { startLine: number; endLine: number } {
  const stack: { name: string; line: number }[] = [];
  let startLine = anchorStartLine;
  let endLine = anchorEndLine;
  source.split(/\r?\n/u).forEach((line, index) => {
    const tokens = /%|\\(begin|end)\s*\{([A-Za-z]+\*?)\}|\\([[\]])|\$\$/gu;
    let token: RegExpExecArray | null;
    while ((token = tokens.exec(line))) {
      if (isEscapedAt(line, token.index)) {
        continue;
      }
      if (token[0] === '%') {
        break;
      }
      let name: string;
      let opening: boolean;
      if (token[0] === '$$') {
        name = '$$';
        opening = stack[stack.length - 1]?.name !== name;
      } else if (token[3]) {
        name = '\\[';
        opening = token[3] === '[';
      } else {
        name = token[2];
        opening = token[1] === 'begin';
        if (!sourceWindowEnvironments.has(name.replace(/\*$/u, ''))) {
          continue;
        }
      }
      if (opening) {
        stack.push({ name, line: index + 1 });
        continue;
      }
      const opened = stack[stack.length - 1];
      if (!opened || opened.name !== name) {
        continue;
      }
      stack.pop();
      const closingLine = index + 1;
      if (
        opened.line <= anchorEndLine &&
        closingLine >= anchorStartLine &&
        closingLine - opened.line < MAX_ENVIRONMENT_LINES
      ) {
        startLine = Math.min(startLine, opened.line);
        endLine = Math.max(endLine, closingLine);
      }
    }
  });
  return { startLine, endLine };
}

function collectRawRanges(source: string): SourceSpan[] {
  const ranges: SourceSpan[] = [];
  const openings = /\\begin\s*\{(verbatim\*?|lstlisting|minted)\}/gu;
  let opened: RegExpExecArray | null;
  while ((opened = openings.exec(source))) {
    const lineStart = source.lastIndexOf('\n', opened.index) + 1;
    if (
      isEscapedAt(source, opened.index) ||
      [...source.slice(lineStart, opened.index).matchAll(/%/gu)].some(
        (match) => !isEscapedAt(source, lineStart + match.index),
      )
    )
      continue;
    let start = openings.lastIndex;
    if (!opened[1].startsWith('verbatim')) {
      const optional = readDelimitedGroup(
        source,
        skipWhitespace(source, start),
        '[',
        ']',
      );
      if (optional) start = optional.end;
    }
    if (opened[1] === 'minted') {
      const language = readDelimitedGroup(
        source,
        skipWhitespace(source, start),
        '{',
        '}',
      );
      if (language) start = language.end;
    }
    const ending = new RegExp(
      '\\\\end\\s*\\{' + opened[1].replace('*', '\\*') + '\\}',
      'gu',
    );
    ending.lastIndex = start;
    const closed = ending.exec(source);
    if (!closed) continue;
    ranges.push({ start, end: closed.index });
    openings.lastIndex = ending.lastIndex;
  }
  return ranges;
}

/** Recognize locally reset heading counters, without guessing a counter's value
 * at the beginning of an included file. Overrides retain the original invocation
 * span, including the generated label. Unsupported mutations invalidate the run.
 */
function resolveLocalCounterHeadings(
  source: string,
  preamble: string,
  definitions: Map<string, MacroDefinition>,
): void {
  const uncomment = (text: string): string =>
    text.replace(/(?<!\\)%[^\n]*/gu, (value) => ' '.repeat(value.length));
  const declarations = uncomment(`${preamble}\n${source}`);
  const clean = uncomment(source);
  const rawRanges = collectRawRanges(source);
  const parents = new Map<string, string>();
  for (const match of declarations.matchAll(
    /\\newcounter\s*\{([A-Za-z]+)\}\s*\[([A-Za-z]+)\]/gu,
  ))
    parents.set(match[1], match[2]);
  const roman = (value: number): string => {
    let result = '';
    for (const [number, letters] of [
      [1000, 'm'],
      [900, 'cm'],
      [500, 'd'],
      [400, 'cd'],
      [100, 'c'],
      [90, 'xc'],
      [50, 'l'],
      [40, 'xl'],
      [10, 'x'],
      [9, 'ix'],
      [5, 'v'],
      [4, 'iv'],
      [1, 'i'],
    ] as const) {
      while (value >= number) {
        result += letters;
        value -= number;
      }
    }
    return result;
  };
  for (const [name, definition] of [...definitions]) {
    if (
      definition.uncertain ||
      definition.argumentCount !== 1 ||
      definition.defaultArgument !== undefined
    )
      continue;
    const increments = [
      ...definition.body.matchAll(/\\refstepcounter\s*\{([A-Za-z]+)\}/gu),
    ];
    if (increments.length !== 1) continue;
    const counter = increments[0][1];
    const parent = parents.get(counter);
    const display = definitions.get(`the${counter}`);
    if (!parent || !display || display.uncertain) continue;
    const format = /^\\(roman|Roman|arabic)\s*\{([A-Za-z]+)\}$/u.exec(
      display.body.trim(),
    );
    if (!format || format[2] !== counter) continue;
    const displayCommand = new RegExp(`\\\\the${counter}\\b`, 'gu');
    if ([...definition.body.matchAll(displayCommand)].length !== 1) continue;
    const body = definition.body.replace(increments[0][0], '');
    if (
      /\\(?:refstepcounter|stepcounter|setcounter|addtocounter|if\w*|else|fi)\b/u.test(
        body,
      )
    )
      continue;
    const environments = new Set<string>();
    for (const [key, value] of definitions) {
      if (
        key.startsWith('begin:') &&
        !value.uncertain &&
        !value.argumentCount &&
        value.body.trim() === `\\stepcounter{${parent}}`
      )
        environments.add(key.slice(6));
    }
    if (!environments.size) continue;
    // A macro that hides a mutation must not leave subsequent numbering trusted.
    const mutates = (macro: string, seen = new Set<string>()): boolean => {
      if (seen.has(macro)) return false;
      seen.add(macro);
      const value = definitions.get(macro);
      if (!value) return false;
      return (
        /\\(?:refstepcounter|stepcounter|setcounter|addtocounter)\b/u.test(
          value.body,
        ) ||
        [...value.body.matchAll(/\\([A-Za-z@]+)/gu)].some((m) =>
          mutates(m[1], seen),
        )
      );
    };
    let active: string | undefined;
    let count: number | undefined;
    let nesting = 0;
    for (let index = 0; index < clean.length;) {
      const raw = rawRanges.find(
        (range) => index >= range.start && index < range.end,
      );
      if (raw) {
        index = raw.end;
        continue;
      }
      if (clean[index] !== '\\') {
        index += 1;
        continue;
      }
      const start = index;
      const command = readCommand(clean, index);
      if (!command) {
        index += 1;
        continue;
      }
      index = command.end;
      if (command.name === 'begin' || command.name === 'end') {
        const argument = readRequiredArgument(clean, index);
        if (!argument) continue;
        index = argument.end;
        if (environments.has(argument.content)) {
          if (command.name === 'begin') {
            // The recognized reset emits no text. Retain mutation analysis on
            // the original definition while making this invocation transparent.
            definitions.set(`begin:${argument.content}@${start}`, {
              body: '',
              argumentCount: 0,
            });
            if (active) {
              nesting += 1;
              count = undefined;
            } else {
              active = argument.content;
              count = 0;
              nesting = 0;
            }
          } else if (nesting) nesting -= 1;
          else {
            active = undefined;
            count = undefined;
          }
        } else if (active && mutates(`${command.name}:${argument.content}`))
          count = undefined;
        continue;
      }
      if (command.name === name && active) {
        const argument = readRequiredArgument(clean, index);
        if (!argument) {
          count = undefined;
          continue;
        }
        index = argument.end;
        if (count !== undefined && count < 3999) {
          count += 1;
          const label =
            format[1] === 'arabic'
              ? String(count)
              : format[1] === 'Roman'
                ? roman(count).toUpperCase()
                : roman(count);
          definitions.set(`${name}@${start}`, {
            ...definition,
            body: body.replace(displayCommand, label),
          });
        }
        if (
          [...argument.content.matchAll(/\\([A-Za-z@]+)/gu)].some((m) =>
            mutates(m[1]),
          )
        )
          count = undefined;
      } else if (
        active &&
        (/^(?:refstepcounter|stepcounter|setcounter|addtocounter|advance|multiply|divide|newcommand|renewcommand|def|if\w*|else|fi|input|include)$/u.test(
          command.name,
        ) ||
          mutates(command.name))
      )
        count = undefined;
    }
  }
}

interface SourceContext {
  lineStarts: number[];
  definitions: ReadonlyMap<string, MacroDefinition>;
  itemLabels: ReadonlyMap<number, string>;
  rawRanges: SourceSpan[];
}

const sourceContexts = new Map<string, SourceContext>();
const MAX_SOURCE_CONTEXTS = 8;
const MAX_SOURCE_CONTEXT_CHARACTERS = 4 * 1024 * 1024;

function sourceContextFor(source: string, preamble: string): SourceContext {
  const key = `${preamble}\u0000${source}`;
  const cached = sourceContexts.get(key);
  if (cached) {
    sourceContexts.delete(key);
    sourceContexts.set(key, cached);
    return cached;
  }
  const definitions = collectMacroDefinitions(`${preamble}\n${source}`);
  resolveLocalCounterHeadings(source, preamble, definitions);
  const context = {
    lineStarts: lineStartsFor(source),
    definitions,
    itemLabels: collectItemLabels(source),
    rawRanges: collectRawRanges(source),
  };
  if (key.length > MAX_SOURCE_CONTEXT_CHARACTERS / 2) return context;
  sourceContexts.set(key, context);
  while (
    sourceContexts.size > MAX_SOURCE_CONTEXTS ||
    [...sourceContexts.keys()].reduce((sum, entry) => sum + entry.length, 0) >
      MAX_SOURCE_CONTEXT_CHARACTERS
  ) {
    sourceContexts.delete(sourceContexts.keys().next().value!);
  }
  return context;
}

/** Find the text belonging to a complete source-line range in an already
 * normalized window. Reusing it avoids parsing the same macros hundreds of
 * times during approximate navigation, and preserves math state across lines.
 */
function normalizedTextInSpan(
  normalized: NormalizedSource,
  span: SourceSpan,
): string {
  let left = 0;
  let right = normalized.spans.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (normalized.spans[middle].start < span.start) left = middle + 1;
    else right = middle;
  }
  const start = left;
  right = normalized.spans.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (normalized.spans[middle].end <= span.end) left = middle + 1;
    else right = middle;
  }
  return normalized.text.slice(start, left);
}

export interface PartialContextCandidate {
  match: LatexSourceMatch;
  /** Contiguous neighboring characters matching before and after the selection. */
  support: number;
}

/** Support each occurrence of a short selection by the contiguous context
 * matching immediately before and after it. This is used when the complete PDF
 * neighborhood is absent from the normalized source, typically because it
 * includes package-generated output or a glyph without a modelled rendering.
 */
function collectPartialContext(
  normalizedWindows: readonly NormalizedSource[],
  selection: string,
  context: { before: string; after: string },
  candidateAt: (
    normalized: NormalizedSource,
    occurrence: number,
    selected: string,
    context?: SourceSpan,
  ) => LatexSourceMatch | undefined,
): PartialContextCandidate[] {
  const supported = new Map<string, PartialContextCandidate>();
  for (const normalized of normalizedWindows) {
    const { text } = normalized;
    for (
      let occurrence = text.indexOf(selection);
      occurrence >= 0;
      occurrence = text.indexOf(selection, occurrence + 1)
    ) {
      let before = 0;
      while (
        before < context.before.length &&
        before < occurrence &&
        text[occurrence - before - 1] ===
          context.before[context.before.length - before - 1]
      )
        before += 1;
      const end = occurrence + selection.length;
      let after = 0;
      while (
        after < context.after.length &&
        end + after < text.length &&
        text[end + after] === context.after[after]
      )
        after += 1;
      const match = candidateAt(normalized, occurrence, selection, {
        start: occurrence - before,
        end: end + after,
      });
      if (!match) continue;
      const support = before + after;
      const key = `${match.startOffset}:${match.endOffset}`;
      const previous = supported.get(key);
      if (
        !previous ||
        support > previous.support ||
        (support === previous.support && match.exact && !previous.match.exact)
      )
        supported.set(key, {
          match: {
            ...match,
            partialContext: true,
            confidence:
              (support + selection.length) /
              (context.before.length + selection.length + context.after.length),
          },
          support,
        });
    }
  }
  return [...supported.values()];
}

/** Choose the occurrence whose partial context clearly exceeds every other
 * occurrence's. Equal or nearly equal support remains unresolved rather than
 * guessed. Candidates must be distinct source spans; `key` identifies them when
 * they come from several files.
 */
export function selectPartialContextMatch<
  Candidate extends PartialContextCandidate,
>(
  candidates: readonly Candidate[],
  key: (candidate: Candidate) => string = ({ match }) =>
    `${match.startOffset}:${match.endOffset}`,
): Candidate | undefined {
  const best = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const previous = best.get(key(candidate));
    if (
      !previous ||
      candidate.support > previous.support ||
      (candidate.support === previous.support &&
        candidate.match.exact &&
        !previous.match.exact)
    )
      best.set(key(candidate), candidate);
  }
  const [first, second] = [...best.values()].sort(
    (left, right) => right.support - left.support,
  );
  if (
    !first ||
    first.support < MINIMUM_PARTIAL_CONTEXT ||
    (second && second.support > first.support - PARTIAL_CONTEXT_MARGIN)
  )
    return undefined;
  return first;
}

export function findLatexSourceMatch(
  source: string,
  selectionText: string,
  anchorStartLine: number,
  anchorEndLine: number,
  contextLines = DEFAULT_CONTEXT_LINES,
  macroPreamble = '',
  sourceMode: 'latex' | 'literal' = 'latex',
  compiledLabels: ReadonlyMap<string, CompiledLatexLabel> = new Map(),
  selectionContext?: LatexSelectionContext,
  partialCandidates?: PartialContextCandidate[],
): LatexSourceMatch | undefined {
  const selection = normalizePdfSelection(selectionText);
  const selectionVariants = new Map<
    string,
    { joins: number[]; terminal: boolean }
  >([[selection, { joins: [], terminal: false }]]);
  if (sourceMode !== 'literal') {
    const parts: string[] = [];
    const joins: number[] = [];
    let cursor = 0;
    for (const match of selectionText.matchAll(
      /(\p{L})-[ \t]*\r?\n[ \t]*(?=\p{L})/gu,
    )) {
      parts.push(selectionText.slice(cursor, match.index), match[1]);
      joins.push(normalizePdfSelection(parts.join('')).length);
      cursor = match.index + match[0].length;
    }
    parts.push(selectionText.slice(cursor));
    const joined = normalizePdfSelection(parts.join(''));
    if (joins.length) selectionVariants.set(joined, { joins, terminal: false });
    if (/(\p{L})-\s*$/u.test(selectionText)) {
      selectionVariants.set(joined.slice(0, -1), { joins, terminal: true });
    }
  }
  const collapsedBars = collapsedBarSelection(selectionText);
  if (collapsedBars !== undefined) {
    const collapsed = normalizePdfSelection(collapsedBars);
    if (!selectionVariants.has(collapsed))
      selectionVariants.set(collapsed, { joins: [], terminal: false });
  }
  const selections = [...selectionVariants.keys()];
  const shortSelection = selection.length < MINIMUM_MATCH_LENGTH;
  let shortContext:
    { text: string; start: number; before: string; after: string } | undefined;
  if (shortSelection) {
    if (!selection || !selectionContext || sourceMode === 'literal')
      return undefined;
    const { text, start, end } = selectionContext;
    if (
      typeof text !== 'string' ||
      text.length > 2048 ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start ||
      end > text.length ||
      normalizePdfSelection(text.slice(start, end)) !== selection
    )
      return undefined;
    const before = normalizePdfSelection(text.slice(0, start));
    const after = normalizePdfSelection(text.slice(end));
    const contextText = normalizePdfSelection(text);
    if (
      contextText.length < MINIMUM_MATCH_LENGTH ||
      contextText !== before + selection + after
    )
      return undefined;
    shortContext = {
      text: contextText,
      start: before.length,
      before,
      after,
    };
  }

  const { lineStarts, definitions, itemLabels, rawRanges } = sourceContextFor(
    source,
    macroPreamble,
  );
  const lineCount = lineStarts.length;
  const firstAnchorLine = Math.max(1, Math.min(anchorStartLine, lineCount));
  const lastAnchorLine = Math.max(
    firstAnchorLine,
    Math.min(anchorEndLine, lineCount),
  );
  const environment = mathEnvironmentWindow(
    source,
    firstAnchorLine,
    lastAnchorLine,
  );
  const windowStartLine = Math.max(
    1,
    Math.min(firstAnchorLine - contextLines, environment.startLine),
  );
  const windowEndLine = Math.min(
    lineCount,
    Math.max(lastAnchorLine + contextLines, environment.endLine),
  );
  const windowStart = lineStarts[windowStartLine - 1];
  const windowEnd = lineEndOffset(source, lineStarts, windowEndLine);
  const glyphModes = [
    { legacyPdfGlyphs: false, includeItemLabels: false },
    { legacyPdfGlyphs: true, includeItemLabels: false },
    { legacyPdfGlyphs: false, includeItemLabels: true },
    { legacyPdfGlyphs: true, includeItemLabels: true },
  ];
  // unicode-math assigns \models U+22A7; traditional LaTeX composes U+22A8.
  // Interpret that command in the selection's encoding without conflating
  // the two Unicode characters everywhere else.
  const unicodeModels = selection.includes('⊧');
  const pdfMathPrimes = selection.includes('′');
  const anchorOffset = lineStarts[firstAnchorLine - 1];

  const selectionHasUnmappedGlyphs = /[\uFFFD\p{Co}]/u.test(selection);
  // Build the source span for one occurrence of a selected text variant and
  // decide whether it may be copied as exact. A short selection is located by
  // its PDF neighborhood, so that neighborhood must be certain as well.
  const candidateAt = (
    normalized: NormalizedSource,
    occurrence: number,
    selected: string,
    context?: SourceSpan,
  ): LatexSourceMatch | undefined => {
    const firstSpan = normalized.spans[occurrence];
    const lastSpan = normalized.spans[occurrence + selected.length - 1];
    if (!firstSpan || !lastSpan) return undefined;
    const matchedSpan = { start: firstSpan.start, end: lastSpan.end };
    for (const wrapper of normalized.wrappers) {
      if (
        wrapper.start < wrapper.end &&
        occurrence <= wrapper.start &&
        occurrence + selected.length >= wrapper.end
      ) {
        matchedSpan.start = Math.min(matchedSpan.start, wrapper.source.start);
        matchedSpan.end = Math.max(matchedSpan.end, wrapper.source.end);
      }
    }
    const literalSpan =
      sourceMode === 'literal' ||
      rawRanges.some(
        (span) => span.start < matchedSpan.end && span.end > matchedSpan.start,
      );
    const balancedSpan = literalSpan
      ? matchedSpan
      : balanceExactSourceSpan(source, matchedSpan);
    const variant = selectionVariants.get(selected)!;
    const joinsVerified = variant.joins.every((join) => {
      const left = normalized.spans[occurrence + join - 1];
      const right = normalized.spans[occurrence + join];
      if (!left || !right || left.math || right.math || left.end > right.start)
        return false;
      const gap = source
        .slice(left.end, right.start)
        .replace(/%[^\n]*\n/gu, '')
        .replace(/[{}]/gu, '');
      return gap.length === 0;
    });
    const terminalVerified =
      !variant.terminal ||
      (!lastSpan.math &&
        /\p{L}/u.test(source[lastSpan.end] ?? '') &&
        /\p{L}/u.test(normalized.text[occurrence + selected.length] ?? ''));
    // A rejected layout-hyphen interpretation is not evidence against a
    // separate, literal hyphen match in the same source window.
    if (!joinsVerified || !terminalVerified) return undefined;
    return {
      startOffset: balancedSpan.start,
      endOffset: balancedSpan.end,
      confidence: 1,
      exact:
        !selectionHasUnmappedGlyphs &&
        !normalized.wrappers.some(
          (wrapper) =>
            balancedSpan.start <= wrapper.source.start &&
            balancedSpan.end >= wrapper.source.end &&
            (occurrence > wrapper.start ||
              occurrence + selected.length < wrapper.end),
        ) &&
        (!context ||
          !normalized.uncertainSpans.some(
            (span) =>
              span.start < normalized.spans[context.end - 1].end &&
              span.end > normalized.spans[context.start].start,
          )) &&
        !(
          selected !== selection &&
          rawRanges.some(
            (span) =>
              span.start < balancedSpan.end && span.end > balancedSpan.start,
          )
        ) &&
        !(
          normalized.spans[occurrence - 1]?.start === firstSpan.start &&
          normalized.spans[occurrence - 1]?.end === firstSpan.end
        ) &&
        !(
          normalized.spans[occurrence + selected.length]?.start ===
            lastSpan.start &&
          normalized.spans[occurrence + selected.length]?.end === lastSpan.end
        ) &&
        !normalized.uncertainSpans.some(
          (span) =>
            span.start < balancedSpan.end && span.end > balancedSpan.start,
        ),
    };
  };

  const exactCandidates: LatexSourceMatch[] = [];
  const normalizedWindows: NormalizedSource[] = [];
  for (const { legacyPdfGlyphs, includeItemLabels } of glyphModes) {
    const normalized = normalizeLatexSource(
      source.slice(windowStart, windowEnd),
      windowStart,
      definitions,
      legacyPdfGlyphs,
      unicodeModels,
      itemLabels,
      includeItemLabels,
      pdfMathPrimes,
      sourceMode === 'literal' ? [{ start: 0, end: source.length }] : rawRanges,
      compiledLabels,
    );
    normalizedWindows.push(normalized);
    for (const selected of selections) {
      if (selected.length < MINIMUM_MATCH_LENGTH && !shortContext) continue;
      const needle = shortContext?.text ?? selected;
      for (
        let contextOccurrence = normalized.text.indexOf(needle);
        contextOccurrence >= 0;
        contextOccurrence = normalized.text.indexOf(
          needle,
          contextOccurrence + 1,
        )
      ) {
        const candidate = candidateAt(
          normalized,
          contextOccurrence + (shortContext?.start ?? 0),
          selected,
          shortContext && {
            start: contextOccurrence,
            end: contextOccurrence + needle.length,
          },
        );
        if (candidate) exactCandidates.push(candidate);
      }
    }
  }
  if (exactCandidates.length > 0) {
    exactCandidates.sort(
      (left, right) =>
        sourceDistance(left.startOffset, left.endOffset, anchorOffset) -
        sourceDistance(right.startOffset, right.endOffset, anchorOffset),
    );
    const closest = exactCandidates[0];
    // Unicode compatibility normalization and macro expansion can erase a
    // meaningful source distinction. Identical repeated source is harmless;
    // different source fragments with the same visible text are ambiguous.
    const excerpts = new Set(
      exactCandidates.map((candidate) =>
        source.slice(candidate.startOffset, candidate.endOffset),
      ),
    );
    const uniqueSpans = new Set(
      exactCandidates.map(
        (candidate) => `${candidate.startOffset}:${candidate.endOffset}`,
      ),
    );
    // Complete neighborhoods are the strongest evidence. Report them, so that
    // ambiguity here also prevents a weaker partial match elsewhere.
    if (shortContext && partialCandidates) {
      const support = shortContext.before.length + shortContext.after.length;
      for (const match of exactCandidates)
        partialCandidates.push({ match, support });
    }
    return {
      ...closest,
      exact:
        closest.exact &&
        excerpts.size === 1 &&
        (!shortSelection || uniqueSpans.size === 1),
    };
  }

  if (shortContext) {
    const candidates = collectPartialContext(
      normalizedWindows,
      selection,
      shortContext,
      candidateAt,
    );
    // A caller comparing several SyncTeX neighborhoods decides globally.
    if (partialCandidates) {
      partialCandidates.push(...candidates);
      return undefined;
    }
    return selectPartialContextMatch(candidates)?.match;
  }
  if (shortSelection) return undefined;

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
      const confidence = Math.max(
        ...normalizedWindows.map((normalized) => {
          const candidate = normalizedTextInSpan(normalized, candidateSpan);
          return candidate
            ? Math.max(
                ...selections.map((selected) =>
                  approximateSimilarity(selected, candidate),
                ),
              )
            : 0;
        }),
      );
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
