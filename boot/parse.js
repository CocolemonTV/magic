import { oops } from './errors.js';

const limit = 180;
function tooDeep(at) {
  throw oops(position(at), 'This goes too many levels deep.', 'Give part of it a name, or split it into smaller functions.');
}

const pairs = new Set('.. -> => == != <= >= << >> += -= *= /= %= +% -% *%'.split(' '));
const mistakes = new Map([
  [';', ['Magic has no semicolons.', 'End the statement with a newline.']],
  [':=', ['Magic uses `=` to give a name a value.', 'Write `let x = value` or `var x = value`.']],
  ['++', ['There is no `++` here.', 'Add one with `i += 1`.']],
  ['--', ['There is no `--` here.', 'Subtract one with `i -= 1`, or put a space between the two minus signs.']],
  ['&&', ['Magic spells this `and`.', 'Write `a and b`.']],
  ['||', ['Magic spells this `or`.', 'Write `a or b`.']],
  ['::', ['A dot joins names in Magic.', 'Write `Shape.Circle` or `shapes.area`.']],
  ['null', ['An empty optional is called `none`.', 'Use `none` with a type like `Int?`.']],
]);
const escapes = new Map([['n', '\n'], ['r', '\r'], ['t', '\t'], ['0', '\0'], ['\\', '\\']]);
const digits = /(?:0x[\da-fA-F](?:_?[\da-fA-F])*|0b[01](?:_?[01])*|\d(?:_?\d)*(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?)/y;
const word = /[a-zA-Z_][a-zA-Z_0-9]*/y;

function position(t) {
  return { file: t.file, line: t.line, col: t.col, len: t.len };
}

function lex(text, file, layout) {
  const tokens = [], comments = [], docs = new Map();
  let i = 0, line = 1, start = 0, lastLine = 0, depth = 0;
  const here = (at = i, len = 1) => ({ file, line, col: at - start + 1, len });
  function emit(s, at, value) {
    const t = { s, file, line, col: at - start + 1, len: i - at, at, value };
    if (line !== lastLine && docs.has(line - 1)) t.documented = true;
    tokens.push(t);
    layout?.push(t);
    lastLine = line;
  }
  function comment() {
    const at = i, own = line !== lastLine;
    while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
    const raw = text.slice(at, i);
    comments.push({ line, text: raw, own });
    if (own && raw.startsWith('///')) docs.set(line, raw.slice(3).trim());
    layout?.push({ s: '#comment', line, at, len: i - at, own });
  }
  function number() {
    const at = i;
    digits.lastIndex = i;
    const raw = digits.exec(text)[0];
    i += raw.length;
    if (i < text.length && /[a-zA-Z_0-9]/.test(text[i])) {
      throw oops(here(), 'This does not belong in the number.', 'Try `1_000`, `0xff`, `0b101` or `1.5e2`.');
    }
    const clean = raw.replaceAll('_', '');
    if (!clean.startsWith('0x') && /[.eE]/.test(clean)) {
      const n = Number(clean);
      if (!Number.isFinite(n)) throw oops(here(at, raw.length), 'This number is too large for Float.', 'Use a smaller exponent.');
      emit('#float', at, n);
    } else {
      // An integer literal can be wanted as Float. Bound the work before calling BigInt.
      const max = clean.startsWith('0b') ? 1024 : clean.startsWith('0x') ? 256 : 309;
      if (clean.replace(/^(0[xb])?0*/, '').length > max) {
        throw oops(here(at, raw.length), 'This number is too large for any number type.', 'Use a smaller number.');
      }
      emit('#int', at, BigInt(clean));
    }
  }
  function escape(quote) {
    const at = i++, c = text[i++];
    if (c === quote) return c;
    if (escapes.has(c)) return escapes.get(c);
    if (c === 'x') {
      const hex = text.slice(i, i + 2);
      if (!/^[\da-fA-F]{2}$/.test(hex)) throw oops(here(at, 2), 'This escape needs two hex digits.', 'Write a byte like `\\x41`.');
      if (quote === '"' && parseInt(hex, 16) > 127) throw oops(here(at, 4), 'In text, `\\x` stops at `\\x7F`.', 'Write the character itself or `\\u{E9}`. For a raw byte use `push_byte`.');
      i += 2;
      return String.fromCharCode(parseInt(hex, 16));
    }
    if (c === 'u' && quote === '"') {
      const hex = /^\{([\da-fA-F]{1,6})\}/.exec(text.slice(i, i + 8));
      const n = hex && parseInt(hex[1], 16);
      if (!hex || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) {
        throw oops(here(at, 2), 'This escape needs a Unicode character.', 'Write a code point like `\\u{1F34B}`.');
      }
      i += hex[0].length;
      return String.fromCodePoint(n);
    }
    throw oops(here(at, 2), 'This escape is unknown.', 'Write `\\\\` for a backslash or `\\n` for a newline.');
  }
  function byte() {
    const at = i++;
    const c = text[i];
    if (c === "'" || c === '\n' || c === '\r' || !c) {
      throw oops(here(at), 'Single quotes need one byte.', 'Write a byte like `\'a\'` or use double quotes for text.');
    }
    const value = c === '\\' ? escape("'").charCodeAt(0) : text.charCodeAt(i++);
    if (text[i] !== "'" || (c !== '\\' && value > 127)) {
      throw oops(here(at), 'Single quotes hold just one byte.', 'Use double quotes for text, or close a byte like `\'a\'` with a single quote.');
    }
    i++;
    emit('#byte', at, value);
  }
  function string() {
    const quote = here(), open = i++;
    emit('"', open);
    let at = i, value = '';
    while (i < text.length) {
      const c = text[i];
      if (c === '\n' || c === '\r') break;
      if (c === '\\') value += escape('"');
      else if ((c === '{' || c === '}') && text[i + 1] === c) {
        value += c;
        i += 2;
      } else if (c === '}') {
        throw oops(here(), 'This `}` has no opening `{`.', 'Write `}}` to put a brace in text.');
      } else if (c === '"' || c === '{') {
        if (i > at) emit('#text', at, value);
        if (c === '"') {
          emit('#quote', i++);
          return;
        }
        const brace = here();
        emit('#open', i++);
        scan(brace);
        at = i;
        value = '';
      } else value += text[i++];
    }
    throw oops(quote, 'This string is still open.', 'Add a closing double quote. Write `\\n` for a newline.');
  }
  // Keep the same cursor in interpolations so nested expressions retain their positions.
  function scan(interpolation) {
    if (++depth > limit) tooDeep(here());
    let braces = 0;
    while (i < text.length) {
      const c = text[i], at = i;
      if (c === ' ' || c === '\t') i++;
      else if (c === '\n' || c === '\r') {
        i += text.startsWith('\r\n', i) ? 2 : 1;
        start = i;
        line++;
      } else if (text.startsWith('//', i)) comment();
      else if (c === "'") byte();
      else if (c === '"') {
        const last = tokens.at(-1)?.s;
        if (interpolation && !braces && ([')', ']', '}', '#quote', '#int', '#float', '#byte'].includes(last) ||
            (/^[A-Za-z]/.test(last) && !keywords.has(last)))) {
          throw oops(interpolation, 'The expression in this string is still open.', 'Add `}` before the closing quote.');
        }
        string();
      }
      else if (c >= '0' && c <= '9') number();
      else if (/[a-zA-Z_]/.test(c)) {
        word.lastIndex = i;
        const name = word.exec(text)[0];
        i += name.length;
        if (name === 'null') throw oops(here(at, 4), ...mistakes.get(name));
        emit(name, at);
      } else if (c === '}' && interpolation && !braces) {
        emit('#close', i++);
        depth--;
        return;
      } else {
        if (c === '{') braces++;
        if (c === '}') braces--;
        const pair = text.slice(i, i + 2);
        const bad = mistakes.get(pair) ?? mistakes.get(c);
        if (bad) throw oops(here(at, mistakes.has(pair) ? 2 : 1), ...bad);
        if (!'(){}[],:.?!|&^~+-*/%<=>'.includes(c)) {
          throw oops(here(), 'This character has no meaning here.', 'Use letters, digits and underscores in names, and `//` for comments.');
        }
        const s = text.startsWith('..=', i) ? '..=' : pairs.has(pair) ? pair : c;
        i += s.length;
        emit(s, at);
      }
    }
    if (interpolation) throw oops(interpolation, 'This `{` in the string is still open.', 'Add `}` after the expression, or write `{{` for a plain brace.');
    tokens.push({ s: '#end', ...here(), at: i });
  }
  scan(null);
  return { tokens, comments, docs };
}

const precedence = new Map([
  '', 'else', 'or', 'and', '', '== != < <= > >=', '|', '^', '&', '<< >>', '+ - +% -%', '* / % *%',
].flatMap((ops, level) => ops.split(' ').map(op => [op, level])));
const assignments = new Set(['=', '+=', '-=', '*=', '/=', '%=']);
const exits = new Set(['return', 'fail', 'break', 'continue']);
const keywords = new Set(('let var for in while break continue return fail if else match ' +
  'true false none try take mut and or not together wild assert fn struct enum pub use extern const').split(' '));
const lower = s => /^[a-z]/.test(s);
const capital = s => /^[A-Z]/.test(s);
const node = (k, t, fields) => ({ k, file: t.file, line: t.line, col: t.col, len: t.len, ...fields });
const doExpr = (t, value) => node('Do', t, { value });

// The formatter can ask for the original token stream. Layout hints stay off the tree.
export function parse(text, file, layout = null) {
  const { tokens, comments, docs } = lex(text, file, layout);
  const groups = [];
  let i = 0, depth = 0, boundary = 0, arm = -1, header = -1;
  const cur = () => tokens[i];
  const prev = () => tokens[i - 1];
  const is = s => cur().s === s;
  const next = s => tokens[i + 1]?.s === s;
  const newline = () => i > 0 && cur().line > prev().line;
  function ended() {
    if (!newline() || is('.')) return false;
    if (prev().s === ')' && (is('->') || is('!'))) return false;
    if (is('else')) return true;
    const group = groups.at(-1);
    return group !== '(' && group !== '[' && group !== '#open' &&
      !precedence.has(prev().s) && !assignments.has(prev().s) &&
      ![',', '=>', '..', '..='].includes(prev().s);
  }
  function start() {
    boundary = i;
    if (layout) cur().start = true;
  }
  function advance() {
    if (i !== boundary && ended() && !is('}')) {
      error('This line starts a new statement.', 'Keep these parts on one line, or break after an operator.');
    }
    const t = tokens[i++];
    if (t.s === '(' || t.s === '[' || t.s === '{' || t.s === '#open') groups.push(t.s);
    if (t.s === ')' || t.s === ']' || t.s === '}' || t.s === '#close') groups.pop();
    return t;
  }
  function eat(s) {
    if (is(s)) return advance();
    return null;
  }
  function error(what, fix, at = cur()) {
    if (at.s === 'else' && newline()) {
      throw oops(position(at), '`else` starts a new line.', 'Put `else` on the same line as the value or closing `}` it follows.');
    }
    if (at.s === '{' && i && capital(prev().s)) {
      throw oops(position(at), 'Struct values use parentheses.', `Write \`${prev().s}(x: 1)\`.`);
    }
    throw oops(position(at), what, fix);
  }
  function need(s, fix) {
    return eat(s) || error(`Expected \`${s}\` here.`, fix ?? `Add \`${s}\` here.`, insertion());
  }
  function insertion() {
    if (!ended() || is('else')) return cur();
    const p = prev();
    return { file, line: p.line, col: p.col + p.len, len: 1 };
  }
  function close(s, open) {
    if (eat(s)) return;
    error(`The \`${open.s}\` on line ${open.line} needs a matching \`${s}\`.`,
      `Add \`${s}\` to close it.`, is('#end') ? open : cur());
  }
  function checkOpen(s, open) {
    if (!is(s) && (is('}') || is(']') || is(')') || is('#end') || is('#close'))) close(s, open);
  }
  function enter() {
    if (++depth > limit) tooDeep(cur());
  }
  function name(kind = 'name', upper = false) {
    const s = cur().s;
    if (kind === 'parameter' && s === '_') return advance().s;
    if (upper ? !capital(s) : !lower(s) || keywords.has(s)) {
      if (upper && /^(i(8|16|32|64)|u(8|16|32|64)|f(32|64)|int|float|str|bool|string)$/.test(s)) {
        const type = ({ i64: 'Int', f64: 'Float', string: 'Str' })[s] ?? s[0].toUpperCase() + s.slice(1);
        error('Type names start with a capital letter.', `Write \`${type}\` here.`);
      }
      error(`This ${kind} needs a ${upper ? 'capital' : 'small'} letter at the start.`,
        upper ? 'Try a name like `Point`.' : 'Try a name like `count`.');
    }
    return advance().s;
  }
  function doc(at) {
    if (!at.documented) return '';
    const lines = [];
    for (let n = at.line - 1; docs.has(n); n--) lines.push(docs.get(n));
    return lines.reverse().join('\n');
  }
  function series(left, right, read, tight = true) {
    const open = need(left);
    if (tight && layout) open.tight = true;
    const items = [];
    while (!is(right) && !is('#end')) {
      checkOpen(right, open);
      items.push(read());
      if (!eat(',')) {
        if (!is(right) && !is('#end') && !is('}') && !is(']') && !is(')')) {
          error(`Expected a comma or \`${right}\` here.`, `Put a comma between entries, or end the list with \`${right}\`.`);
        }
        break;
      }
    }
    close(right, open);
    return items;
  }
  const mode = () => eat('mut')?.s ?? eat('take')?.s ?? 'read';
  const generics = () => is('[') ? series('[', ']', () => name('type parameter', true)) : [];
  const result = () => ({ ret: eat('->') ? type() : null, err: eat('!') ? type() : null });
  const annotation = () => eat(':') ? type() : null;
  function type() {
    enter();
    const t = cur();
    let ty;
    if (eat('(')) {
      close(')', t);
      ty = node('TUnit', t);
    } else if (eat('fn')) {
      const params = series('(', ')', () => ({ mode: mode(), type: type() }));
      ty = node('TFn', t, { params, ...result() });
    } else {
      const mod = lower(t.s) && next('.') ? advance().s : null;
      if (mod) advance();
      const id = name('type', true);
      if (is('<') && (id === 'List' || id === 'Map')) {
        error(`Type arguments for \`${id}\` go in square brackets.`,
          id === 'List' ? 'Try `let xs: List[Int] = []`.' : 'Try `let counts: Map[Str, Int] = [:]`.');
      }
      const args = !ended() && is('[') ? series('[', ']', type) : [];
      ty = node('TName', t, { mod, name: id, args });
    }
    if (!ended() && eat('?')) {
      ty = node('TOpt', t, { of: ty });
      if (is('?')) error('An optional cannot hold another optional.', 'Keep just one `?` after the type.');
    }
    depth--;
    return ty;
  }
  function func(at, pub, method, external) {
    const id = name('function name');
    const vars = external ? [] : generics();
    let self = null, first = true;
    const params = series('(', ')', () => {
      const p = cur(), m = mode();
      if (method && first && is('self') && !next(':')) {
        advance();
        first = false;
        self = m;
        return null;
      }
      first = false;
      const id = name('parameter');
      need(':', 'Give the parameter a type, like `x: Int`.');
      return node('Param', p, { name: id, mode: m, type: type() });
    }).filter(Boolean);
    if (external) return node('Extern', at, { name: id, params, ret: eat('->') ? type() : null });
    const { ret, err } = result();
    const short = eat('=') ? expr() : null;
    const body = short ? null : block();
    return node('Fn', at, { name: id, pub, generics: vars, params, self, ret, err, body, short, doc: doc(at) });
  }
  function field() {
    const id = name('field');
    need(':', 'Give the field a type, like `x: Int`.');
    return { name: id, type: type() };
  }
  function aggregate(at, pub, struct) {
    const id = name('type', true), vars = generics(), fields = [], variants = [], fns = [];
    const open = need('{', 'Start the type body with `{`.');
    while (!is('}') && !is('#end')) {
      const t = cur();
      start();
      const visible = !!eat('pub');
      if (eat('fn')) fns.push(func(t, visible, true, false));
      else if (visible) error('Only methods take `pub` here.', 'Put `pub` on the type or on a method.');
      else if (struct) {
        fields.push({ ...field(), value: eat('=') ? expr() : null, at: position(t) });
      } else {
        const id = name('variant', true);
        variants.push({ name: id, fields: is('(') ? series('(', ')', field) : [], at: position(t) });
      }
      eat(',');
    }
    close('}', open);
    const members = struct ? { fields } : { variants };
    return node(struct ? 'Struct' : 'Enum', at, { name: id, pub, generics: vars, ...members, fns, doc: doc(at) });
  }
  function item() {
    start();
    const t = cur(), pub = !!eat('pub');
    if (eat('use')) return node('Use', t, { name: name('module name') });
    if (eat('fn')) return func(t, pub, false, false);
    if (eat('extern')) {
      need('fn', 'Declare a C function with `extern fn`.');
      return func(t, pub, false, true);
    }
    if (eat('struct')) return aggregate(t, pub, true);
    if (eat('enum')) return aggregate(t, pub, false);
    if (eat('const')) {
      const id = /^[A-Z][A-Z_0-9]*$/.test(cur().s) ? advance().s : name('constant');
      const ty = annotation();
      need('=', 'Give the constant a value with `=`.');
      return node('Const', t, { name: id, pub, type: ty, value: expr() });
    }
    if (eat('test')) {
      if (!is('"')) error('A test needs a name in double quotes.', 'Try `test "adds up" { assert 1 + 1 == 2 }`.');
      const str = string();
      if (str.parts.length !== 1 || typeof str.parts[0] !== 'string') {
        error('A test name needs plain text.', 'Leave expressions out of the name.', str);
      }
      return node('Test', t, { name: str.parts[0], body: block() });
    }
    error('A declaration belongs here.', 'Start with `fn`, `struct`, `enum`, `use`, `const`, `test` or `extern fn`. Put statements inside a function.');
  }

  function block() {
    enter();
    const open = need('{', 'Start the block with `{` and close it with `}`.');
    const body = [];
    while (!is('}') && !is('#end')) {
      start();
      const stmt = statement();
      body.push(stmt);
      if (is('}') || is('#end') || newline()) continue;
      error('Two statements share this line.', 'Start the next statement on a new line.');
    }
    close('}', open);
    depth--;
    return body;
  }
  function condition() {
    let id = null;
    if (eat('let')) {
      id = name();
      need('=', 'Write `let x = value` to look inside an optional.');
    }
    return { let: id, cond: beforeBlock() };
  }
  function beforeBlock() {
    const outer = header;
    header = groups.length;
    const value = expr();
    header = outer;
    return value;
  }
  function otherwise() {
    if (is('else') && newline()) error();
    return eat('else');
  }
  function branch(value) {
    enter();
    const t = advance(), test = condition(), yes = block();
    let no = null;
    if (otherwise()) {
      if (is('if')) {
        const at = cur(), nested = branch(value);
        no = [value ? doExpr(at, nested) : nested];
      } else no = block();
    } else if (value) error('An `if` used as a value needs both choices.', 'Add `else { value }` after the closing brace.', insertion());
    depth--;
    return node(value ? 'IfVal' : 'If', t, { ...test, then: yes, else: no });
  }
  function loop(t) {
    if (!is('mut') && !next(',') && !next('in')) {
      error('A `for` loop needs a name and a collection.', 'Write `for x in items { ... }`, or use `while condition { ... }`.');
    }
    const names = [];
    do {
      if (names.length === 2) error('A loop has at most two names.', 'Write `for item in items` or `for i, item in items`.');
      const mut = eat('mut');
      names.push({ name: eat('_')?.s ?? name('loop name'), mut: !!mut });
      if (mut && is(',')) error('A loop index or key cannot change.', 'Put `mut` on the second name, like `for i, mut x in items`.', mut);
    } while (eat(','));
    need('in', 'Write `for x in items { ... }`.');
    const from = beforeBlock(), range = eat('..') ?? eat('..=');
    const over = range ? node('Range', range, { from, to: beforeBlock(), closed: range.s === '..=' }) : from;
    return node('For', t, { names, over, body: block() });
  }
  function together(t) {
    const open = need('{', 'Put the calls inside `together { ... }`.'), parts = [];
    while (!is('}') && !is('#end')) {
      const p = cur();
      start();
      const id = eat('let') ? name() : null;
      if (id) need('=', 'Write `let x = f()` to name the result.');
      const call = expr();
      if (call.k !== 'Call') error('Each line of `together` needs a call.', 'Write `f()` or `let x = f()` and handle failures outside the block.', p);
      parts.push({ name: id, call, at: position(p) });
    }
    close('}', open);
    return node('Together', t, { parts });
  }
  function leave() {
    const t = advance();
    if (t.s === 'break') return node('Break', t);
    if (t.s === 'continue') return node('Continue', t);
    if (t.s === 'fail') return node('Fail', t, { value: expr() });
    const bare = ended() || startsPattern(i) || ['}', ')', ']', ',', '#end', '#close'].includes(cur().s);
    return node('Return', t, { value: bare ? null : expr() });
  }
  function statement() {
    const t = cur();
    if (eat('let') || eat('var')) {
      if (is('mut')) error('A changeable variable starts with `var`.', 'Write `var x = value`.');
      if (is('_')) error('`_` throws away a value.', 'Write `_ = value` without `let` or `var`.');
      const id = name('variable'), ty = annotation();
      need('=', 'Give the variable a starting value with `=`.');
      return node('Let', t, { name: id, mut: t.s === 'var', type: ty, value: expr() });
    }
    if (eat('_')) {
      need('=', 'Write `_ = value` to throw a result away.');
      return node('Drop', t, { value: expr() });
    }
    if (is('if')) return branch(false);
    if (eat('while')) return node('While', t, { ...condition(), body: block() });
    if (eat('for')) return loop(t);
    if (eat('together')) return together(t);
    if (eat('wild')) return node('Wild', t, { body: block() });
    if (exits.has(t.s)) return leave();
    if (eat('assert')) {
      const start = cur(), cond = expr(), end = prev().at + prev().len;
      if (layout) start.verbatim = end;
      return node('Assert', t, { cond, text: text.slice(start.at, end) });
    }
    const place = expr();
    if (!ended() && assignments.has(cur().s)) {
      const op = advance().s;
      if (!['Name', 'Dot', 'Index'].includes(place.k)) {
        error('This is not a place that can change.', 'Assign to a variable, a field or a list or map slot.', t);
      }
      return node('Set', t, { op, place, value: expr() });
    }
    return doExpr(t, place);
  }

  function string() {
    const open = advance(), parts = [];
    while (!eat('#quote')) {
      if (is('#text')) parts.push(advance().value);
      else {
        const brace = need('#open');
        if (is('#close')) error('The braces in this string are empty.', 'Put an expression between them, or use `{{}}` for plain braces.', brace);
        parts.push(expr());
        if (!eat('#close')) error('The expression in this string needs a closing brace.', 'Add `}` just after the expression.');
      }
    }
    return node('Text', open, { parts: parts.length ? parts : [''] });
  }
  function literal() {
    const t = cur();
    if (is('"')) return string();
    if (eat('#int')) return node('Int', t, { value: t.value });
    if (eat('#float')) return node('Float', t, { value: t.value });
    if (eat('#byte')) return node('Byte', t, { value: t.value });
    if (eat('true') || eat('false')) return node('Bool', t, { value: t.s === 'true' });
    return null;
  }
  function patternLiteral() {
    if (is('-') && (next('#int') || next('#float'))) {
      const t = advance();
      if (layout) t.prefix = true;
      return node('Un', t, { op: '-', of: literal() });
    }
    return literal() ?? error('Expected a pattern here.', 'Try a literal, a name, `.Variant`, `none` or `_`.');
  }
  function pattern() {
    const t = cur();
    if (eat('_')) return node('PAny', t);
    if (eat('none')) return node('PNone', t);
    if (eat('.')) {
      if (layout) t.prefix = true;
      const id = name('variant', true);
      const binds = is('(') ? series('(', ')', () => eat('_') ? null : name()) : null;
      return node('PVariant', t, { name: id, binds });
    }
    if (lower(t.s) && !keywords.has(t.s)) return node('PName', t, { name: name() });
    const from = patternLiteral(), range = eat('..') ?? eat('..=');
    if (range) return node('PRange', t, { from, to: patternLiteral(), closed: range.s === '..=' });
    return node('PLit', t, { value: from });
  }
  function choice(min = 0) {
    if (is('{')) return block();
    if (exits.has(cur().s)) return [leave()];
    return [doExpr(cur(), expr(min))];
  }
  function match(t) {
    const on = beforeBlock(), open = need('{', 'Put the patterns inside `match value { ... }`.'), arms = [];
    while (!is('}') && !is('#end')) {
      const p = cur(), pats = [];
      start();
      do pats.push(pattern()); while (eat('|'));
      need('=>', 'Separate the pattern and its result with `=>`.');
      const outer = arm;
      arm = groups.length;
      const body = choice();
      arm = outer;
      arms.push(node('Arm', p, { pats, body, at: position(p) }));
      eat(',');
    }
    close('}', open);
    return node('Match', t, { on, arms });
  }
  function collection() {
    const t = cur();
    if (next(':')) {
      advance();
      advance();
      close(']', t);
      return node('MapLit', t, { items: [] });
    }
    let map;
    const items = series('[', ']', () => {
      const key = expr();
      map ??= is(':');
      if (!map) return key;
      need(':', 'Put `:` between a map key and its value.');
      return { key, value: expr() };
    }, false);
    return node(map ? 'MapLit' : 'List', t, { items });
  }
  function atom() {
    const t = cur(), lit = literal();
    if (lit) return lit;
    if (eat('none')) return node('None', t);
    if (eat('(')) {
      if (eat(')')) return node('Unit', t);
      checkOpen(')', t);
      const value = expr();
      close(')', t);
      return value;
    }
    if (is('[')) return collection();
    if (is('if')) return branch(true);
    if (eat('match')) return match(t);
    if (eat('fn')) {
      const params = series('(', ')', () => name('parameter'));
      need('=>', 'Write a function value like `fn(a, b) => a < b`.');
      return node('Lambda', t, { params, body: expr() });
    }
    if (eat('.')) {
      if (layout) t.prefix = true;
      return node('Variant', t, { name: name('variant', true) });
    }
    if (eat('-') || eat('~') || eat('not')) {
      if (layout && t.s !== 'not') t.prefix = true;
      return node('Un', t, { op: t.s, of: expr(t.s === 'not' ? 5 : 12) });
    }
    if (eat('take') || eat('mut') || eat('try')) {
      return node(t.s === 'take' ? 'Take' : t.s === 'mut' ? 'Mut' : 'Try', t, { of: expr(12) });
    }
    if (capital(t.s) || (lower(t.s) && next('.') && capital(tokens[i + 2]?.s) && !startsPattern(i + 1))) {
      return node('TypeRef', t, { type: type() });
    }
    if (lower(t.s) && !keywords.has(t.s)) return node('Name', t, { name: advance().s });
    if (is('!')) error('`!` marks a function that can fail.', 'Write `not x` to reverse a Bool.');
    if (is('&')) error('Magic passes values without a pointer.', 'Pass `x` to read it, or `mut x` to change it.');
    error('Expected a value here.', 'Write a name, a literal or a call like `f()`.');
  }

  function index(of) {
    const t = advance();
    if (layout) t.tight = true;
    checkOpen(']', t);
    const from = is('..') || is('..=') ? null : indexArg();
    const range = eat('..') ?? eat('..=');
    if (range) {
      const to = is(']') ? null : expr();
      close(']', t);
      return node('Slice', t, { of, from, to, closed: range.s === '..=' });
    }
    const args = [from];
    while (eat(',') && !is(']')) args.push(indexArg());
    close(']', t);
    return node('Index', t, { of, args });
  }
  function indexArg() {
    if (is('fn') || (is('(') && next(')'))) return node('TypeRef', cur(), { type: type() });
    return expr();
  }
  function argument() {
    let id = null;
    if (!is('[') && next(':')) {
      id = name('argument');
      advance();
    }
    return { name: id, value: expr() };
  }
  function fallback(of) {
    const t = otherwise();
    let id = null;
    if (header !== groups.length && is('(') && lower(tokens[i + 1].s) && !keywords.has(tokens[i + 1].s) &&
        tokens[i + 2]?.s === ')' && tokens[i + 3]?.s === '{') {
      advance();
      id = name();
      advance();
    }
    return node('Else', t, { of, name: id, body: choice(2) });
  }
  // A dot can also start the next match arm, even after a complete expression.
  function startsPattern(j) {
    if (arm !== groups.length || tokens[j]?.s !== '.' || !capital(tokens[j + 1]?.s)) return false;
    j += 2;
    if (tokens[j].s === '(') {
      j++;
      while (lower(tokens[j].s) || tokens[j].s === '_' || tokens[j].s === ',') j++;
      if (tokens[j++].s !== ')') return false;
    }
    return tokens[j].s === '=>' || tokens[j].s === '|';
  }
  function expr(min = 0) {
    enter();
    let l = atom(), compared = false;
    while (!ended()) {
      const t = cur(), op = t.s;
      if (is('(')) l = node('Call', t, { of: l, args: series('(', ')', argument) });
      else if (is('[')) l = index(l);
      else if (is('.')) {
        if (startsPattern(i)) break;
        advance();
        const id = capital(cur().s) ? advance().s : name('field or method');
        l = node('Dot', t, { of: l, name: id });
      } else {
        const level = precedence.get(op);
        if (!level || level < min) break;
        if (level === 5) {
          if (compared) error('Comparisons cannot be chained.', 'Join two comparisons with `and`, like `a < b and b < c`.');
          compared = true;
        }
        if (op === 'else') l = fallback(l);
        else {
          advance();
          l = node('Bin', t, { op, l, r: expr(level + 1) });
        }
      }
    }
    depth--;
    return l;
  }

  const items = [];
  while (!is('#end')) items.push(item());
  return node('File', { file, line: 1, col: 1, len: 1 }, { items, comments });
}
