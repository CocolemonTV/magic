import { oops } from './errors.js';
import { INTS, num, STR, BOOL, UNIT, list, map, opt, fn, res, struct, enumeration, show } from './types.js';

export const quote = s => '`' + (s?.k ? show(s) : s) + '`';
export const numbers = [...Object.keys(INTS), 'Float', 'F32'];
export const builtTypes = [...numbers, 'Bool', 'Str', 'List', 'Map', 'IoError'];

function distance(a, b) {
  if (Math.abs(a.length - b.length) > 3 || a.length > 128) return Infinity;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const prev = row;
    row = [i + 1];
    for (let j = 0; j < b.length; j++)
      row.push(Math.min(row[j] + 1, prev[j + 1] + 1, prev[j] + (a[i] === b[j] ? 0 : 1)));
  }
  return row[b.length];
}

export function unknown(at, kind, name, choices) {
  let best, limit = Math.min(3, Math.ceil(name.length / 3));
  for (const other of choices) {
    const d = distance(name.toLowerCase(), other.toLowerCase());
    if (d <= limit) { limit = d - 1; best = other; }
  }
  throw oops(at, `There's no ${kind} called ${quote(name)} here.`,
    best ? `Did you mean ${quote(best)}?` : `Check the spelling or add the missing ${kind}.`);
}

export function spelling(at, name, kind = 'name') {
  if (kind === 'constant' && /^[A-Z][A-Z_0-9]*$/.test(name)) return;
  const cap = ['type', 'variant', 'type parameter'].includes(kind);
  if (!(cap ? /^[A-Z]/ : /^[a-z]/).test(name))
    throw oops(at, `${quote(name)} doesn't start with a ${cap ? 'capital' : 'small'} letter.`,
      `Start this ${kind} with a ${cap ? 'capital' : 'small'} letter.`);
}

export function distinct(at, names, kind) {
  const seen = new Set();
  for (const item of names) {
    const name = item.name ?? item;
    const pos = typeof item === 'string' ? at : item.at ?? (item.file ? item : at);
    spelling(pos, name, kind);
    if (seen.has(name)) throw oops(pos, `The ${kind} ${quote(name)} appears twice.`, 'Give each one a different name.');
    seen.add(name);
  }
}

export function item(c, at, mod, name) {
  if (!mod) return c.mod.items.get(name);
  const use = c.mod.uses.get(mod);
  if (!use) unknown(at, 'module', mod, c.mod.uses.keys());
  use.used = true;
  const d = use.mod.items.get(name);
  if (!d) unknown(at, 'item', name, use.mod.items.keys());
  if (!d.pub) throw oops(at, `${quote(mod + '.' + name)} is private.`, `Put ` + quote('pub') + ` before its definition in ${mod}.`);
  return d;
}

export function mismatch(at, want, got) {
  throw oops(at, `This needs ${quote(want)}, but it has ${quote(got)}.`,
    want.k === 'num' && got.k === 'num' ? `Convert the number with ${quote(want.key + '(...)')}.` : `Use a value of type ${quote(want)} here.`);
}

function remember(c, at, t, children) {
  const levels = c.p.levels;
  if (levels.has(t)) return t;
  let depth = 1;
  for (const child of children) depth = Math.max(depth, 1 + (levels.get(child) ?? 0));
  if (depth > 64 || t.key.length > 8192)
    throw oops(at, 'This type keeps growing past the limit for nested types.', 'Use fewer than 65 levels and keep recursive type arguments the same.');
  levels.set(t, depth);
  c.p.types.set(t.key, t);
  return t;
}

// Reject ambiguous signatures rather than treating distinct types as one.
function intern(c, base, kind, parts, at) {
  const same = t => Object.keys(parts).every(k => k === 'params'
    ? t.params.length === parts.params.length && t.params.every((p, i) => p.mode === parts.params[i].mode && p.t === parts.params[i].t)
    : t[k] === parts[k]);
  if (base.k !== kind || !same(base))
    throw oops(at, `Two different types are written as ${quote(base)}.`, 'Wrap one of them in a named struct.');
  return remember(c, at, base, kind === 'fn' ? [...parts.params.map(p => p.t), parts.ret, parts.err] : Object.values(parts));
}

export const listOf = (c, of, at) => intern(c, list(of), 'list', { of }, at);
export const functionOf = (c, params, ret, err, at) => intern(c, fn(params, ret, err), 'fn', { params, ret, err }, at);
export const result = (c, f, at) => f.err ? intern(c, res(f.ret, f.err), 'res', { ok: f.ret, err: f.err }, at) : f.ret;

export function optional(c, of, at) {
  if (of.k === 'opt') throw oops(at, `${quote(of)} is already optional.`, 'Use just one question mark, or wrap the value in a struct.');
  return intern(c, opt(of), 'opt', { of }, at);
}

export function mapOf(c, from, to, at) {
  const t = intern(c, map(from, to), 'map', { from, to }, at);
  if (!c.p.maps.has(t)) c.p.maps.set(t, at);
  return t;
}

export function fields(t) {
  return t.k === 'struct' ? t.fields : t.variants.flatMap(v => v.fields);
}

function children(t) {
  if (t.k === 'list' || t.k === 'opt') return [t.of];
  if (t.k === 'map') return [t.from, t.to];
  if (t.k === 'struct' || t.k === 'enum') return fields(t).map(f => f.t);
  return [];
}

export function contains(t, bad, seen = new Set()) {
  if (seen.has(t)) return false;
  seen.add(t);
  return bad(t) || children(t).some(child => contains(child, bad, seen));
}

export function canCopy(at, t) {
  if (contains(t, a => a.drop))
    throw oops(at, `${quote(t)} has a drop method or contains a value with one.`, 'Move the whole value with `take` instead of making a copy.');
}

export function comparable(at, t) {
  if (contains(t, a => a.k === 'fn')) throw oops(at, `${quote(t)} contains a function, so it can't be compared.`, 'Compare the data fields instead.');
}

export function errorType(at, t) {
  if (t && !['struct', 'enum'].includes(t.k))
    throw oops(at, `${quote(t)} can't be an error type.`, 'Use a struct or enum after `!`.');
  return t;
}

export function resolve(c, a) {
  if (!a || a.k === 'TUnit') return UNIT;
  if (a.k === 'TOpt') return optional(c, resolve(c, a.of), a);
  if (a.k === 'TFn') return functionOf(c, a.params.map(p => ({ mode: p.mode, t: resolve(c, p.type) })),
    resolve(c, a.ret), a.err ? errorType(a, resolve(c, a.err)) : null, a);
  return named(c, a, a.args.map(t => resolve(c, t)));
}

export function typeDecl(c, a) {
  const d = item(c, a, a.mod, a.name);
  if (!d || !['Struct', 'Enum'].includes(d.k))
    unknown(a, 'type', a.name, [...builtTypes, ...c.sub.keys(), ...c.mod.items.keys()]);
  return d;
}

export function arity(at, name, n, got, kind = 'argument') {
  if (n !== got) throw oops(at, `${quote(name)} needs ${n} ${kind}${n === 1 ? '' : 's'}, but has ${got}.`,
    `Give it ${n} ${kind}${n === 1 ? '' : 's'}.`);
}

export function named(c, a, args) {
  const n = a.name;
  if (!a.mod && (builtTypes.includes(n) || c.sub.has(n))) {
    arity(a, n, n === 'Map' ? 2 : n === 'List' ? 1 : 0, args.length, 'type argument');
    if (c.sub.has(n)) return c.sub.get(n);
    if (n === 'List') return listOf(c, args[0], a);
    if (n === 'Map') return mapOf(c, args[0], args[1], a);
    if (n === 'IoError') return ioError(c);
    return n === 'Str' ? STR : n === 'Bool' ? BOOL : num(n);
  }
  return instance(c, typeDecl(c, a), args, a);
}

export function ioError(c) {
  if (!c.p.io) {
    const field = name => ({ name, t: STR, boxed: false });
    const variants = ['NotFound', 'Denied', 'Other'].map(name =>
      ({ name, fields: name === 'Other' ? [field('path'), field('why')] : [field('path')] }));
    c.p.io = enumeration('IoError', 'IoError');
    if (!c.p.io.variants.length) c.p.io.variants = variants;
    c.p.types.set('IoError', c.p.io);
  }
  return c.p.io;
}

export function typeArgs(args, display = false) {
  return args.length ? '[' + args.map(t => display ? show(t) : t.key).join(', ') + ']' : '';
}

export function instance(c, d, args, at) {
  arity(at, d.name, d.generics.length, args.length, 'type argument');
  const id = d.mod.id + d.name + typeArgs(args);
  if (c.p.types.has(id)) return c.p.types.get(id);
  if (!c.p.depth) c.p.typeSite = at;
  if (c.p.depth >= 64 || id.length > 8192)
    throw oops(c.p.typeSite, `The definition of ${quote(d.name)} keeps growing.`, 'Use the same type arguments in recursive fields.');
  const name = d.mod.prefix + d.name + typeArgs(args, true);
  const t = d.k === 'Struct' ? struct(name, id) : enumeration(name, id);
  const tc = { ...c, mod: d.mod, sub: new Map(d.generics.map((g, i) => [g, args[i]])) };
  c.p.info.set(t, { d, args, sub: tc.sub });
  remember(c, at, t, args);
  c.p.depth++;
  const field = f => ({ name: f.name, t: resolve(tc, f.type), boxed: false });
  if (d.k === 'Struct') t.fields = d.fields.map(field);
  else t.variants = d.variants.map(v => ({ name: v.name, fields: v.fields.map(field) }));
  c.p.pending.push({ t, at });
  if (!--c.p.depth) {
    layout(c.p);
    while (c.p.pending.length) {
      const next = c.p.pending.shift();
      c.p.methods(next.t, next.at);
    }
  }
  return t;
}

// Cut only cycles at optional fields or enum payloads. Direct struct cycles
// have no finite layout. A list or map already stores its contents elsewhere.
export function layout(p) {
  const done = new Set(), stack = new Map(), path = [], order = [];
  let changed;
  function visit(t) {
    if (done.has(t) || !['list', 'map', 'opt', 'enum', 'struct'].includes(t.k)) return;
    if (stack.has(t)) {
      const cut = path.slice(stack.get(t)).findLast(e => e.box);
      if (!cut) {
        const d = p.info.get(t).d;
        throw oops(d, `${quote(t)} directly contains itself.`, 'Put a recursive field inside an optional, a List or a Map.');
      }
      cut.f.boxed = true;
      changed = true;
      return;
    }
    stack.set(t, path.length);
    if (t.k === 'opt') visit(t.of);
    if (t.k === 'struct' || t.k === 'enum') {
      for (const f of fields(t)) if (!f.boxed) {
        path.push({ f, box: t.k === 'enum' || f.t.k === 'opt' });
        visit(f.t);
        path.pop();
      }
    }
    stack.delete(t);
    done.add(t);
    order.push(t);
  }
  // Cutting an earlier edge can hide another cycle through a node already
  // visited. Each new pass removes at least one by-value edge or finishes.
  do {
    changed = false;
    order.length = 0;
    done.clear();
    for (const t of p.types.values()) visit(t);
  } while (changed);
  return order;
}

export function checkMaps(p) {
  for (const [t, at] of p.maps) {
    if (contains(t.from, a => !(['struct', 'enum', 'str', 'bool'].includes(a.k) || a.int)))
      throw oops(at, `${quote(t.from)} can't be a map key.`, 'Use integers, Bool, Str, or a struct or enum made of those.');
  }
}
