import { oops } from './errors.js';
import { INT, FLOAT, U8, BOOL, STR, UNIT, NEVER, plain } from './types.js';
import { expr, stmt, change, hold, own, local } from './check-flow.js';
import { quote, unknown, arity, mismatch, item, resolve, typeDecl, instance, numbers, builtTypes,
  canCopy, comparable, listOf, functionOf, optional, ioError, result } from './check-types.js';

const any = null;
const globals = {
  print: [UNIT, any], write: [UNIT, any], print_err: [UNIT, any], trap: [NEVER, STR],
  args: ['strings'], exit: [NEVER, INT], clock: [FLOAT], read_line: ['maybe'],
  read_all: [STR], read_file: [STR, STR], write_file: [UNIT, STR, STR],
  is_file: [BOOL, STR], list_folder: ['strings', STR], make_folder: [UNIT, STR], remove_file: [UNIT, STR],
  append_file: [UNIT, STR, STR], run: [INT, STR, 'strings'], env: ['maybe', STR],
};
const io = new Set(['read_file', 'write_file', 'list_folder', 'make_folder', 'remove_file', 'append_file', 'run']);
const maths = 'min max abs sqrt sin cos tan atan2 exp ln pow floor ceil round'.split(' ');
export const builtinNames = [...Object.keys(globals), ...maths];

const stringMethods = {
  len: [INT], is_empty: [BOOL], contains: [BOOL, STR], starts_with: [BOOL, STR], ends_with: [BOOL, STR],
  find: ['index', STR], trim: [STR], split: ['strings', STR], lines: ['strings'], upper: [STR],
  lower: [STR], repeat: [STR, INT], replace: [STR, STR, STR], to_int: ['index'], to_float: ['float'],
  push: [UNIT, STR], push_byte: [UNIT, U8], push_char: [UNIT, INT], clear: [UNIT], reserve: [UNIT, INT],
};
const listMethods = {
  len: [INT], is_empty: [BOOL], push: [UNIT, 'take'], pop: ['maybe'], insert: [UNIT, INT, 'take'],
  remove: ['element', INT], clear: [UNIT], reserve: [UNIT, INT], swap: [UNIT, INT, INT],
  reverse: [UNIT], sort: [UNIT], sort_by: [UNIT, 'compare'], contains: [BOOL, 'element'],
  find: ['index', 'element'], join: [STR, STR], first: ['maybe'], last: ['maybe'], get: ['maybe', INT],
};
const mapMethods = {
  len: [INT], is_empty: [BOOL], has: [BOOL, 'key'], get: ['maybe', 'key'], remove: ['maybe', 'key'],
  keys: ['keys'], values: ['values'], clear: [UNIT],
};
const changes = new Set('push push_byte push_char clear reserve pop insert remove swap reverse sort sort_by'.split(' '));
const views = new Set(['trim', 'first', 'last', 'get']);
const methods = { str: stringMethods, list: listMethods, map: mapMethods };
const pretty = { str: 'Str', list: 'List', map: 'Map' };

export function ordered(t) {
  return t.k === 'num' || t === STR || t === BOOL;
}

function positional(a) {
  for (const arg of a.args) if (arg.name)
    throw oops(arg.value, `This call doesn't have a field called ${quote(arg.name)}.`, 'Pass the arguments in order, without field names.');
}

function checkMode(at, mode) {
  if (mode === 'mut' && at.k !== 'Mut')
    throw oops(at, 'This argument needs `mut` because the function changes it.', 'Pass a mutable variable with `mut` before its name.');
  if (mode !== 'mut' && at.k === 'Mut')
    throw oops(at, 'This argument does not take `mut`.', 'Remove `mut` here.');
}

function argumentsFor(c, a, receiver, self, check) {
  const n = c.locks.length, group = {}, args = [];
  function add(at, mode, value) {
    if (mode === 'take') value = own(c, at, value);
    if (mode === 'mut') change(c, at, value, group);
    // Numbers and booleans have already been copied before the next argument runs.
    if (mode === 'mut' || (value.t.k !== 'num' && value.t !== BOOL))
      hold(c, value, mode, group, at);
    args.push({ mode, value });
  }
  if (receiver) add(a.of, self, receiver);
  for (const [i, arg] of a.args.entries()) {
    const at = arg.value;
    const { mode, value } = check(at, i, args);
    add(at, mode, value);
  }
  c.locks.length = n;
  return args;
}

function knownArgs(c, a, params, receiver, self) {
  return argumentsFor(c, a, receiver, self, (at, i) => {
    const { mode, t } = params[i];
    checkMode(at, mode);
    return { mode, value: c.p.expr(c, mode === 'mut' ? at.of : at, t) };
  });
}

function built(c, a, name, receiver = null) {
  positional(a);
  const t = receiver?.t, element = t?.of ?? t?.to ?? STR;
  const table = t ? methods[t.k] : globals;
  const spec = table[name];
  arity(a, name, spec.length - 1, a.args.length);
  function type(code) {
    switch (code) {
      case 'strings': return listOf(c, STR, a);
      case 'index': return optional(c, INT, a);
      case 'float': return optional(c, FLOAT, a);
      case 'maybe': return optional(c, element, a);
      case 'element': case 'take': return element;
      case 'compare': return functionOf(c, [0, 1].map(() => ({ mode: 'read', t: element })), BOOL, null, a);
      case 'key': return t.from;
      case 'keys': canCopy(a, t.from); return listOf(c, t.from, a);
      case 'values': canCopy(a, t.to); return listOf(c, t.to, a);
      default: return code;
    }
  }
  if (name === 'join' && element !== STR) mismatch(a, listOf(c, STR, a), t);
  if (name === 'sort' && !ordered(element))
    throw oops(a, `${quote(element)} has no built-in sort order.`, 'Use `sort_by` with a comparison function.');
  if (name === 'contains' || name === 'find') comparable(a, element);
  const params = spec.slice(1).map(code => ({ mode: code === 'take' ? 'take' : 'read', t: type(code) }));
  const args = knownArgs(c, a, params, receiver, changes.has(name) ? 'mut' : 'read');
  const ret = type(spec[0]), err = io.has(name) ? ioError(c) : null;
  const call = expr(a, 'built', result(c, { ret, err }, a), { name: t ? pretty[t.k] + '.' + name : name, args });
  return views.has(name) ? expr(a, 'view', call.t, { of: call }) : call;
}

function math(c, a, name, want) {
  positional(a);
  const floats = !['min', 'max', 'abs'].includes(name);
  arity(a, name, ['min', 'max', 'atan2', 'pow'].includes(name) ? 2 : 1, a.args.length);
  let t = want?.k === 'num' ? want : null;
  if (!t && a.args.length === 2 && a.args[0].value.k === 'Int') t = c.p.hint(c, a.args[1].value);
  if (floats && (!t || t.int) && a.args[0].value.k === 'Int') t = FLOAT;
  const args = argumentsFor(c, a, null, null, at => {
    const value = c.p.expr(c, at, t);
    t = value.t;
    if (t.k !== 'num' || (floats && t.int))
      throw oops(at, `${quote(name)} needs ${floats ? 'a floating-point number' : 'a number'}, but got ${quote(t)}.`,
        floats ? 'Use `Float(...)` to convert a number.' : 'Pass a number here.');
    return { mode: 'read', value };
  });
  return expr(a, 'built', t, { name, args });
}

function filled(c, a, type, want) {
  positional(a);
  arity(a, 'List.filled', 2, a.args.length);
  let t = type.args.length ? resolve(c, type).of : want?.k === 'list' ? want.of : null;
  const args = knownArgs(c, a, [{ mode: 'read', t: INT }, { mode: 'read', t }]);
  t = args[1].value.t;
  canCopy(a, t);
  return expr(a, 'built', listOf(c, t, a), { name: 'List.filled', args, T: [t] });
}

function convert(c, a, type, wrap) {
  positional(a);
  arity(a, type.name, 1, a.args.length);
  const t = resolve(c, type);
  const of = c.p.expr(c, a.args[0].value);
  if (t.k !== 'num' || of.t.k !== 'num' || (wrap && !(t.int && of.t.int)))
    throw oops(a, `Can't convert ${quote(of.t)} to ${quote(t)}${wrap ? ' with wrap' : ''}.`,
      wrap ? 'Use `wrap` only between integers.' : 'Use a number on both sides of a conversion.');
  return expr(a, 'conv', t, { of, wrap });
}

function generics(c, d, base, explicit, at) {
  const names = d.generics ?? [], sub = new Map(base);
  if (explicit.length) {
    arity(at, d.name, names.length, explicit.length, 'type argument');
    names.forEach((g, i) => sub.set(g, explicit[i]));
  }
  const context = { ...c, mod: d.mod, sub };
  function infer(a, t) {
    if (!a || !t) return;
    if (a.k === 'TOpt') return infer(a.of, t.k === 'opt' ? t.of : t);
    if (a.k === 'TFn' && t.k === 'fn') {
      a.params.forEach((p, i) => infer(p.type, t.params[i]?.t));
      infer(a.ret, t.ret);
      infer(a.err, t.err);
    }
    if (a.k !== 'TName' || a.mod && !a.args.length) return;
    if (!a.mod && names.includes(a.name) && !sub.has(a.name)) sub.set(a.name, t);
    const parts = t.k === 'list' ? [t.of] : t.k === 'map' ? [t.from, t.to] : c.p.info.get(t)?.args;
    if (parts) a.args.forEach((x, i) => infer(x, parts[i]));
  }
  function known(a) {
    if (!a || a.k === 'TUnit') return true;
    if (a.k === 'TOpt') return known(a.of);
    if (a.k === 'TFn') return a.params.every(p => known(p.type)) && known(a.ret) && known(a.err);
    return (a.mod || !names.includes(a.name) || sub.has(a.name)) && a.args.every(known);
  }
  function get() {
    return names.map(g => {
      if (!sub.has(g)) throw oops(at, `Can't work out ${quote(g)} for ${quote(d.name)}.`,
        `Write the type arguments after the name, as in ${quote(d.name + '[Int]')}.`);
      return sub.get(g);
    });
  }
  function value(a, node) {
    if (known(a)) return c.p.expr(c, node, resolve(context, a));
    const x = c.p.expr(c, node);
    infer(a, x.t);
    if (!known(a)) get();
    return c.p.coerce(c, node, x, resolve(context, a));
  }
  return { infer, get, value, context };
}

function invoke(c, a, d, explicit, owner = null, receiver = null, want = null) {
  if (d.name === 'drop' && owner)
    throw oops(a, '`drop` runs automatically and cannot be called directly.', 'Let the value go out of scope.');
  if (d.self && !receiver) throw oops(a, `${quote(d.name)} needs a value for ` + quote('self') + '.', 'Call it on a value of this type.');
  if (!d.self && receiver) throw oops(a, `${quote(d.name)} doesn't take a receiver.`, `Call it on ${quote(owner)} instead.`);
  positional(a);
  arity(a, d.name, d.params.length, a.args.length);
  if (d.k === 'Extern' && !c.wild)
    throw oops(a, `Calling the C function ${quote(d.name)} needs a wild block.`, 'Put this call inside `wild { ... }`.');
  const gen = generics(c, d, c.p.info.get(owner)?.sub, explicit, a);
  if (d.generics?.length) {
    // Gather type hints without running a later argument before an earlier one.
    d.params.forEach((p, i) => gen.infer(p.type, c.p.hint(c, a.args[i].value)));
    if (want) gen.infer(d.ret, want);
  }
  const args = argumentsFor(c, a, receiver, d.self, (at, i) => {
    const p = d.params[i];
    checkMode(at, p.mode);
    return { mode: p.mode, value: gen.value(p.type, p.mode === 'mut' ? at.of : at) };
  });
  const f = c.p.specialize(c, d, owner, gen.get(), a);
  if (d.k === 'Extern') return expr(a, 'extern', f.ret, { name: d.name, args });
  return expr(a, 'call', result(c, f, a), { fn: f.id, args });
}

export function reference(c, a, d, explicit = [], owner = null, want = null) {
  if (d.k === 'Extern' || d.self)
    throw oops(a, `The ${d.k === 'Extern' ? 'extern function' : 'method'} ${quote(d.name)} can't be used as a function value here.`, 'Wrap the call in a function without a receiver.');
  const gen = generics(c, d, c.p.info.get(owner)?.sub, explicit, a);
  if (want?.k === 'fn') {
    d.params.forEach((p, i) => gen.infer(p.type, want.params[i]?.t));
    gen.infer(d.ret, want.ret);
  }
  const f = c.p.specialize(c, d, owner, gen.get(), a);
  return expr(a, 'fnref', c.p.signature(f, a), { fn: f.id });
}

function pointer(c, a, of) {
  if (of.t.k !== 'fn')
    throw oops(a, `A value of type ${quote(of.t)} can't be called.`, 'Use a function name before the parentheses.');
  positional(a);
  arity(a, 'function', of.t.params.length, a.args.length);
  const n = c.locks.length;
  hold(c, of);
  const args = knownArgs(c, a, of.t.params);
  c.locks.length = n;
  return expr(a, 'callptr', result(c, of.t, a), { of, args });
}

function construct(c, a, type, variant, want) {
  let t, d;
  if (!type) {
    t = want?.k === 'opt' ? want.of : want;
    if (t?.k !== 'enum') throw oops(a, `The variant ${quote(variant)} needs an enum type.`, 'Write the enum name before the dot.');
  } else if (!type.mod && (builtTypes.includes(type.name) || c.sub.has(type.name))) {
    t = resolve(c, type);
  } else {
    d = typeDecl(c, type);
    if (type.args.length || !d.generics.length) t = resolve(c, type);
    else if (c.p.info.get(want)?.d === d) t = want;
  }
  const def = t ?? d;
  const isEnum = def.k === 'enum' || def.k === 'Enum';
  if (isEnum && !variant) throw oops(a, `${quote(def.name)} needs a variant.`, 'Name a variant after the enum and a dot.');
  if (!isEnum && (variant || !['struct', 'Struct'].includes(def.k)))
    throw oops(a, `${quote(t ?? d.name)} isn't ${variant ? 'an enum' : 'a struct'}.`, 'Check the type and constructor name.');
  const i = isEnum ? def.variants.findIndex(v => v.name === variant) : -1;
  if (isEnum && i === -1) unknown(a, 'variant', variant, def.variants.map(v => v.name));
  const fields = isEnum ? def.variants[i].fields : def.fields;
  const ast = d ?? c.p.info.get(t)?.d;
  const raw = isEnum ? ast?.variants[i]?.fields : ast?.fields;
  const gen = !t && generics(c, d, null, [], a);
  if (isEnum) arity(a, variant, fields.length, a.args.length, 'field');
  const values = new Map();
  for (const [j, arg] of a.args.entries()) {
    const { name, value } = arg;
    if (!isEnum && !name)
      throw oops(value, `${quote(def.name)} needs a name for each field.`, 'Write the field name, a colon and its value.');
    const k = name ? fields.findIndex(f => f.name === name) : j;
    if (k < 0) unknown(value, 'field', name, fields.map(f => f.name));
    if (isEnum && k !== j)
      throw oops(value, `The next field of ${quote(variant)} is ${quote(fields[j].name)}.`, 'Keep the fields in the order used by the enum.');
    if (values.has(k)) throw oops(value, `The field ${quote(name)} appears twice.`, 'Give it just one value.');
    const x = gen ? gen.value(raw[k].type, value) : c.p.expr(c, value, fields[k].t);
    values.set(k, own(c, value, x));
  }
  if (!t) t = instance(c, d, gen.get(), a);
  for (const [k, f] of fields.entries()) if (!values.has(k)) {
    if (!raw?.[k].value) throw oops(a, `The field ${quote(f.name)} is missing from ${quote(t)}.`, `Give ${quote(f.name)} a value here or a default in the struct.`);
    values.set(k, c.p.initializer(t, k));
  }
  const ordered = fields.map((_, k) => values.get(k));
  if (isEnum) return expr(a, 'variant', t, { i, fields: ordered });
  if ([...values.keys()].every((k, j) => j === k)) return expr(a, 'make', t, { fields: ordered });

  // Field order in memory need not be the order of side effects.
  const body = [], out = local(c, 'result', t);
  for (const [k, value] of values) {
    const l = local(c, fields[k].name, value.t);
    body.push(stmt(a, 'let', { local: l, value }));
    const x = expr(a, 'local', value.t, { local: l });
    ordered[k] = plain(value.t) ? x : expr(a, 'move', value.t, { of: x });
    l.taken = !plain(value.t);
  }
  body.push(stmt(a, 'set', { place: expr(a, 'local', t, { local: out }), value: expr(a, 'make', t, { fields: ordered }) }));
  return expr(a, 'do', t, { body, local: out });
}

export function field(c, a, of) {
  const t = of.t;
  const i = t.fields?.findIndex(f => f.name === a.name) ?? -1;
  if (i < 0) {
    if (Object.hasOwn(methods[t.k] ?? {}, a.name) || c.p.info.get(t)?.d.fns.some(f => f.name === a.name))
      throw oops(a, `${quote(a.name)} is a method.`, `Call it with ${quote('.' + a.name + '()')}.`);
    unknown(a, 'field', a.name, t.fields?.map(f => f.name) ?? []);
  }
  return expr(a, 'field', t.fields[i].t, { of, i });
}

function method(c, a, of, owner, receiver, types, want, ref) {
  const n = of.name;
  const table = methods[owner.k] ?? {};
  if (types.length && (n === 'copy' || Object.hasOwn(table, n)))
    arity(a, n, 0, types.length, 'type argument');
  if (receiver && n === 'copy') {
    arity(a, 'copy', 0, a.args.length);
    canCopy(a, owner);
    return expr(a, 'copy', owner, { of: receiver });
  }
  if (receiver && Object.hasOwn(table, n)) return built(c, a, n, receiver);
  const fns = c.p.info.get(owner)?.d.fns ?? [];
  const d = fns.find(f => f.name === n);
  if (!d) {
    if (receiver && owner.fields?.some(f => f.name === n)) return pointer(c, a, field(c, of, receiver));
    unknown(of, 'method', n, [...fns.map(f => f.name), ...Object.keys(table), 'copy']);
  }
  if (ref) return reference(c, of, d, types, owner, want);
  return invoke(c, a, d, types, owner, receiver, want);
}

export function explicitTypes(c, a) {
  return a.args.map(arg => {
    if (arg.k !== 'TypeRef') throw oops(arg, 'A type argument needs a type name.', 'Use a type such as `Int` inside the brackets.');
    return resolve(c, arg.type);
  });
}

export function call(c, a, want, ref = false) {
  let of = a.of, types = [];
  if (of.k === 'Index' && of.args.every(x => x.k === 'TypeRef') &&
      !(of.of.k === 'Name' && c.vars.has(of.of.name))) {
    types = explicitTypes(c, of);
    of = of.of;
  }
  if (of.k === 'Variant') return construct(c, a, null, of.name, want);
  if (of.k === 'TypeRef') {
    const t = of.type;
    if (types.length) arity(a, t.name, 0, types.length, 'type argument');
    if (!t.mod && (numbers.includes(t.name) || c.sub.get(t.name)?.k === 'num')) return convert(c, a, t, false);
    return construct(c, a, t, null, want);
  }
  if (of.k === 'Dot' && of.of.k === 'TypeRef') {
    const t = of.of.type;
    if (item(c, of.of, t.mod, t.name)?.k === 'Const') {
      const receiver = c.p.expr(c, of.of);
      return method(c, a, of, receiver.t, receiver, types, want, ref);
    }
    if (!t.mod && t.name === 'List' && of.name === 'filled') return filled(c, a, t, want);
    if (!t.mod && of.name === 'wrap') return convert(c, a, t, true);
    if (/^[A-Z]/.test(of.name)) return construct(c, a, t, of.name, want);
    return method(c, a, of, resolve(c, t), null, types, want, ref);
  }
  const mod = of.k === 'Dot' && of.of.k === 'Name' && !c.vars.has(of.of.name) && c.mod.uses.has(of.of.name) ? of.of.name : null;
  if (mod || (of.k === 'Name' && !c.vars.has(of.name))) {
    const d = item(c, of, mod, of.name);
    if (d?.k === 'Fn' || d?.k === 'Extern')
      return ref ? reference(c, of, d, types, null, want) : invoke(c, a, d, types, null, null, want);
    if (!d && !mod) {
      if (types.length) arity(a, of.name, 0, types.length, 'type argument');
      if (maths.includes(of.name)) return math(c, a, of.name, want);
      if (Object.hasOwn(globals, of.name)) return built(c, a, of.name);
      unknown(of, 'function', of.name, [...c.vars.keys(), ...c.mod.items.keys(), ...builtinNames]);
    }
  } else if (of.k === 'Dot') {
    const receiver = c.p.expr(c, of.of);
    return method(c, a, of, receiver.t, receiver, types, want, ref);
  }
  return pointer(c, a, c.p.expr(c, of));
}
