import { parse } from './parse.js';

const left = new Set(['(', '[', '#open', '"', '#text', '#close', '.', '..', '..=']);
const right = new Set([')', ']', '#close', '#quote', '#open', '#text', ',', ':', '?', '..', '..=']);

function space(a, b) {
  if (!a) return false;
  if (b.s === '#comment') return true;
  if (a.s === '-' && b.s === '-') return true;
  if (b.tight || a.prefix || left.has(a.s) || right.has(b.s)) return false;
  if (b.s === '.' && !b.prefix) return false;
  return !(a.s === '{' && b.s === '}');
}

function prepare(text, layout) {
  const tokens = [], groups = [];
  let prev, width = 0, breaks = 0;
  for (let i = 0; i < layout.length; i++) {
    const t = layout[i];
    let last = t;
    // Assert.text is printed on failure and must survive a round trip exactly.
    if (t.verbatim) {
      while (layout[i + 1]?.at < t.verbatim) last = layout[++i];
      t.s = '#assert';
      t.tight = false;
    }
    t.raw = text.slice(t.at, last.at + last.len);
    t.space = space(prev, t);
    t.blank = prev && t.line > prev.line + 1;
    t.line = last.line;
    t.hard = t.start || t.own || prev?.s === '#comment' || (t.s === '}' && prev.s !== '{');
    if (t.hard) breaks++;
    if (t.space) width++;
    if (t.s === '(' || t.s === '[') groups.push({ t, width, breaks });
    width += t.raw.length;
    if (t.s === ')' || t.s === ']') {
      const open = groups.pop();
      open.t.width = breaks === open.breaks ? width - open.width : Infinity;
    }
    tokens.push(t);
    prev = t;
  }
  return tokens;
}

export function fmt(text, file) {
  const layout = [];
  parse(text, file, layout);
  const lines = [], groups = [];
  let line = '', indent = 0, prev;
  for (const t of prepare(text, layout)) {
    const close = t.s === ')' || t.s === ']';
    const open = t.s === '(' || t.s === '[';
    const split = groups.at(-1);
    if (close && groups.pop()) indent--;
    if (t.s === '}') {
      groups.pop();
      indent--;
    }
    const wrap = split && (close || prev.s === ',' || prev.s === '(' || prev.s === '[');
    if (t.hard || (wrap && t.s !== '#comment')) {
      if (line) lines.push(line);
      if (t.blank && lines.length) lines.push('');
      line = '';
    }
    if (!line) {
      const extra = prev?.s === '#comment' && !t.start && !t.own && !close && !split && t.s !== '}';
      line = '    '.repeat(indent + (extra ? 1 : 0));
    } else if (t.space) line += ' ';
    if (open) {
      const multiline = t.width > 2 && line.length + t.width > 100;
      groups.push(multiline);
      if (multiline) indent++;
    }
    if (t.s === '{') {
      groups.push(false);
      indent++;
    }
    line += t.raw;
    prev = t;
  }
  if (line) lines.push(line);
  return lines.length ? lines.join('\n') + '\n' : '';
}
