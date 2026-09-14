'use strict';
// This is a source-boundary parser, not a TeX evaluator. Only registered,
// brace-delimited rendering arguments are instrumented. TeX executes the macros.
const DEFAULT_MACROS = {
  proofstep: ['text'],
  notehead: ['text'],
  noteidea: ['text', 'text'],
  notetheorem: ['text', 'opaque', 'text'],
};
function commandAt(s, i) {
  return /^\\([A-Za-z@]+|[^\r\n])/u.exec(s.slice(i));
}
function skip(s, i) {
  while (i < s.length) {
    if (/\s/u.test(s[i])) i++;
    else if (s[i] === '%') {
      const n = s.indexOf('\n', i);
      i = n < 0 ? s.length : n + 1;
    } else break;
  }
  return i;
}
function group(s, at, open = '{', close = '}') {
  const start = skip(s, at);
  if (s[start] !== open) return null;
  let depth = 1;
  for (let i = start + 1; i < s.length; i++) {
    if (s[i] === '\\') {
      const c = commandAt(s, i);
      if (c) i += c[0].length - 1;
    } else if (s[i] === '%') {
      const n = s.indexOf('\n', i);
      if (n < 0) break;
      i = n;
    } else if (s[i] === open) depth++;
    else if (s[i] === close && --depth === 0)
      return { start, end: i + 1, innerStart: start + 1, innerEnd: i };
  }
  throw new Error(`Unclosed ${open} at offset ${start}`);
}
function instrument(source, file, spans, options = {}) {
  const macros = { ...DEFAULT_MACROS, ...(options.macros || {}) };
  for (const [name, roles] of Object.entries(macros))
    if (
      !/^[A-Za-z@]+$/.test(name) ||
      !Array.isArray(roles) ||
      roles.length < 1 ||
      roles.length > 9 ||
      roles.some((role) => !['text', 'opaque'].includes(role))
    )
      throw new Error('Invalid tracked macro registration: ' + name);
  const diagnostics = [];
  const document = /\\begin\s*\{document\}/u.exec(source);
  // Dependencies containing definitions retain their original token lists.
  if (!document && !options.fragment) return { text: source, diagnostics };
  if (
    /\\(?:DocumentMetadata|PDFSourceSpan)\b/u.test(source) ||
    /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*tagpdf/u.test(source)
  )
    throw new Error(
      `${file}: existing PDF tagging or reserved source-tracking commands are unsupported`,
    );
  const bodyStart = document ? document.index + document[0].length : 0;
  const forbidden =
    /\\(?:catcode|scantokens|directlua|latelua|pdfextension|pdfliteral|PDFSourceSpan)\b/u;
  const clean = source.slice(bodyStart).replace(/(?<!\\)%[^\n]*/gu, '');
  if (forbidden.test(clean))
    throw new Error(
      `${file}: unsupported tokenization or PDF programming in tracked document`,
    );
  const edits = [];
  function span(start, end, kind, parent) {
    const id = spans.length + 1;
    spans.push({ id, file, start, end, kind, parent });
    return id;
  }
  function wrap(start, end, id) {
    edits.push({ at: start, text: `\\PDFSourceSpan{${id}}{`, order: 1 });
    edits.push({ at: end, text: '}', order: -1 });
  }
  function scan(start, end, parent) {
    let tikzDepth = 0;
    for (let i = start; i < end;) {
      if (source[i] === '%') {
        const n = source.indexOf('\n', i);
        i = n < 0 ? end : n + 1;
        continue;
      }
      if (tikzDepth && source[i] === '[') {
        i = group(source, i, '[', ']').end;
        continue;
      }
      if (
        tikzDepth &&
        options.tikzLabels !== false &&
        source.slice(i).match(/^node\b/u) &&
        !/[A-Za-z]/u.test(source[i - 1] || '')
      ) {
        const prefix =
          /^node\s*(?:\[[^\]]*\]\s*)?(?:\([^)]*\)\s*)?(?:at\s*\([^)]*\)\s*)?/u.exec(
            source.slice(i),
          );
        const label = group(source, i + prefix[0].length);
        if (label && label.innerEnd > label.innerStart) {
          const id = span(
            label.innerStart,
            label.innerEnd,
            'diagram-label',
            parent,
          );
          wrap(label.innerStart, label.innerEnd, id);
          scan(label.innerStart, label.innerEnd, id);
          i = label.end;
          continue;
        }
      }
      if (source[i] !== '\\') {
        i++;
        continue;
      }
      const c = commandAt(source, i);
      if (!c) {
        i++;
        continue;
      }
      const name = c[1],
        from = i;
      i += c[0].length;
      if (
        [
          'newcommand',
          'renewcommand',
          'providecommand',
          'DeclareRobustCommand',
        ].includes(name)
      ) {
        if (source[i] === '*') i++;
        const macro = group(source, i);
        if (!macro) throw new Error(`${file}: use braced macro declarations`);
        i = macro.end;
        for (let j = 0; j < 2; j++) {
          const opt = group(source, i, '[', ']');
          if (opt) i = opt.end;
        }
        const body = group(source, i);
        if (body) i = body.end;
        continue;
      }
      if (
        [
          'def',
          'edef',
          'xdef',
          'gdef',
          'newenvironment',
          'renewenvironment',
        ].includes(name)
      )
        throw new Error(
          `${file}: move primitive or environment definitions into the preamble`,
        );
      if (name === 'end') {
        const env = group(source, i);
        if (env && source.slice(env.innerStart, env.innerEnd) === 'tikzpicture')
          tikzDepth--;
      }
      if (name === 'begin') {
        const env = group(source, i);
        if (!env) continue;
        const envName = source.slice(env.innerStart, env.innerEnd);
        if (envName === 'tikzpicture') tikzDepth++;
        if (
          [
            'verbatim',
            'Verbatim',
            'lstlisting',
            'filecontents',
            'filecontents*',
            'comment',
            'minted',
          ].includes(envName)
        ) {
          const close = `\\end{${envName}}`;
          const stop = source.indexOf(close, env.end);
          if (stop < 0) throw new Error(`${file}: unclosed ${envName}`);
          if (parent)
            throw new Error(
              `${file}: verbatim content inside a tracked argument is unsupported`,
            );
          i = stop + close.length;
          continue;
        }
      }
      if (name === 'verb' || name === 'lstinline') {
        if (parent)
          throw new Error(
            `${file}: inline verbatim inside tracked content is unsupported`,
          );
        const delimiter = source[i];
        const stop = source.indexOf(delimiter, i + 1);
        i = stop < 0 ? end : stop + 1;
        continue;
      }
      if (name === 'node' && options.tikzLabels !== false) {
        // Support standalone TikZ node statements, with literal options and
        // coordinates followed by one brace-delimited label and a semicolon.
        let cursor = i,
          label;
        for (; cursor < end && source[cursor] !== ';';) {
          if (source[cursor] === '[') {
            const opt = group(source, cursor, '[', ']');
            cursor = opt.end;
          } else if (source[cursor] === '{') {
            label = group(source, cursor);
            cursor = label.end;
            break;
          } else if (source[cursor] === '\\' || source[cursor] === '%') break;
          else cursor++;
        }
        if (
          label &&
          label.innerEnd > label.innerStart &&
          source[skip(source, label.end)] === ';'
        ) {
          const id = span(
            label.innerStart,
            label.innerEnd,
            'diagram-label',
            parent,
          );
          wrap(label.innerStart, label.innerEnd, id);
          scan(label.innerStart, label.innerEnd, id);
          i = label.end;
        }
        continue;
      }
      if (!(name in macros)) continue;
      const roles = macros[name];
      const args = [];
      let cursor = i;
      for (const role of roles) {
        const arg = group(source, cursor);
        if (!arg)
          throw new Error(
            `${file}: \\${name} needs ${roles.length} braced arguments; optional/starred/unbraced forms are unsupported`,
          );
        args.push({ ...arg, role });
        cursor = arg.end;
      }
      const id = span(from, cursor, 'invocation', parent);
      wrap(from, cursor, id);
      for (const arg of args) {
        if (arg.role === 'text' && arg.innerEnd > arg.innerStart) {
          const child = span(arg.innerStart, arg.innerEnd, 'argument', id);
          wrap(arg.innerStart, arg.innerEnd, child);
          scan(arg.innerStart, arg.innerEnd, child);
        }
      }
      i = cursor;
    }
  }
  scan(bodyStart, source.length, undefined);
  // Reverse insertion preserves source offsets. At a shared boundary close the
  // previous scope before opening the next one in the resulting token stream.
  edits.forEach((edit, index) => {
    edit.sequence = index;
  });
  edits.sort(
    (a, b) => b.at - a.at || b.order - a.order || b.sequence - a.sequence,
  );
  let text = source;
  for (const edit of edits)
    text = text.slice(0, edit.at) + edit.text + text.slice(edit.at);
  if (document)
    text =
      text.slice(0, document.index) +
      '\\RequirePackage{pdfsourcetrack}' +
      text.slice(document.index);
  return { text, diagnostics };
}
module.exports = { instrument, DEFAULT_MACROS };
