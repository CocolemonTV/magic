/*
 * Only owners enter storage. A move kills its whole local. At a join, a
 * local is usable only if live on every incoming path, and each loop edge
 * must restore the facts used at its head. Views never escape their owners:
 * their roots stay locked through later operands and overlapping paths
 * stay locked throughout each binding scope.
 * Exclusive iteration hides the original, and parallel calls share only
 * reads. Thus emit can drop each live owner once on every exit.
 */
import { parse } from './parse.js';
import { normalize } from 'node:path';
import { oops } from './errors.js';
import { STR, UNIT, plain } from './types.js';
import { spelling, distinct, builtTypes, quote, resolve, functionOf, errorType, instance, typeArgs, layout, checkMaps } from './check-types.js';
import { expr, bind, own, finish, constantView } from './check-flow.js';
import { checkExpr, coerce, hint } from './check-expr.js';
import { choice, block, discard } from './check-body.js';

// types.js interns for the life of the process. A later check may load
// different declarations from the same file.
let compilation = 0;

function validate(d) {
  const type = d.k === 'Struct' || d.k === 'Enum';
  spelling(d, d.name, type ? 'type' : d.k === 'Const' ? 'constant' : 'name');
  if (type && builtTypes.includes(d.name))
    throw oops(d, `${quote(d.name)} is a built-in type.`, 'Choose another name for this type.');
  if (d.generics) distinct(d, d.generics, 'type parameter');
  if (d.fields) distinct(d, d.fields, 'field');
  if (d.variants) {
    distinct(d, d.variants, 'variant');
    for (const v of d.variants) distinct(v.at, v.fields, 'field');
  }
  if (d.fns) {
    distinct(d, d.fns, 'method');
    for (const f of d.fns) {
      f.mod = d.mod;
      validate(f);
      distinct(f, [...d.generics, ...f.generics], 'type parameter');
    }
  }
  if (d.params) distinct(d, d.params.filter(p => p.name !== '_'), 'parameter');
}

function modules(p, file, load) {
  function visit(name, at) {
    const src = load(name, at?.file);
    if (!src) throw oops(at ?? { file, line: 1 }, `Can't find ${quote(name)}.`,
      at ? `Put ${quote(name + '.magic')} beside this file or in the standard library.` : 'Check the file name.');
    const fileId = normalize(src.file);
    if (p.modules.has(fileId)) return p.modules.get(fileId);
    const mod = { file: src.file, items: new Map(), uses: new Map(), tests: [], prefix: at ? name + '.' : '' };
    if (at && [...p.modules.values()].some(m => m.prefix === mod.prefix)) mod.prefix = src.file + '.';
    mod.id = '#' + p.idSpace + '.' + p.modules.size + '.';
    p.modules.set(fileId, mod);
    for (const d of parse(src.text, src.file).items) {
      if (d.k === 'Test') { mod.tests.push({ ...d, mod, params: [], generics: [] }); continue; }
      if (mod.items.has(d.name) || mod.uses.has(d.name))
        throw oops(d, `${quote(d.name)} is defined twice in this file.`, 'Choose a different name for one of them.');
      if (d.k === 'Use') {
        spelling(d, d.name, 'module');
        mod.uses.set(d.name, { at: d, used: false });
      } else {
        d.mod = mod;
        validate(d);
        mod.items.set(d.name, d);
      }
    }
    for (const [n, use] of mod.uses) use.mod = visit(n, use.at);
    return mod;
  }
  return visit(file);
}

function context(p, mod, sub = new Map()) {
  return { p, mod, sub, vars: new Map(), bindings: new Set(), scope: [], locks: [], gone: new Map(), alive: true };
}

function parameter(c, at, name, mode, t) {
  return bind(c, at, name, t, mode === 'take' ? 'own' : mode, mode !== 'read', 'parameter');
}

function external(c, d, f) {
  if (!plain(f.ret) || f.params.some(l => l.mode !== 'read' || !(plain(l.t) || l.t === STR)))
    throw oops(d, `The extern function ${quote(d.name)} can only use plain values and read Str arguments.`,
      'Use plain types for C results and remove any `mut` or `take`.');
  const old = c.p.core.externs.find(x => x.name === f.name);
  if (old && c.p.signature(old, d) !== c.p.signature(f, d))
    throw oops(d, `There are two signatures for the C function ${quote(d.name)}.`, 'Use the same signature everywhere.');
  if (!old) c.p.core.externs.push(f);
}

function signature(c, d, owner, args, at) {
  const p = c.p, suffix = typeArgs(args);
  const name = (owner ? owner.name + '.' : '') + d.name + typeArgs(args, true);
  const key = (owner?.key ?? '') + suffix;
  if (!d.instances) d.instances = new Map();
  if (d.instances.has(key)) return d.instances.get(key);
  if (name.length > 8192 || (c.depth ?? 0) >= 64)
    throw oops(at, `The generic function ${quote(d.name)} keeps making new types.`, 'Use the same type arguments in recursive calls.');
  const sub = new Map(p.info.get(owner)?.sub);
  args.forEach((t, i) => sub.set(d.generics[i], t));
  const env = context(p, d.mod, sub);
  const f = { id: ++p.id, name, params: [], ret: UNIT, err: null, body: [], file: d.file, line: d.line };
  d.instances.set(key, f);
  env.fn = f;
  if (d.self) f.params.push(parameter(env, d, 'self', d.self, owner));
  for (const x of d.params) f.params.push(parameter(env, x, x.name, x.mode, resolve(env, x.type)));
  try {
    f.ret = resolve(env, d.ret);
  } catch (e) {
    if (e.ours && args.length) throw oops(at, e.message, e.fix + ` Check ${name} on line ${d.line}.`);
    throw e;
  }
  if (d.err) f.err = errorType(d.err, resolve(env, d.err));
  if (d.k === 'Extern') external(c, d, f);
  else {
    if (owner && d.name === 'drop') env.dropping = f.params[0];
    if (args.length || p.info.get(owner)?.args.length) {
      env.firstUse = c.firstUse ?? at;
      env.use = `${name} was used at ${at.file}:${at.line}.`;
      if (env.firstUse !== at) env.use += ` The first use was at ${env.firstUse.file}:${env.firstUse.line}.`;
      env.depth = (c.depth ?? 0) + 1;
    }
    p.core.fns.push(f);
    p.jobs.push(() => body(env, d));
  }
  return f;
}

function body(c, d) {
  const f = c.fn;
  try {
    f.body = block(c, d.short ? [{ ...d.short, k: 'Return', value: d.short }] : d.body);
    if (c.alive && f.ret !== UNIT)
      throw oops(d, `${quote(d.name)} can end without returning ${quote(f.ret)}.`, 'Add a `return` on every path through the function.');
    finish(c);
  } catch (e) {
    if (e.ours && c.use) e.fix += ' ' + c.use;
    throw e;
  }
}

function lambda(c, a, t) {
  if (t?.k !== 'fn' || t.params.length !== a.params.length)
    throw oops(a, 'This function needs a matching function type.', 'Give it a `fn(...) -> ...` type with one entry per parameter.');
  const env = context(c.p, c.mod, c.sub);
  env.outer = c.vars;
  const f = { id: ++c.p.id, name: 'lambda', file: a.file, line: a.line, ret: t.ret, err: t.err,
    params: t.params.map((p, i) => parameter(env, a, a.params[i], p.mode, p.t)) };
  env.fn = f;
  env.depth = c.depth;
  body(env, { ...a, short: a.body });
  c.p.core.fns.push(f);
  return expr(a, 'fnref', t, { fn: f.id });
}

function methods(p, t, at) {
  const { d, sub } = p.info.get(t);
  const c = context(p, d.mod, sub);
  for (const m of d.fns) {
    if (m.name === 'drop' && t.k === 'enum')
      throw oops(m, 'An enum cannot have a drop method.', 'Wrap the enum in a struct and put `drop` there.');
    if (m.name === 'drop' && (m.self !== 'mut' || m.params.length || m.generics.length || m.err || resolve(c, m.ret) !== UNIT))
      throw oops(m, 'A drop method needs just a mutable receiver and no result.', 'Write `fn drop(mut self) { ... }`.');
    if (m.name === 'text' && (m.self !== 'read' || m.params.length || m.generics.length || m.err || resolve(c, m.ret) !== STR))
      throw oops(m, 'A text method needs to read the value and return Str.', 'Write `fn text(self) -> Str { ... }`.');
    if (m.generics.length) continue;
    const f = signature(c, m, t, [], at);
    if (m.name === 'drop' || m.name === 'text') t[m.name] = f.id;
  }
  d.fields?.forEach((field, i) => {
    if (field.value) p.jobs.push(() => p.initializer(t, i));
  });
}

function initializer(p, t, i) {
  const info = p.info.get(t), d = info.d, a = d.fields[i].value;
  info.defaults ??= new Map();
  if (info.defaults.has(i)) {
    const value = info.defaults.get(i);
    if (!value) throw oops(a, `The default for ${quote(d.fields[i].name)} needs itself.`, 'Use a default that can finish without making itself.');
    return value;
  }
  info.defaults.set(i, null);
  const c = context(p, d.mod, info.sub);
  const value = own(c, a, checkExpr(c, a, t.fields[i].t));
  info.defaults.set(i, value);
  return value;
}

function constantValue(x) {
  switch (x.e) {
    case 'unit': case 'int': case 'float': case 'bool': case 'str': case 'none': return true;
    case 'un': case 'some': return constantValue(x.of);
    case 'bin': case 'and': case 'or': return constantValue(x.l) && constantValue(x.r);
    case 'make': case 'variant': return x.fields.every(constantValue);
    case 'list': return x.items.every(constantValue);
    case 'maplit': return x.items.every(pair => pair.every(constantValue));
    // Reordering named fields introduces a temporary for each source field.
    case 'do': return x.body.at(-1)?.value?.e === 'make' &&
      x.body.slice(0, -1).every(s => s.k === 'let' && constantValue(s.value));
    default: return false;
  }
}

function constant(c, d, at) {
  if (d.busy) throw oops(at, `The constant ${quote(d.name)} needs itself.`, 'Break the cycle between these constants.');
  if (!d.checked) {
    d.busy = true;
    const env = context(c.p, d.mod);
    env.constant = true;
    const x = own(env, d.value, checkExpr(env, d.value, d.type ? resolve(env, d.type) : null));
    if (!constantValue(x))
      throw oops(d.value, `The constant ${quote(d.name)} needs a fixed value.`, 'Use literals, operators or other constants, without function calls.');
    d.checked = x;
    d.busy = false;
  }
  return c.constant ? d.checked : constantView({ ...d.checked });
}

export function check(entryFile, load, { test = false, seen = null } = {}) {
  const core = { types: [], fns: [], tests: [], main: null, externs: [], usesThreads: false };
  const p = { core, seen, idSpace: ++compilation, id: 0, depth: 0, modules: new Map(), types: new Map(), info: new Map(), locals: new Map(),
    maps: new Map(), levels: new Map(), jobs: [], pending: [], unused: [], expr: checkExpr, resolve, hint, coerce, constant, choice, block,
    discard, lambda, specialize: signature, methods: (t, at) => methods(p, t, at), initializer: (t, i) => initializer(p, t, i),
    signature: (f, at) => functionOf({ p }, f.params.map(l => ({ mode: l.mode === 'own' ? 'take' : l.mode, t: l.t })), f.ret, f.err, at) };
  const root = modules(p, entryFile, load);
  for (const mod of p.modules.values()) {
    const c = context(p, mod);
    for (const d of mod.items.values()) {
      if (d.name === 'main' && mod === root && d.k === 'Fn' && (d.params.length || d.generics.length))
        throw oops(d, '`main` cannot have parameters or type arguments.', 'Use `args()` to read command line arguments.');
      if (d.generics?.length) continue;
      if (d.k === 'Struct' || d.k === 'Enum') instance(c, d, [], d);
      else if (d.k === 'Const') p.jobs.push(() => constant(c, d, d));
      else {
        const f = signature(c, d, null, [], d);
        if (d.name === 'main' && mod === root && d.k === 'Fn') core.main = f.id;
      }
    }
    for (const d of mod.tests) {
      const f = signature(c, d, null, [], d);
      if (test && mod === root) core.tests.push({ name: d.name, fn: f.id });
    }
  }
  for (const job of p.jobs) job();
  core.types = layout(p);
  checkMaps(p);
  if (p.unused.length) throw p.unused[0];
  for (const m of p.modules.values()) for (const [name, use] of m.uses)
    if (!use.used) throw oops(use.at, `The module ${quote(name)} isn't used.`, 'Use one of its public items or remove this `use`.');
  return core;
}
