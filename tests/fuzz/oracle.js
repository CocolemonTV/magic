// A second opinion on what a program prints. It walks the tree from parse.js with the simplest possible idea of a value:
// everything is a deep copy, always. It knows nothing about check.js or emit.js. It covers what make.js writes and what people
// try on the website, and throws on anything else instead of guessing.
import { parse } from '../../boot/parse.js';
import { STR } from '../../boot/types.js';

let copied = 0;   // a loop that grows a list for ever would run out of memory long before it ran out of steps
const clone = v => v === null || typeof v !== 'object' ? v : ++copied > 2_000_000 || (copied += v.list?.length ?? 0) > 2_000_000 ? lost() : v.list ? { list: v.list.map(clone) } : v.map ? { map: new Map([...v.map].map(([k, [a, b]]) => [k, [clone(a), clone(b)]])) } : { ...v, f: v.f.map(([n, x]) => [n, clone(x)]) };
const lost = () => { throw new Error('the oracle got lost'); };
const text = (v, inside) => v === null ? 'none' : typeof v === 'string' ? v.length > 1_000_000 ? lost() : inside ? `"${v.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r')}"` : v : typeof v !== 'object' ? String(v) : v.list ? `[${v.list.map(x => text(x, true)).join(', ')}]`
  : v.map ? v.map.size ? `[${[...v.map.values()].map(([k, x]) => `${text(k, true)}: ${text(x, true)}`).join(', ')}]` : '[:]' : v.f.length ? `${v.name}(${v.f.map(([n, x]) => `${n}: ${text(x, true)}`).join(', ')})` : v.name;
const same = (a, b) => text(a, true) === text(b, true), trap = why => { throw { trap: why }; }, fit = n => n > 9223372036854775807n || n < -9223372036854775808n ? trap('overflow') : n;

const weigh = t => (copied += t.length >> 4) > 2_000_000 ? lost() : t;
const unknown = what => { throw new Error(`the oracle doesn't know ${what}`); };
const PLAIN = new Set(['Int', 'Bool', 'Str', 'List', 'Map']);
/** Throws on anything that would print something else than the real thing does. */
function known(n, mine) {
  if (Array.isArray(n)) { for (const x of n) known(x, mine); return; } if (!n || typeof n !== 'object') return;
  if (n.k === 'TName' && (n.mod || !PLAIN.has(n.name) && !mine.has(n.name)) || n.k === 'Wild' || n.k === 'Extern' || n.k === 'Byte' || n.k === 'Float' || n.k === 'Use') unknown(n.name ?? n.k);
  if (n.k === 'Text' && n.parts.some(p => typeof p === 'string' && /[^\x00-\x7f]/.test(p))) unknown('letters outside ASCII');
  if ((n.k === 'Struct' || n.k === 'Enum') && n.fns.some(f => f.name === 'drop' || f.name === 'text')) unknown('drop and text');
  for (const key in n) if (key !== 'at' && key !== 'doc') known(n[key], mine);
}
function sum(op, a, b) {
  const not0 = n => n === 0n ? trap('zero') : n;
  switch (op) { case '+': return typeof a === 'string' ? a + b : fit(a + b); case '-': return fit(a - b); case '*': return fit(a * b); case '/': return fit(a / not0(b)); case '%': return a % not0(b);
    case '==': return same(a, b); case '!=': return !same(a, b); case '<': return a < b; case '>': return a > b; case '<=': return a <= b; case '>=': return a >= b; } throw new Error(op);
}

/** A Str? shows in quotes, and only the checker knows which one is a Str?. Give this to check as `seen`, and the map to expected. */
export const note = quoted => (a, t) => { const k = key(a), is = t.k === 'opt' && t.of === STR; quoted.set(k, quoted.has(k) && quoted.get(k) !== is ? null : is); };
const key = n => `${n.line}:${n.col}:${n.k}`;
/** → { out: [lines], end: 'ok' | 'trap' | 'failed', why }. careful: for programs make.js didn't write. */
export function expected(src, careful = false, quoted = null) {
  const file = parse(src, 'x.magic'), fns = new Map(), types = new Map(), variants = new Map(), out = []; let steps = 0; copied = 0;
  for (const i of file.items) { if (i.k === 'Fn') fns.set(i.name, i); if (i.k === 'Struct') types.set(i.name, i); if (i.k === 'Enum') { types.set(i.name, i); for (const v of i.variants) variants.set(v.name, v); } }
  if (careful) known(file.items, new Set([...types.keys(), ...file.items.flatMap(i => [...i.generics ?? [], ...(i.fns ?? []).flatMap(f => f.generics ?? [])]).map(g => g.name ?? g)]));
  const consts = new Map(); for (const i of file.items) if (i.k === 'Const') consts.set(i.name, { get: () => value(i.value, []) });

  function call(f, args, self) {
    const env = [new Map()]; if (++steps > 200_000) throw new Error('the oracle got lost'); if (f.self) env[0].set('self', self); f.params.forEach((p, i) => env[0].set(p.name, args[i]));
    // An error on its way out of a function is `up`. It's only a `fail`, which else and _ can catch, once it has left.
    try { if (f.short) return value(f.short, env); block(f.body, env); } catch (e) { if ('ret' in e) return e.ret; if ('up' in e) throw { fail: e.up }; throw e; } return null;
  }
  const cell = v => ({ v, get() { if (this.gone) throw new Error('read something that was given away'); return this.v; }, set(x) { this.v = x; this.gone = false; } });
  const find = (name, env) => { for (let i = env.length; i--;) if (env[i].has(name)) return env[i].get(name); if (consts.has(name)) return consts.get(name); throw new Error(`no ${name}`); };
  /** Where something lives, or null when it's a new value. */
  function place(n, env) {
    if (n.k === 'Name' && !fns.has(n.name)) return find(n.name, env); if (n.k !== 'Dot' && n.k !== 'Index' || n.of.k === 'TypeRef') return null;
    const up = place(n.of, env) ?? cell(value(n.of, env));
    if (n.k === 'Dot') { const slot = up.get().f?.find(f => f[0] === n.name); return slot && { get: () => up.get().f.find(f => f[0] === n.name)[1], set: v => { up.get().f.find(f => f[0] === n.name)[1] = v; } }; }
    const at = value(n.args[0], env), on = up.get(); if (typeof on === 'string') unknown('bytes of a text');
    if (on.map) { const k = text(at, true); return { get: () => (up.get().map.get(k) ?? trap('missing key'))[1], set: v => { const m = up.get().map; m.set(k, [m.get(k)?.[0] ?? at, v]); } }; }
    const i = Number(at); const ok = () => { const l = up.get().list; if (i < 0 || i >= l.length) trap('index'); return l; }; return { get: () => ok()[i], set: v => { ok()[i] = v; } };
  }
  const say = (n, env) => { const q = quoted?.get(key(n)); return q === null ? lost() : text(value(n, env), q); };   // null: a Str? in one use of a generic function and not in another
  const value = (n, env) => clone(raw(n, env)), fails = n => n.k === 'Call' && !!fns.get(n.of.k === 'Index' ? n.of.of.name : n.of.name)?.err;
  function raw(n, env) {
    switch (n.k) {
      case 'Int': return n.value; case 'Bool': return n.value; case 'None': return null; case 'Unit': return null;
      case 'Text': { const t = n.parts.map(p => typeof p === 'string' ? p : say(p, env)).join(''); return weigh(t); }
      case 'Slice': { const v = raw(n.of, env), all = v.list ?? v, from = n.from ? Number(value(n.from, env)) : 0, to = n.to ? Number(value(n.to, env)) + (n.closed ? 1 : 0) : all.length; if (from < 0 || to < from || to > all.length) trap('slice'); return v.list ? { list: all.slice(from, to) } : v.slice(from, to); }
      case 'Take': { const r = place(n.of, env), v = r.get(); let root = n.of; while (root.k === 'Dot') root = root.of; find(root.name, env).gone = true; return v; }
      case 'Try': try { return raw(n.of, env); } catch (e) { if ('fail' in e) throw { up: e.fail }; throw e; } case 'List': return { list: n.items.map(x => value(x, env)) };
      case 'MapLit': { const m = new Map(); for (const { key, value: v } of n.items) { const k = value(key, env); m.set(text(k, true), [k, value(v, env)]); } return { map: m }; }
      case 'Un': return n.op === 'not' ? !value(n.of, env) : fit(-value(n.of, env));
      case 'Bin': return bin(n, env); case 'Call': return invoke(n, env); case 'Variant': return { name: n.name, f: [] };
      case 'Else': { let v; try { v = raw(n.of, env); } catch (e) { if (!('fail' in e)) throw e; return blockValue(n.body, env, n.name && [n.name, cell(e.fail)]); } return v === null && !fails(n.of) ? blockValue(n.body, env) : v; }
      case 'IfVal': return branch(n, env, true); case 'Match': return match(n, env, true);
    }
    if (n.k === 'Dot' && n.of.k === 'TypeRef') return { name: n.name, f: [] }; const p = place(n, env); if (p) return p.get(); throw new Error(`the oracle doesn't know ${n.k}`);
  }
  function bin(n, env) {
    const a = value(n.l, env); if (n.op === 'and') return a && value(n.r, env); if (n.op === 'or') return a || value(n.r, env); const b = value(n.r, env);
    return sum(n.op, a, b);
  }
  function invoke(n, env) {
    const f = n.of, arg = i => value(n.args[i].value, env);
    const here = p => { p.get(); return p; };   // a bad index stops the program before the call, not in it
    const pass = ps => n.args.map((a, i) => ps[i].mode === 'mut' ? here(place(a.value.of, env)) : cell(value(a.value, env)));
    if (f.k === 'Name') {
      if (f.name === 'print') { out.push(weigh(say(n.args[0].value, env))); return null; } if (f.name === 'trap') trap(arg(0));
      if (!fns.has(f.name)) { if (f.name === 'min' || f.name === 'max') { const [a, b] = [arg(0), arg(1)]; return (f.name === 'min' ? b < a : b > a) ? b : a; } if (f.name === 'abs') { const v = arg(0); return v < 0 ? fit(-v) : v; } unknown(f.name); } const fn = fns.get(f.name); return call(fn, pass(fn.params));
    }
    if (f.k === 'Index') { const fn = fns.get(f.of.name); return call(fn, pass(fn.params)); }
    if (f.k === 'TypeRef') { const t = types.get(f.type.name); return { name: f.type.name, f: t.fields.map(({ name }) => [name, value(n.args.find(a => a.name === name)?.value ?? t.fields.find(f => f.name === name).value, env)]) }; }
    if (f.k === 'Variant' || f.of.k === 'TypeRef') return { name: f.name, f: variants.get(f.name).fields.map(({ name }, i) => [name, arg(i)]) };
    const on = place(f.of, env) ?? cell(value(f.of, env));
    const o = on.get(), own = types.get(o?.name)?.fns?.find(m => m.name === f.name) ?? [...types.values()].find(t => t.variants?.some(v => v.name === o?.name))?.fns.find(m => m.name === f.name); if (own) return call(own, pass(own.params), on);
    return method(f.name, on, n.args.map(a => value(a.value, env)));
  }
  function method(name, on, a) {
    const o = on.get(), l = o?.list, m = o?.map, i = Number(a[0]), key = () => text(a[0], true);
    if (typeof o === 'string') switch (name) { case 'len': return BigInt(o.length); case 'is_empty': return !o; case 'copy': return o; case 'trim': return o.trim(); case 'upper': return o.toUpperCase(); case 'repeat': return o.repeat(i); case 'push': on.set(o + a[0]); return null;
      case 'clear': on.set(''); return null; case 'contains': return o.includes(a[0]); case 'starts_with': return o.startsWith(a[0]); case 'ends_with': return o.endsWith(a[0]); case 'lower': return o.toLowerCase(); case 'reserve': return null; case 'find': return o.indexOf(a[0]) < 0 ? null : BigInt(o.indexOf(a[0]));
      case 'push': on.set(o + a[0]); return null; case 'to_int': { const n = o.replace(/^\+(?=\d)/, ''); return /^-?\d+$/.test(n) && BigInt.asIntN(64, BigInt(n)) === BigInt(n) ? BigInt(n) : null; } case 'split': return { list: o.split(a[0]) }; }
    if (name === 'copy') return o;
    if (l) switch (name) { case 'len': return BigInt(l.length); case 'is_empty': return !l.length; case 'push': l.push(a[0]); return null; case 'pop': return l.pop() ?? null; case 'clear': l.length = 0; return null; case 'reverse': l.reverse(); return null;
      case 'first': return l[0] ?? null; case 'last': return l.at(-1) ?? null; case 'get': return i < 0 ? null : l[i] ?? null; case 'contains': return l.some(x => same(x, a[0])); case 'join': return l.join(a[0]); case 'sort': l.sort((x, y) => x < y ? -1 : x > y ? 1 : 0); return null;
      case 'insert': if (i < 0 || i > l.length) trap('index'); l.splice(i, 0, a[1]); return null; case 'remove': if (i < 0 || i >= l.length) trap('index'); return l.splice(i, 1)[0]; case 'swap': { const j = Number(a[1]); if (Math.min(i, j) < 0 || Math.max(i, j) >= l.length) trap('index'); [l[i], l[j]] = [l[j], l[i]]; return null; } }
    if (m) switch (name) { case 'len': return BigInt(m.size); case 'is_empty': return !m.size; case 'has': return m.has(key()); case 'get': return m.get(key())?.[1] ?? null; case 'clear': m.clear(); return null; case 'remove': { const v = m.get(key())?.[1] ?? null; m.delete(key()); return v; }
      case 'keys': return { list: [...m.values()].map(e => e[0]) }; case 'values': return { list: [...m.values()].map(e => e[1]) }; }
    throw new Error(`the oracle doesn't know ${name}`);
  }
  function branch(n, env, want) {
    const go = (b, extra) => want ? blockValue(b, env, extra) : block(b, env, extra), v = value(n.cond, env);
    if (n.let ? v !== null : v) return go(n.then, n.let && [n.let, cell(v)]); return n.else ? go(n.else) : null;
  }
  function match(n, env, want) {
    const v = value(n.on, env);
    for (const arm of n.arms) for (const p of arm.pats) {
      const hit = p.k === 'PAny' || p.k === 'PNone' && v === null || p.k === 'PName' && true || p.k === 'PVariant' && v?.name === p.name || p.k === 'PLit' && same(v, value(p.value, env)) || p.k === 'PRange' && v >= value(p.from, env) && (p.closed ? v <= value(p.to, env) : v < value(p.to, env)); if (!hit) continue;
      const binds = p.k === 'PName' ? [[p.name, cell(v)]] : (p.binds ?? []).flatMap((b, i) => b ? [[b, cell(v.f[i][1])]] : []); return want ? blockValue(arm.body, env, ...binds) : block(arm.body, env, ...binds);
    } throw new Error('nothing matched');
  }
  function blockValue(body, env, ...extra) {
    const inner = [...env, new Map(extra.filter(Boolean))]; body.slice(0, -1).forEach(s => step(s, inner)); const last = body.at(-1); if (last.k === 'Do') return value(last.value, inner); if (last.k === 'If') return branch({ ...last }, inner, true); return step(last, inner);
  }
  const block = (body, env, ...extra) => { const inner = [...env, new Map(extra.filter(Boolean))]; for (const s of body) step(s, inner); return null; };
  function loop(turns, body, env) { for (const binds of turns) { if (++steps > 200_000) throw new Error('the oracle got lost'); try { block(body, env, ...binds); } catch (e) { if (e.brk) break; if (!e.cont) throw e; } } }
  function step(s, env) {
    const top = env.at(-1);
    switch (s.k) {
      case 'Let': top.set(s.name, cell(value(s.value, env))); return; case 'Drop': try { value(s.value, env); } catch (e) { if (!('fail' in e)) throw e; } return;
      case 'Assert': if (!value(s.cond, env)) trap(`assertion failed: ${s.text}`); return; case 'If': branch(s, env); return;
      case 'Do': if (s.value.k === 'Match') match(s.value, env); else if (s.value.k === 'IfVal') branch(s.value, env); else value(s.value, env); return;
      case 'Set': { const v = value(s.value, env), p = place(s.place, env); p.set(s.op === '=' ? v : sum(s.op[0], p.get(), v)); return; }
      case 'Return': throw { ret: s.value ? value(s.value, env) : null }; case 'Fail': throw { up: value(s.value, env) }; case 'Break': throw { brk: true }; case 'Continue': throw { cont: true };
      case 'While': loop((function* () { for (;;) { const v = value(s.cond, env); if (s.let ? v === null : !v) return; yield s.let ? [[s.let, cell(v)]] : []; } })(), s.body, env); return;
      case 'For': loop(turns(s, env), s.body, env); return; case 'Together': for (const p of s.parts) { const v = value(p.call, env); if (p.name) top.set(p.name, cell(v)); } return;
    } throw new Error(`the oracle doesn't know ${s.k}`);
  }
  function* turns(s, env) {
    const [a, b] = s.names; if (s.over.k === 'Range') { const to = value(s.over.to, env); for (let i = value(s.over.from, env); s.over.closed ? i <= to : i < to; i++) yield [[a.name, cell(i)]]; return; }
    const at = s.names.at(-1).mut ? place(s.over, env) : null, on = at ? at.get() : value(s.over, env);
    if (on.map) { for (const e of on.map.values()) yield [[a.name, cell(e[0])], ...b ? [[b.name, at ? { get: () => e[1], set: v => { e[1] = v; } } : cell(e[1])]] : []]; return; }
    for (let i = 0; i < on.list.length; i++) { const x = at ? { get: () => on.list[i], set: v => { on.list[i] = v; } } : cell(on.list[i]); yield b ? [[a.name, cell(BigInt(i))], [b.name, x]] : [[a.name, x]]; }
  }
  try { call(fns.get('main'), []); return { out, end: 'ok' }; } catch (e) { if (e.trap) return { out, end: 'trap', why: e.trap }; if ('fail' in e) return { out, end: 'failed', why: text(e.fail) }; throw e; }
}
