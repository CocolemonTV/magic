// Writes random Magic programs that follow the rules of SPEC.md, so check.js must accept them and the oracle can say what they print.
// With `naughty` it breaks a rule or two somewhere: check.js has to refuse those, or the rule wasn't needed there.
// The same seed always writes the same program. Types are plain strings: 'Int', 'Str', 'List[Pair]', 'Map[Str, Int]', 'Pair?'.

const HEAD = `enum Oops {
    Bad(why: Str)
    Worse(n: Int)
}

struct Pair {
    name: Str
    count: Int
    tags: List[Str]

    fn label(self) -> Str = "{self.name}/{self.count}"
    fn add(mut self, take tag: Str) {
        self.tags.push(take tag)
        self.count = (self.count + 1) % 1000
    }
    fn into_name(take self) -> Str {
        return take self.name
    }
}

struct Two[A, B] {
    a: A
    b: B
}

enum Tree {
    Leaf(n: Int)
    Word(s: Str)
    Node(left: Tree, right: Tree)
    Many(items: List[Tree])
    Nothing
}

struct Guard {
    id: Int
    name: Str

    fn drop(mut self) {
        print("~{self.id}")
    }
}

fn guard(id: Int) -> Guard {
    print("+{id}")
    return Guard(id: id, name: "g{id}")
}

fn size(t: Tree) -> Int {
    return match t {
        .Leaf(n) => n % 10
        .Word(s) => s.len()
        .Node(l, r) => 1 + size(l) + size(r)
        .Many(items) => {
            var n = 1
            for i in items { n += size(i) }
            n
        }
        .Nothing => 0
    }
}

fn mirror(take t: Tree) -> Tree {
    return match take t {
        .Node(l, r) => Tree.Node(mirror(take r), mirror(take l))
        .Many(items) => {
            var all = take items
            all.reverse()
            Tree.Many(take all)
        }
        x => take x
    }
}

fn both[T](x: T) -> List[T] {
    return [x.copy(), x.copy()]
}

fn pick[T](take a: T, take b: T, first: Bool) -> T {
    if first { return a }
    return b
}

fn keep[T](mut xs: List[T], take x: T) -> Int {
    xs.push(take x)
    return xs.len()
}

fn glue(xs: List[Str]) -> Str {
    var s = ""
    for x in xs { s += x }
    return s
}
`;

const HELPERS = [
  { name: 'size', params: [['look', 'Tree']], ret: 'Int' }, { name: 'mirror', params: [['take', 'Tree']], ret: 'Tree' }, { name: 'glue', params: [['look', 'List[Str]']], ret: 'Str' },
  ...['Str', 'Pair', 'Tree', 'List[Str]'].flatMap(t => [{ name: 'both', params: [['look', t]], ret: `List[${t}]` }, { name: 'pick', params: [['take', t], ['take', t], ['look', 'Bool']], ret: t }, { name: 'keep', params: [['mut', `List[${t}]`], ['take', t]], ret: 'Int' }]),
  { name: 'pick', params: [['take', 'Guard'], ['take', 'Guard'], ['look', 'Bool']], ret: 'Guard' }, { name: 'keep', params: [['mut', 'List[Guard]'], ['take', 'Guard']], ret: 'Int' },
];
const FIELDS = { Pair: { name: 'Str', count: 'Int', tags: 'List[Str]' }, 'Two[Str, Int]': { a: 'Str', b: 'Int' }, 'Two[Pair, Str]': { a: 'Pair', b: 'Str' }, 'Two[Tree, Pair]': { a: 'Tree', b: 'Pair' }, Guard: { id: 'Int', name: 'Str' } };
const TYPES = ['Int', 'Str', 'Str', 'Pair', 'Pair', 'Tree', 'Tree', 'Guard', 'List[Str]', 'List[Str]', 'List[Int]', 'List[Pair]', 'List[Tree]', 'List[Guard]', 'List[List[Str]]', 'Map[Str, Int]', 'Map[Str, Str]', 'Map[Str, List[Str]]', 'Map[Str, Pair]', 'Str?', 'Pair?', 'Tree?', 'Two[Str, Int]', 'Two[Pair, Str]', 'Two[Tree, Pair]'];
const list = t => t.startsWith('List['), map = t => t.startsWith('Map['), opt = t => t.endsWith('?');
const inner = t => opt(t) ? t.slice(0, -1) : list(t) ? t.slice(5, -1) : t.slice(9, -1);
const copies = t => !t.includes('Guard'), plain = t => t === 'Int' || t === 'Bool';

export function make(seed, naughty = 0) {
  let s = Math.imul(seed + 1 + naughty * 7919, 0x9e3779b1) >>> 0;
  const rnd = () => { s = s + 0x6d2b79f5 >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const r = n => Math.floor(rnd() * n), one = a => a[r(a.length)], chance = p => rnd() < p;
  const fns = [...HELPERS]; let slips = naughty ? 1 + r(2) : 0, aim = null, out = [], vars, used, loop, lost, budget, serial = 0, ids = 0, now, quiet = false, tab;
  const name = p => p + ++serial, line = x => out.push('    '.repeat(tab) + x);

  // ---- places: names for something that already lives somewhere
  function places(t, want, wrong) {
    const found = [];
    for (const v of vars) {
      const ok = !(v.gone || used.get(v.name) === 'mut' || want === 'mut' && (v.kind !== 'var' || v.frozen || used.has(v.name)) || want === 'take' && (v.kind === 'look' || v.param || v.frozen || used.has(v.name) || v.loop !== loop)); if (ok === !!wrong && !(wrong && v.t === 'Guard')) continue;
      const walk = (path, pt, deep) => {
        if (pt === t) found.push({ v, path, deep }); if (deep === 2) return;
        if (FIELDS[pt] && !(want === 'take' && pt === 'Guard' && !wrong)) for (const f in FIELDS[pt]) if (!(want === 'mut' && pt === 'Guard' && f === 'id')) walk(`${path}.${f}`, FIELDS[pt][f], deep + 1);
        if (want !== 'take' && list(pt) && chance(0.06)) walk(`${path}[${r(2)}]`, inner(pt), deep + 1);
      };
      walk(v.name, v.t, 0);
    } return found;
  }
  function place(t, want) {
    const hit = aim && one([...places(t, want), ...places(t, want, true)].filter(p => p.v.name === aim)); if (hit) { slips--; aim = null; return hit.path; }
    const slip = slips && !plain(t) && chance(0.12) && one(places(t, want, true)); if (slip) slips--; const p = slip || one(places(t, want)); if (!p) return null; 
    if (want === 'take') { p.v.gone = true; used.set(p.v.name, 'mut'); } else used.set(p.v.name, want === 'mut' ? 'mut' : used.get(p.v.name) ?? 'look'); return p.path;
  }

  // ---- expressions. view: may name something. fresh: always a new value
  const small = () => String(r(10)), word = () => `"${one(['ash', 'birch', 'cedar', 'elm', 'fir', 'oak', '', 'yew', 'pine tar', ' ivy '])}"`;
  function int(d = 0) {
    const n = r(9); if (d > 2 || n < 2) return small(); if (n < 4) return place('Int') ?? small(); if (n === 4) { const t = one(['List[Str]', 'List[Pair]', 'Str', 'Map[Str, Int]', ...quiet ? [] : ['List[Guard]']]); return `${on(t, d + 1)}.len()`; }
    if (n === 5 && !quiet) { const p = place('Map[Str, Int]'); return p ? `(${p}.get(${view('Str', d + 1)}) else ${small()})` : small(); } if (n === 6) return call('Int', d) ?? small(); return `(${int(d + 1)} ${one(['+', '-', '*', '+'])} ${int(d + 1)}) % 97`;
  }
  function bool(d = 0) {
    const n = r(8); if (d > 2 || n === 0) return one(['true', 'false']); if (n < 3) return `${int(d + 1)} ${one(['<', '>', '==', '!=', '<=', '>='])} ${int(d + 1)}`; if (n === 3) return `not (${bool(d + 1)})`;
    if (n === 4) return `(${bool(d + 1)} ${one(['and', 'or'])} ${bool(d + 1)})`; if (n === 5) return `${on(one(['List[Str]', 'Str', 'Map[Str, Str]']), d + 1)}.is_empty()`;
    const t = one(['Str', 'Pair', 'Tree', 'List[Str]']); if (n === 6) return `${on(`List[${t}]`, d + 1)}.contains(${view(t, d + 1)})`; return `(${view(t, d + 1)} ${one(['==', '!='])} ${view(t, d + 1)})`;
  }
  function view(t, d = 0) {
    if (t === 'Int') return int(d); if (t === 'Bool') return bool(d);
    if (t === 'Str' && !quiet && chance(0.2)) { const p = place('List[Str]') ?? place('Map[Str, Str]'); if (p) return `(${p}.${one([`get(${p && vars.some(v => v.name === p && map(v.t)) ? word() : small()})`])} else ${word()})`; }
    if (t === 'Str' && chance(0.15)) { const p = place('Str'); if (p) return `${p}.trim()`; }
    if (list(t) && chance(0.15)) { const p = place(t); if (p) return `${p}[${chance(0.5) ? '0' : ''}..0]`; }
    return chance(0.85) && place(t) || fresh(t, d);
  }
  /** Something to call a method on. */
  const on = (t, d) => { const e = view(t, d); return /^[a-z]\d+(\.\w+(\(\))?|\[\d\])*$/.test(e) ? e : `(${e})`; };
  function bare(t, d) {
    if (t === 'Int') return int(d); if (t === 'Bool') return bool(d); if (t === 'Str') return word(); if (opt(t)) return d > 2 || chance(0.4) ? 'none' : fresh(inner(t), d + 1);
    if (list(t)) return `[${Array.from({ length: d > 2 ? 1 : 1 + r(3) }, () => fresh(inner(t), d + 1)).join(', ')}]`; if (map(t)) return `[${Array.from({ length: 1 + r(3) }, () => `${word()}: ${fresh(inner(t), d + 1)}`).join(', ')}]`;
    if (t === 'Guard') return quiet ? null : `guard(${++ids})`;
    if (t === 'Tree') { const n = d > 2 ? r(3) : r(6); return n === 0 ? `Tree.Leaf(${int(d + 1)})` : n === 1 ? `Tree.Word(${fresh('Str', d + 1)})` : n === 2 ? 'Tree.Nothing' : n === 3 ? `Tree.Many(${fresh('List[Tree]', d + 1)})` : `Tree.Node(${fresh('Tree', d + 1)}, ${fresh('Tree', d + 1)})`; }
    return `${t}(${Object.entries(FIELDS[t]).map(([f, ft]) => `${f}: ${fresh(ft, d + 1)}`).join(', ')})`;
  }
  function fresh(t, d = 0) {
    if (plain(t)) return view(t, d); const n = r(12); if (slips && chance(0.02)) { const p = place(t); if (p) { slips--; return p; } }
    if (n < 4) { const p = place(t, 'take'); if (p) return `take ${p}`; } if (n < 7 && copies(t)) { const p = place(t); if (p) return `${p}.copy()`; } if (n === 7 && d < 3) { const c = call(t, d); if (c) return c; }
    if (t === 'Str' && d < 3) { if (n === 8) return `"${one(['<', ''])}{${view(one(['Str', 'Int', 'Pair', 'List[Str]', 'Tree', 'Map[Str, Int]', 'Str?']), d + 1)}}-{${view('Str', d + 1)}}"`.replace(/\{("[^"]*")\}/g, (_, w) => w.slice(1, -1)).replaceAll('{none}', 'none'); if (n === 9) return `${view('Str', d + 1)} + ${view('Str', d + 1)}`; if (n === 10) { const p = place('Pair'); if (p) return `${p}.label()`; } }
    if (d < 2 && n === 11 && !opt(t)) return choice(t, d); return bare(t, d);
  }
  // `if` and `match` as values. What one side takes counts as gone on the other side too: stricter than the rules, never looser.
  function choice(t, d) {
    if (chance(0.6)) return `if ${bool(1)} { ${fresh(t, d + 2)} } else { ${fresh(t, d + 2)} }`.replace(/^/, '(') + ')'; const p = place('Tree'); if (!p) return bare(t, d); return `(if let ${name('q')} = ${p}.x { ${bare(t, 3)} } else { ${bare(t, 3)} })`.includes('.x') ? bare(t, d) : '';
  }
  function call(ret, d, loud) {
    const f = one(fns.filter(f => f.ret === ret && !(quiet && (f.loud || JSON.stringify(f.params).includes('Guard'))) && (!f.fails || now.fails || loud))); if (!f || d > 3) return null;
    const muts = new Map(); f.params.forEach(([mode, t], i) => { if (mode === 'mut') muts.set(i, place(t, 'mut')); }); if ([...muts.values()].includes(null)) return null;
    if (slips && muts.size && chance(0.4)) aim = [...muts.values()][0].split(/[.[]/)[0];
    const text = `${f.name}(${f.params.map(([mode, t], i) => mode === 'mut' ? `mut ${muts.get(i)}` : mode === 'take' ? fresh(t, d + 1) : view(t, d + 1)).join(', ')})`; return f.fails && !loud ? `(try ${text})` : text;
  }

  // ---- statements
  function add(t, kind, n = name('v')) { const v = { name: n, t, kind, loop, gone: false, frozen: 0, from: out.length + 1 }; vars.push(v); return v; }
  const typed = (t, e) => /^(none|\[|if |\()/.test(e) || opt(t) || t === 'Tree?' ? `: ${t}` : '';
  const idle = v => !out.slice(v.from).some(l => new RegExp(`\\b${v.name}\\b`).test(l.replace(new RegExp(`^ *${v.name} \\+?= `), '')));
  /** A block. binds: variables that belong to it. Returns true when it never reaches its end. */
  function block(n, binds, leave) {
    const depth = vars.length; tab++; binds?.(); for (const v of vars.slice(depth)) v.from = out.length; for (let i = 0; i < n && budget > 0; i++) statement();
    used = new Map(); const end = leave && one([...loop ? ['break', 'continue'] : [], 'return', ...now.fails ? ['fail'] : []]);
    for (const v of vars.slice(depth)) if (idle(v)) line(`print(${v.name})`); if (end) { used = new Map(); line(end === 'return' ? now.ret ? `return ${fresh(now.ret)}` : 'return' : end === 'fail' ? `fail ${chance(0.5) ? `Oops.Bad(${fresh('Str')})` : `.Worse(${int()})`}` : end); }
    vars.length = depth; tab--; return !!end;
  }
  const gone = () => vars.map(v => v.gone), back = g => vars.forEach((v, i) => { v.gone = g[i]; });
  function branches(...parts) { const before = gone(), after = [...before]; for (const p of parts) { back(before); if (!p()) gone().forEach((g, i) => { after[i] ||= g; }); } back(after); }
  function freeze(path, f) { const root = path && vars.find(v => v.name === path.split(/[.[]/)[0]); if (root) root.frozen++; f(); if (root) root.frozen--; }
  function repeat(f) { loop++; const before = lost; lost = []; f(); loop--; for (const v of lost) v.gone = true; lost = before; }

  /** After breaking a rule, look at everything still in sight: that is where the damage shows. */
  function statement() {
    const had = slips, seen = vars.filter(v => !plain(v.t)); step(); aim = null; if (slips < had) for (const v of seen) if (!v.gone && (v.kind === 'look' || chance(0.7)) && vars.includes(v)) line(`print(${v.name})`);
  }
  function step() {
    budget--; used = new Map(); const n = r(30), deep = tab > 4, body = () => 1 + r(3);
    if (n < 6) { const t = one(TYPES), e = fresh(t), kind = chance(0.7) ? 'var' : 'let', v = add(t, kind); line(`${kind} ${v.name}${typed(t, e)} = ${e}`); return; }
    if (n < 8) { const v = one(vars.filter(v => v.kind === 'var' && (!v.frozen || slips && chance(0.3)) && v.t !== 'Bool')); if (!v) return; if (v.frozen) slips--; const was = v.gone, e = (v.gone = true, fresh(v.t)); v.gone = was; line(`${v.name} = ${e}`); v.gone = false; return; }
    if (n === 8) { const old = one(vars.filter(v => v.kind === 'var' && !v.frozen && !v.gone && !v.param && !plain(v.t))); if (!old) return; const v = add(old.t, 'var'); line(`var ${v.name} = take ${old.name}`); used.set(old.name, 'mut'); const e = fresh(old.t); line(`${old.name} = ${e}`); return; }
    if (n === 9) { const p = place('Str', 'mut'); if (p) line(`${p} += ${view('Str')}`); return; }
    if (n === 10) { const p = place('Int', 'mut'); if (p) line(`${p} = ${int()}`); return; }
    if (n < 14) return change();
    if (n === 14 || deep) { line(`print(${view(one(TYPES))})`.replace(/^print\(none\)$/, 'print("none")')); return; }
    if (n < 17) { const c = bool(); line(`if ${c} {`); const other = chance(0.5); branches(() => block(body(), null, chance(0.2)), () => { if (!other) return false; line('} else {'); return block(body(), null, chance(0.1)); }); line('}'); return; }
    if (n === 17) { // leaving with something taken from outside the loop
      const v = one(vars.filter(v => !v.gone && !v.frozen && (v.kind === 'var' || v.kind === 'let') && !v.param && v.loop === loop - 1 && copies(v.t) && !plain(v.t))); if (!v || !loop) return; line(`if ${bool()} {`); tab++; line(`let ${v.name}x = take ${v.name}`); line(`print(${v.name}x)`); line('break'); tab--; line('}'); lost.push(v); return;
    }
    if (n === 18) { const t = one(['Str', 'Pair', 'Tree']); const p = place(`List[${t}]`); if (!p) return; const x = name('v'); line(`if let ${x} = ${p}.${one(['first()', 'last()', `get(${small()})`])} {`); freeze(p, () => branches(() => block(body(), () => add(t, 'look', x)), () => { if (chance(0.5)) return false; line('} else {'); return block(1, null, chance(0.2)); })); line('}'); return; }
    if (n === 19) { const t = one(['Str', 'Pair', 'Tree', 'Guard']); const p = place(`List[${t}]`, 'mut'); if (!p) return; const x = name('v'); line(`while let ${x} = ${p}.pop() {`); repeat(() => branches(() => block(body(), () => add(t, 'let', x), chance(0.2)), () => false)); line('}'); return; }
    if (n < 23) { const t = one(['Str', 'Pair', 'Tree', 'Guard', 'List[Str]']), p = view(`List[${t}]`), x = name('v'), i = chance(0.3) && name('v'); line(`for ${i ? i + ', ' : ''}${x} in ${p} {`); freeze(/^[a-z]\d/.test(p) ? p : '', () => repeat(() => branches(() => block(body(), () => { if (i) add('Int', 'look', i); add(t, 'look', x); }, chance(0.15)), () => false))); line('}'); return; }
    if (n === 23) { const t = one(['Str', 'Pair', 'Tree', 'List[Str]']), p = place(`List[${t}]`, 'mut'), x = name('v'); if (!p) return; line(`for mut ${x} in ${p} {`); const root = vars.find(v => v.name === p.split(/[.[]/)[0]); const was = root.gone; root.gone = true; root.frozen++; repeat(() => branches(() => block(body(), () => { add(t, 'var', x).param = true; }), () => false)); root.gone = was; root.frozen--; line('}'); return; }
    if (n === 24) { const t = one(['Int', 'Str', 'List[Str]', 'Pair']), p = place(`Map[Str, ${t}]`); if (!p) return; const k = name('v'), x = name('v'); line(`for ${k}, ${x} in ${p} {`); freeze(p, () => repeat(() => branches(() => block(body(), () => { add('Str', 'look', k); add(t, 'look', x); }), () => false))); line('}'); return; }
    if (n === 25) { const x = name('v'); line(`for ${x} in 0${one(['..', '..='])}${1 + r(3)} {`); repeat(() => branches(() => block(body(), () => add('Int', 'look', x), chance(0.1)), () => false)); line('}'); return; }
    if (n < 28) return tree();
    if (n === 28 || slips && chance(0.04)) { quiet = true; const a = call(one(['Int', 'Str', 'List[Str]', 'Tree']), 2), b = (slips && used.size && chance(0.6) && (aim = one([...used.keys()])), call(one(['Int', 'Str', 'List[Pair]', 'Tree']), 2)); quiet = false; aim = null; if (!a || !b || (a + b).includes('try')) return; const ta = fns.find(f => a.startsWith(f.name + '(')), [x, y] = [name('v'), name('v')]; line('together {'); line(`    let ${x} = ${a}`); line(`    let ${y} = ${b}`); line('}'); line(`print(${x})`); line(`print(${y})`); return ta; }
    const f = one(fns.filter(f => f.fails)); if (!f) return; const c = call(f.ret, 0, true); if (!c) return; const g = fns.find(x => c.startsWith(x.name + '(')); if (!g.fails) { line(`_ = ${c}`); return; }
    if (chance(0.5)) { const v = add(g.ret, 'var'); vars.pop(); line(`var ${v.name}${opt(g.ret) ? `: ${g.ret}` : ''} = ${c} else ${bare(g.ret, 2)}`); vars.push(v); } else { const e = name('v'), v = name('v'); line(`let ${v} = ${c} else (${e}) {`); line(`    print(${e})`); line(`    ${bare(g.ret, 2)}`); line('}'); add(g.ret, 'let', v).from = out.length; }
  }
  function change() {
    const t = one(TYPES.filter(t => list(t) || map(t))), p = place(t, 'mut'); if (!p) return; const x = inner(t);
    if (map(t)) { const n = r(6); line(n < 3 ? `${p}[${fresh('Str', 2)}] = ${fresh(x, 1)}` : n === 3 ? `_ = ${p}.remove(${view('Str', 1)})` : n === 4 ? `print(${copies(x) && chance(0.5) ? `${p}.values()` : `${p}.keys()`})` : `${p}.clear()`); return; }
    const n = r(9); if (n < 4) line(`${p}.push(${fresh(x, 1)})`); else if (n === 4) line(`${p}.insert(0, ${fresh(x, 1)})`); else if (n === 5) line(`_ = ${p}.pop()`); else if (n === 6) line(`${p}.reverse()`); else if (n === 7) line(x === 'Str' || x === 'Int' ? `${p}.sort()` : `${p}.clear()`);
    else { line(`if ${p}.len() > ${1 + r(2)} {`); line(one([`    _ = ${p}.remove(1)`, `    ${p}.swap(0, 1)`, `    ${p}[1] = ${bare(x, 2)}`])); line('}'); }
  }
  function tree() {
    const mine = chance(0.45) && place('Tree', 'take'), p = mine || place('Tree'); if (!p) return; line(`match ${mine ? 'take ' : ''}${p} {`); tab++; const kind = mine ? 'let' : 'look';
    const arm = (head, ...binds) => () => { const names = binds.map(() => chance(0.8) ? name('v') : '_'); line(`${head}${names.length ? `(${names.join(', ')})` : ''} => {`); const end = block(1 + r(2), () => binds.forEach((t, i) => { if (names[i] !== '_') add(t, kind, names[i]); }), chance(0.1)); line('}'); return end; };
    const arms = [arm('.Leaf', 'Int'), arm('.Word', 'Str'), arm('.Node', 'Tree', 'Tree'), arm('.Many', 'List[Tree]'), arm('.Nothing')], rest = chance(0.4); freeze(mine ? '' : p, () => branches(...rest ? [...arms.filter(() => chance(0.5)), arm('_')] : arms)); tab--; line('}');
  }

  function fn(n, params, ret, fails) {
    now = { ret, fails }; vars = []; lost = []; used = new Map(); loop = 0; tab = 0; budget = 9 + r(14); const depth = params.map(([mode, t]) => { const v = add(t, mode === 'look' ? 'look' : mode === 'mut' ? 'var' : 'var'); v.param = mode === 'mut'; v.mode = mode; v.from = 0; return v; });
    line(`fn ${n}(${depth.map(v => `${v.mode === 'look' ? '' : v.mode + ' '}${v.name}: ${v.t}`).join(', ')})${ret ? ` -> ${ret}` : ''}${fails ? ' ! Oops' : ''} {`); for (const v of vars) v.from = out.length; const at = vars.length; tab = 1; while (budget > 0) statement(); used = new Map();
    for (const v of vars) if (idle(v)) line(`print(${v.name})`); if (ret) line(`return ${fresh(ret)}`); tab = 0; line('}'); out.push(''); return at;
  }
  for (let i = 0; i < 2 + r(3); i++) { const params = Array.from({ length: 1 + r(3) }, () => [one(['look', 'mut', 'take']), one(TYPES)]), ret = one(TYPES), fails = chance(0.35); fn(`f${i}`, params, ret, fails); fns.push({ name: `f${i}`, params, ret, fails, loud: true }); }
  fn('body', [], null, true); return `${HEAD}\n${out.join('\n')}\nfn main() {\n    body() else (e) {\n        print("failed: {e}")\n    }\n}\n`;
}
