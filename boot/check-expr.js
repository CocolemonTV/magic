import { oops } from './errors.js';
import { BOOL, INT, FLOAT, STR, U8, UNIT, NEVER, plain, show } from './types.js';
import { item, unknown, quote, mismatch, listOf, mapOf, comparable, arity } from './check-types.js';
import { expr, hold, view, move, read, own, fork, join, finish, bind, access } from './check-flow.js';
import { builtinNames, field, call, ordered, reference, explicitTypes } from './check-calls.js';

export function coerce(c, a, x, want) {
  if (!want || want === x.t || x.t === NEVER) return x;
  if (want.k === 'opt' && want.of === x.t)
    return expr(a, 'some', want, { of: x });
  mismatch(a, want, x.t);
}

export function checkExpr(c, a, want = null, options = {}) {
  const x = raw(c, a, want, options);
  c.p.seen?.(a, x.t);
  if (!options.project) access(c, x, a);
  if (x.t.k === 'res' && !options.failing)
    throw oops(a, `This call can fail with ${quote(x.t.err)}.`, 'Use `try` to pass the error on, `else` to handle it, or `_ =` to discard it.');
  if (x.t === NEVER) {
    c.alive = false;
    if (!options.exit) throw oops(a, 'This call stops the program before it can give a value.', 'Put it on a line of its own.');
  }
  return coerce(c, a, x, options.hint ? null : want);
}

export function literal(a, want = null) {
  const neg = a.k === 'Un', b = neg ? a.of : a;
  if (b.k === 'Bool') return expr(a, 'bool', BOOL, { value: b.value });
  if (b.k === 'Text') {
    if (b.parts.some(p => typeof p !== 'string'))
      throw oops(a, 'A pattern needs fixed text.', 'Remove the expressions inside this text.');
    return expr(a, 'str', STR, { value: b.parts.join('') });
  }
  const byte = b.k === 'Byte';
  const t = byte ? U8 : want?.k === 'num' ? want : b.k === 'Float' ? FLOAT : INT;
  if (b.k === 'Float' && t.int) mismatch(a, t, FLOAT);
  const value = (neg ? -1 : 1) * Number(b.value);
  if (!t.int) {
    if (!Number.isFinite(t.bits === 32 ? Math.fround(value) : value))
      throw oops(a, `This number doesn't fit in ${quote(t)}.`, 'Use a smaller number or a wider floating-point type.');
    return expr(a, 'float', t, { value });
  }
  const v = neg ? -BigInt(b.value) : BigInt(b.value);
  const limit = 1n << BigInt(t.bits - (t.signed ? 1 : 0));
  const min = t.signed ? -limit : 0n;
  if (v < min || v >= limit)
    throw oops(a, `${v} doesn't fit in ${quote(t)}.`, `Use a number from ${min} to ${limit - 1n}, or choose another type.`);
  return expr(a, 'int', t, { value: v });
}

function lookup(c, a, name, mod, want) {
  if (!mod && c.outer?.has(name))
    throw oops(a, `A function cannot capture ${quote(name)} from its surroundings.`, 'Pass the value as a parameter instead.');
  const d = item(c, a, mod, name);
  if (d?.k === 'Const') return c.p.constant(c, d, a);
  if (d?.k === 'Fn' || d?.k === 'Extern') return reference(c, a, d, [], null, want);
  unknown(a, 'name', name, [...c.vars.keys(), ...c.mod.items.keys(), ...builtinNames]);
}

function index(c, a, inserting) {
  if (a.of.k === 'Name' && !c.vars.has(a.of.name)) {
    const d = c.mod.items.get(a.of.name);
    if (d?.k === 'Fn') return reference(c, a, d, explicitTypes(c, a));
  }
  if (a.of.k === 'Dot' && a.args.every(x => x.k === 'TypeRef') &&
      (a.of.of.k === 'TypeRef' || (a.of.of.k === 'Name' && c.mod.uses.has(a.of.of.name))))
    return call(c, { ...a, of: a, args: [] }, null, true);
  const of = checkExpr(c, a.of), t = of.t;
  if (!['list', 'map', 'str'].includes(t.k))
    throw oops(a, `${quote(t)} can't be indexed.`, 'Use brackets on a List, Map or Str.');
  arity(a, 'index', 1, a.args.length);
  const n = c.locks.length;
  hold(c, of);
  let at = checkExpr(c, a.args[0], t.from ?? INT);
  if (inserting && t.k === 'map') at = own(c, a.args[0], at);
  c.locks.length = n;
  return expr(a, 'index', t.of ?? t.to ?? U8, { of, at });
}

function slice(c, a) {
  const of = checkExpr(c, a.of), n = c.locks.length;
  if (of.t.k !== 'list' && of.t !== STR)
    throw oops(a, `${quote(of.t)} can't be sliced.`, 'Use a List or Str before the brackets.');
  hold(c, of);
  const from = a.from ? checkExpr(c, a.from, INT) : null;
  let to = a.to ? checkExpr(c, a.to, INT) : null;
  if (a.closed) {
    if (!to) throw oops(a, 'An inclusive slice needs an end.', 'Use `..` to go to the end.');
    to = expr(a, 'bin', INT, { op: '+', l: to, r: expr(a, 'int', INT, { value: 1n }) });
  }
  c.locks.length = n;
  return expr(a, 'slice', of.t, { of, from, to });
}

function collection(c, a, want) {
  const list = a.k === 'List';
  let t = want?.k === (list ? 'list' : 'map') ? want : null;
  let key = t?.from, val = t?.of ?? t?.to;
  if (!t && !a.items.length)
    throw oops(a, `An empty ${list ? 'list' : 'map'} needs a type.`, `Write the type, for example ${quote(list ? 'List[Int]' : 'Map[Str, Int]')}.`);
  function value(node) {
    const x = own(c, node, checkExpr(c, node, val));
    val ??= x.t;
    return x;
  }
  const items = a.items.map(entry => {
    if (list) return value(entry);
    const k = own(c, entry.key, checkExpr(c, entry.key, key));
    key ??= k.t;
    return [k, value(entry.value)];
  });
  t ??= list ? listOf(c, val, a) : mapOf(c, key, val, a);
  return expr(a, list ? 'list' : 'maplit', t, { items });
}

export function operation(a, op, t) {
  if (op === '==' || op === '!=') { comparable(a, t); return BOOL; }
  if (['<', '>', '<=', '>='].includes(op)) {
    if (ordered(t)) return BOOL;
  } else {
    if (op === '+' && t === STR) return STR;
    if (t.k === 'num' && (t.int || ['+', '-', '*', '/', '%'].includes(op))) return t;
  }
  throw oops(a, `${quote(op)} doesn't work on ${quote(t)}.`, 'Choose compatible operands, or convert them to numbers first.');
}

function needsType(a) {
  return ['None', 'Variant', 'Int', 'Float'].includes(a.k) || (a.k === 'Call' && a.of.k === 'Variant')
    || (a.k === 'Un' && a.op === '-' && needsType(a.of)) || (a.items && !a.items.length);
}

export function hint(c, a) {
  if (a.k === 'Mut' || a.k === 'Take') return hint(c, a.of);
  if (a.k === 'Name') return c.vars.get(a.name)?.t;
  if (a.k === 'Dot') return hint(c, a.of)?.fields?.find(f => f.name === a.name)?.t;
  if (a.k === 'Index') {
    const t = hint(c, a.of);
    return t === STR ? U8 : t?.of ?? t?.to;
  }
  if (a.k === 'Byte') return U8;
  if (a.k === 'Call' && a.of.k === 'TypeRef') {
    const type = a.of.type;
    if (type.args?.length || (!type.mod && !c.mod.items.get(type.name)?.generics?.length))
      return c.p.resolve(c, type);
  }
}

function binary(c, a, want) {
  const { op } = a;
  if (op === 'and' || op === 'or') {
    const l = checkExpr(c, a.l, BOOL), b = fork(c);
    const r = checkExpr(b, a.r, BOOL);
    join(c, [c, b]);
    return expr(a, op, BOOL, { l, r });
  }
  const eq = op === '==' || op === '!=';
  const comparison = eq || ['<', '>', '<=', '>='].includes(op);
  // A number or none has no effects. The other operand can supply its type
  // even when it is a call, without checking that call twice.
  if (['None', 'Int', 'Float'].includes(a.l.k) && !needsType(a.r) && (comparison || !want)) {
    const r = checkExpr(c, a.r);
    const l = checkExpr(c, a.l, r.t);
    return expr(a, 'bin', operation(a, op, l.t), { op, l, r });
  }
  const expected = (comparison ? null : want) ?? (needsType(a.l) && !needsType(a.r) ? hint(c, a.r) : null);
  let l = checkExpr(c, a.l, expected, { hint: true });
  const other = eq && hint(c, a.r);
  if (other?.k === 'opt' && other.of === l.t) l = coerce(c, a.l, l, other);
  const n = c.locks.length;
  if (!plain(l.t) || eq) hold(c, l);
  const r = checkExpr(c, a.r, l.t);
  c.locks.length = n;
  return expr(a, 'bin', operation(a, op, l.t), { op, l, r });
}

function unary(c, a, want) {
  const op = a.op;
  if (op === '-' && ['Int', 'Float'].includes(a.of.k)) return literal(a, want);
  const of = checkExpr(c, a.of, op === 'not' ? BOOL : want, { hint: op !== 'not' });
  if (op !== 'not' && !(of.t.k === 'num' && (op === '~' ? of.t.int : of.t.signed)))
    throw oops(a, `${quote(op)} can't be used on ${quote(of.t)}.`, op === '~' ? 'Use an integer.' : 'Use a signed number.');
  return expr(a, 'un', of.t, { op, of });
}

function handle(c, a, want) {
  if (c.task) throw oops(a, '`try` and `else` cannot run inside `together`.', 'Handle the result in a separate function first.');
  const of = checkExpr(c, a.of, want, { failing: true, hint: true });
  const { k, err, ok } = of.t;
  if (a.k === 'Try') {
    if (!err) throw oops(a, 'This expression cannot fail.', 'Remove `try` here.');
    if (c.fn?.err !== err)
      throw oops(a, `This ${quote('try')} needs a function that can fail with ${quote(err)}.`, `Add ${quote('! ' + show(err))} to the function or use ${quote('else')}.`);
    return expr(a, 'try', ok, { of });
  }
  if (k !== 'opt' && k !== 'res')
    throw oops(a, `A value of type ${quote(of.t)} doesn't need ` + quote('else') + '.', 'Use `else` after an optional value or a failing call.');
  if (a.name && !err) throw oops(a, 'An empty optional has no error to name.', 'Remove the error name after `else`.');
  const t = ok ?? of.t.of;
  const b = fork(c);
  const error = a.name ? bind(b, a, a.name, err, 'own') : null;
  const last = a.body.at(-1);
  const tail = last?.k === 'Do';
  const body = c.p.block(b, tail ? a.body.slice(0, -1) : a.body);
  let value = null;
  if (tail) {
    const v = checkExpr(b, last.value, t, { exit: true });
    if (v.t === NEVER) body.push(c.p.discard(last, v));
    else value = v;
  }
  if (b.alive && !value && t !== UNIT)
    throw oops(a, `This ` + quote('else') + ` needs a value of type ${quote(t)}.`, 'End the block with a value, or leave it with `return`.');
  if (value && !plain(t)) {
    if (view(of) && !view(value) && value.e !== 'str')
      throw oops(last, 'This `else` mixes a view with a new owner.', 'Make a copy of the optional view with `.copy()` first.');
    if (!view(of)) own(b, last, value);
    if (view(value)) {
      const n = b.locks.length;
      hold(b, value);
      if (b.locks.slice(n).some(s => b.scope.includes(s.root)))
        throw oops(last, 'This view outlives its owner in the `else` block.', 'Return a copy from a separate function instead.');
    }
  }
  finish(b);
  join(c, [c, b]);
  return expr(a, 'else', t, { of, err: error, body, value });
}

function raw(c, a, want, options) {
  const t = want?.k === 'opt' ? want.of : want;
  switch (a.k) {
    case 'Int': case 'Float': case 'Byte': case 'Bool': return literal(a, t);
    case 'Unit': return expr(a, 'unit', UNIT);
    case 'None':
      if (want?.k !== 'opt') throw oops(a, '`none` needs an optional type.', `Write a type such as ${quote((want ? show(want) : 'Str') + '?')}.`);
      return expr(a, 'none', want);
    case 'Text': {
      if (a.parts.every(p => typeof p === 'string')) return literal(a);
      const n = c.locks.length;
      const parts = a.parts.map(p => {
        if (typeof p === 'string') return p;
        const x = checkExpr(c, p);
        if (!plain(x.t)) hold(c, x);
        return x;
      });
      c.locks.length = n;
      return expr(a, 'text', STR, { parts });
    }
    case 'Name':
      return c.vars.has(a.name) ? read(c, a, c.vars.get(a.name), options.replacing) : lookup(c, a, a.name, null, t);
    case 'TypeRef': return lookup(c, a, a.type.name, a.type.mod, t);
    case 'Dot':
      if (a.of.k === 'TypeRef' && item(c, a.of, a.of.type.mod, a.of.type.name)?.k !== 'Const')
        return call(c, { ...a, of: a, args: [] }, t, true);
      if (a.of.k === 'Name' && c.mod.uses.has(a.of.name) && !c.vars.has(a.of.name))
        return lookup(c, a, a.name, a.of.name, t);
      return field(c, a, checkExpr(c, a.of, null, { project: true }));
    case 'Variant': return call(c, { ...a, of: a, args: [] }, t);
    case 'Call': return call(c, a, t);
    case 'Take': return move(c, a, checkExpr(c, a.of));
    case 'Mut': throw oops(a, '`mut` only marks an argument that can change.', 'Remove `mut` outside a call.');
    case 'Slice': return slice(c, a);
    case 'Index': return index(c, a, options.inserting);
    case 'List': case 'MapLit': return collection(c, a, t);
    case 'Un': return unary(c, a, t);
    case 'Bin': return binary(c, a, t);
    case 'Try': case 'Else': return handle(c, a, want);
    case 'Lambda': return c.p.lambda(c, a, t);
    case 'IfVal': case 'Match': return c.p.choice(c, a, want);
    default: throw oops(a, 'This is not a value.', 'Use a variable, a literal or a call here.');
  }
}
