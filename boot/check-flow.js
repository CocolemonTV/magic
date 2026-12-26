import { oops } from './errors.js';
import { plain } from './types.js';
import { quote, spelling, contains } from './check-types.js';

export function expr(a, e, t, rest = {}) {
  return { e, t, file: a.file, line: a.line, ...rest };
}

export function stmt(a, k, rest = {}) {
  return { k, file: a.file, line: a.line, ...rest };
}

export function local(c, name, t, mode = 'own') {
  return { id: ++c.p.id, name, t, mode, taken: false };
}

export function bind(c, at, name, t, mode, mut = false, kind = 'variable') {
  const l = local(c, name, t, mode);
  if (name === '_') return l;
  spelling(at, name, kind);
  const old = c.vars.get(name);
  if (old && c.scope.includes(old))
    throw oops(at, `${quote(name)} is already a name in this function.`, 'Give the new variable a different name.');
  c.vars.set(name, l);
  c.bindings.add(l);
  c.scope.push(l);
  c.p.locals.set(l, { at, mut, used: false, kind });
  return l;
}

export function finish(c) {
  for (const l of c.scope) {
    const m = c.p.locals.get(l);
    if (!m.used && l.name !== 'self')
      c.p.unused.push(oops(m.at, `${quote(l.name)} isn't used.`,
        'Use it, remove it, or write `_` to throw the value away.' + (c.use ? ' ' + c.use : '')));
  }
}

export function fork(c) {
  return { ...c, vars: new Map(c.vars), bindings: new Set(c.bindings), scope: [], gone: new Map(c.gone), locks: c.locks.slice() };
}

export function join(c, arms) {
  const live = arms.filter(a => a.alive);
  c.alive = live.length > 0;
  if (!c.alive) return;
  const gone = new Map();
  for (const branch of live) {
    for (const [l, at] of branch.gone)
      if (c.bindings.has(l)) gone.set(l, at);
  }
  c.gone = gone;
}

function touch(c, l, steps, at, write) {
  if (!c.task || !c.task.outer.has(l)) return;
  const effects = c.task.effects.get(l) ?? [];
  for (const prev of effects)
    if (prev.line !== c.task.part && (prev.write || write) && overlap(prev.steps, steps))
      throw oops(at, `Two lines in ${quote('together')} share ${quote(l.name)}, and one changes or takes it.`,
        'Move one call outside the block, or pass a separate copy.');
  effects.push({ line: c.task.part, steps, write });
  c.task.effects.set(l, effects);
}

// Wait for the full path before checking a read. Reading state.count need
// not touch state.items, even though both expressions start with state.
export function access(c, x, at) {
  for (const { root, steps } of paths(x)) {
    touch(c, root, steps, at, false);
    if (c.locks.some(s => s.root === root && s.mode === 'exclusive' && overlap(s.steps, steps)))
      throw oops(at, `${quote(root.name)} is being changed by this loop.`, 'Use the loop variable, or wait until the loop ends.');
  }
}

export function read(c, at, l, replacing = false) {
  const m = c.p.locals.get(l);
  if (!replacing) m.used = true;
  const moved = c.gone.get(l);
  if (!replacing && moved) {
    if (moved.k === 'Take' && moved.of.k === 'Dot')
      throw oops(at, `Taking a part of ${quote(l.name)} on line ${moved.line} ended the whole variable.`,
        `Use \`.copy()\` on the field if you still need ${quote(l.name)}.`);
    throw oops(at, `${quote(l.name)} was moved on line ${moved.line}, so it's gone here.`,
      m.mut ? 'Give it a new value before using it again.' : 'Use it before the move, or make a copy there.');
  }
  return expr(at, 'local', l.t, { local: l });
}

// A view may come from either side of an else, even under a projection.
const constants = new WeakSet();
export function constantView(x) {
  constants.add(x);
  return x;
}

export function view(x) {
  if (!x) return false;
  if (constants.has(x)) return true;
  if (x.e === 'some') return view(x.of);
  if (x.e === 'else') return view(x.of) || view(x.value);
  return ['local', 'field', 'index', 'slice', 'view'].includes(x.e);
}

function paths(x) {
  if (!x) return [];
  switch (x.e) {
    case 'local': return [{ root: x.local, steps: [] }];
    case 'else': return [...paths(x.of), ...paths(x.value)];
    case 'view': return paths(x.of.args[0].value);
    case 'some': case 'slice': return paths(x.of);
    case 'field': case 'index':
      return paths(x.of).map(p => ({ root: p.root, steps: [...p.steps, x.e === 'index' ? '*' : x.i] }));
    default: return [];
  }
}

function overlap(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === '*' || b[i] === '*') return true;
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function hold(c, x, mode = 'read', group = null, at = x) {
  for (const path of paths(x)) {
    if (group) for (const lock of c.locks) {
      if (group === lock.group && path.root === lock.root && (mode === 'mut' || lock.mode === 'mut') && overlap(path.steps, lock.steps))
        throw oops(at, `These arguments overlap at ${quote(path.root.name)}, and one is mutable.`,
          'Pass separate values, or work out one argument before the call.');
    }
    c.locks.push({ ...path, mode, group });
  }
}

function writable(c, at, l, group, steps = []) {
  touch(c, l, steps, at, true);
  for (const s of c.locks) {
    if (s.root === l && (!group || s.group !== group) && overlap(s.steps, steps))
      throw oops(at, `${quote(l.name)} can't change or move while a view of it is in use.`,
        'Finish using the view first, or make a copy before this expression.');
  }
}

export function change(c, at, x, group = null) {
  let base = x;
  while (base.e === 'field' || (base.e === 'index' && base.of.t.k !== 'str')) base = base.of;
  if (base.e !== 'local' && at.k === 'Dot' && ['Name', 'TypeRef'].includes(at.of.k))
    throw oops(at, `${quote(at.of.name ?? at.of.type.name)} isn't a mutable variable.`, 'Store the value in a `var` to change it.');
  if (base.e !== 'local')
    throw oops(at, 'Only a mutable variable or a part of one can change.', 'Use a `var`, a `mut` parameter or a mutable loop variable.');
  const l = base.local;
  if (!c.p.locals.get(l).mut)
    throw oops(at, `${quote(l.name)} isn't mutable.`, l.mode === 'read' ? 'Declare it as a `mut` parameter.' : 'Use `var` or make a mutable copy.');
  if (c.dropping === l && x === base)
    throw oops(at, 'Replacing `self` inside `drop` would call `drop` again.', 'Change its fields separately.');
  writable(c, at, l, group, paths(x)[0].steps);
}

export function move(c, at, x) {
  let root = x;
  while (root.e === 'field') {
    root = root.of;
    if (contains(root.t, a => a.drop)) throw oops(at, `${quote(root.t)} has a drop method or contains a value with one, so it can't be taken apart.`, 'Move the whole value instead.');
  }
  if (root.e !== 'local' || root.local.mode !== 'own') {
    const name = paths(x)[0]?.root.name;
    throw oops(at, `Can't take ${name ? 'a value from ' + quote(name) : 'this value'} here.`,
      x.e === 'index' ? 'Use `remove`, `pop` or `.copy()` instead.' : 'Take an owned local variable, or make a copy with `.copy()`.');
  }
  const l = root.local;
  writable(c, at, l);
  l.taken = true;
  c.gone.set(l, at);
  return expr(at, 'move', x.t, { of: x });
}

export function own(c, at, x, returning = false) {
  if (plain(x.t) || !view(x)) return x;
  if (returning && x.e === 'local' && x.local.mode === 'own') return move(c, at, x);
  const l = x.e === 'local' && x.local;
  if (l && l.mode === 'own')
    throw oops(at, `${quote(l.name)} owns memory, so it can't be in two places.`,
      `Give it away with ${quote('take ' + l.name)}, or make a second one with ${quote(l.name + '.copy()')}.`);
  const root = paths(x)[0]?.root;
  throw oops(at, `This is a view${root ? ' of ' + quote(root.name) : ''}, so it can't be kept as a new value.`,
    'Make a copy with `.copy()`, or take the whole value from its owner.');
}

export function loopStart(c) {
  const b = fork(c);
  b.loop = { entry: c, breaks: [] };
  return b;
}

export function backEdge(c) {
  if (!c.alive) return;
  const entry = c.loop.entry;
  for (const [l, at] of c.gone) {
    if (entry.bindings.has(l) && !entry.gone.has(l))
      throw oops(at, `${quote(l.name)} was moved and may be gone on the next trip through this loop.`,
        'Give it a new value before continuing, or leave the loop after the move.');
  }
}
