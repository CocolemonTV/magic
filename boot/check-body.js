import { oops } from './errors.js';
import { BOOL, INT, STR, UNIT, U8, NEVER, plain } from './types.js';
import { quote, resolve, mismatch } from './check-types.js';
import { expr, stmt, bind, finish, local, fork, join, hold, own, view, change, loopStart, backEdge } from './check-flow.js';
import { checkExpr, coerce, operation, hint } from './check-expr.js';
import { match } from './check-match.js';

function condition(c, a, branch) {
  const cond = checkExpr(c, a.cond, a.let ? null : BOOL);
  const yes = fork(c), no = fork(c);
  let node;
  if (a.let) {
    if (cond.t.k !== 'opt')
      throw oops(a.cond, `This binding needs an optional value, but got ${quote(cond.t)}.`, 'Use a value with a `?` type, or test a Bool without `let`.');
    hold(yes, cond, 'freeze');
    const l = bind(yes, a, a.let, cond.t.of, view(cond) ? 'view' : 'own');
    node = stmt(a, 'iflet', { local: l, of: cond });
  } else node = stmt(a, 'if', { cond });
  node.then = branch(yes, a.then, a);
  node.else = branch(no, a.else ?? [], a);
  join(c, [yes, no]);
  return node;
}

function scoped(c, nodes) {
  const body = block(c, nodes);
  finish(c);
  return body;
}

export function choice(c, a, want) {
  const out = local(c, 'result', want);
  function branch(b, nodes, at) {
    const last = nodes.at(-1);
    const tail = last?.k === 'Do';
    const body = block(b, tail ? nodes.slice(0, -1) : nodes);
    if (tail) {
      const value = own(b, last.value, checkExpr(b, last.value, out.t, { exit: true }));
      if (value.t === NEVER) body.push(discard(last, value));
      else {
        out.t ??= value.t;
        body.push(stmt(last, 'set', { place: expr(last, 'local', out.t, { local: out }), value }));
      }
    } else if (b.alive) {
      throw oops(last ?? at, 'This branch ends without a value.', 'Put a value at the end of the block or leave with `return`.');
    }
    finish(b);
    return body;
  }
  const node = a.k === 'Match' ? match(c, a, branch) : condition(c, a, branch);
  out.t ??= UNIT;
  return expr(a, 'do', out.t, { body: [node], local: out });
}

function whileLoop(c, a) {
  const b = loopStart(c);
  let cond, body;
  if (a.let) {
    cond = expr(a, 'bool', BOOL, { value: true });
    const test = { ...a, then: a.body, else: [{ ...a, k: 'Break' }] };
    body = [condition(b, test, scoped)];
  } else {
    cond = checkExpr(b, a.cond, BOOL);
    if (cond.e !== 'bool' || !cond.value) b.loop.breaks.push(fork(b));
    body = scoped(b, a.body);
  }
  backEdge(b);
  join(c, b.loop.breaks);
  return stmt(a, 'while', { cond, body });
}

function forLoop(c, a) {
  const { over, names } = a;
  const range = over.k === 'Range';
  const from = checkExpr(c, range ? over.from : over, range ? hint(c, over.to) : null);
  const to = range && checkExpr(c, over.to, from.t);
  const t = from.t;
  if (range && !t.int) throw oops(over, 'A loop range needs integers.', 'Use integer bounds with the same type.');
  if (!range && !['list', 'map', 'str'].includes(t.k))
    throw oops(over, `Can't loop over ${quote(t)}.`, 'Use a List, Map, Str or integer range.');
  if (names.length > (range ? 1 : 2) || !names.length)
    throw oops(a, 'This loop has the wrong number of names.', range ? 'Give the range one name.' : 'Use one or two names.');
  for (const [i, v] of names.entries()) if (v.mut && (i !== names.length - 1 || range || t === STR || (t.k === 'map' && !i)))
    throw oops(a, `${quote(v.name)} is a key, index or byte and can't be mutable.`, 'Remove `mut`, or change a list element or a map value.');
  const mut = names.at(-1).mut;
  const b = loopStart(c);
  if (mut) change(c, over, from);
  if (!range) hold(b, from, mut ? 'exclusive' : 'freeze');
  function name(i, type, mode = 'own') {
    return bind(b, a, names[i].name, type, mode, names[i].mut, 'loop name');
  }
  const two = names.length === 2;
  const mode = mut ? 'viewmut' : 'view';
  let n;
  if (range) n = stmt(a, 'range', { local: name(0, t), from, to, closed: over.closed });
  else if (t.k === 'map') n = stmt(a, 'eachmap', {
    key: name(0, t.from, 'view'), val: two ? name(1, t.to, mode) : null, over: from,
  });
  else n = stmt(a, 'each', { index: two ? name(0, INT) : null, local: name(+two, t.of ?? U8, mode), over: from });
  n.body = scoped(b, a.body);
  backEdge(b);
  join(c, [c, ...b.loop.breaks]);
  return n;
}

function assign(c, a) {
  const set = a.op === '=', n = c.locks.length;
  const value = checkExpr(c, a.value, hint(c, a.place));
  if (set) own(c, a.value, value);
  if (!plain(value.t)) hold(c, value);
  const place = checkExpr(c, a.place, null, { replacing: set, inserting: set });
  change(c, a.place, place);
  if (place.t !== value.t) mismatch(a.value, place.t, value.t);
  if (set && place.e === 'local') c.gone.delete(place.local);
  c.locks.length = n;
  if (set) return stmt(a, 'set', { place, value });
  operation(a, a.op.slice(0, -1), place.t);
  return stmt(a, 'setop', { op: a.op, place, value });
}

export function discard(a, value) {
  if (value.e === 'built' && value.name === 'trap') return stmt(a, 'trap', { text: value.args[0].value });
  return stmt(a, 'drop', { value });
}

function used(a, x) {
  if (x.t.k === 'opt') throw oops(a, `The optional result ${quote(x.t)} isn't used.`, 'Use `if let` or `else`, or write `_ =` before the expression.');
}

function together(c, a) {
  if (c.task) throw oops(a, 'A second `together` cannot start inside this call.', 'Move it to a separate function.');
  const task = { outer: new Set(c.vars.values()), effects: new Map() };
  c.p.core.usesThreads = true;
  const parts = a.parts.map(part => {
    if (part.call.k !== 'Call')
      throw oops(part.at, 'Each line in `together` needs a call without `try` or `else`.', 'Call a function directly on this line.');
    const b = fork(c);
    b.task = task;
    task.part = part;
    const call = checkExpr(b, part.call, null, { failing: true });
    if (call.t.k === 'res')
      throw oops(part.at, 'A call in `together` can fail.', 'Handle its error inside a separate function first.');
    if (!['call', 'callptr', 'built', 'extern'].includes(call.e))
      throw oops(part.at, 'A line in `together` must call a function and cannot return a view.', 'Use a function that returns its own value.');
    if (!part.name) used(part.at, call);
    c.gone = b.gone;
    return { local: null, call };
  });
  for (const [i, p] of a.parts.entries())
    if (p.name) parts[i].local = bind(c, p.at, p.name, parts[i].call.t, 'own');
  return stmt(a, 'together', { parts });
}

function leave(c, a) {
  if (!c.fn || c.task) throw oops(a, 'This expression cannot leave the surrounding function.', 'Move this statement into a function of its own.');
  const fail = a.k === 'Fail', t = fail ? c.fn.err : c.fn.ret;
  if (!t) throw oops(a, 'This function cannot fail.', 'Declare its error type after `!` or return a value.');
  let value = null;
  if (a.value) {
    let x = checkExpr(c, a.value, t, { hint: true, exit: true });
    if (x.t === NEVER) return discard(a, x);
    if (t === UNIT && x.t !== UNIT)
      throw oops(a, `This function can't return a ${quote(x.t)} value.`, 'Declare the return type after `->` or leave out the value.');
    x = own(c, a.value, x, true);
    value = coerce(c, a.value, x, t);
  } else if (t !== UNIT) {
    throw oops(a, `This return needs a value of type ${quote(t)}.`, 'Write the value after `return`.');
  }
  c.alive = false;
  return stmt(a, fail ? 'fail' : 'return', { value });
}

function statement(c, a) {
  switch (a.k) {
    case 'Let': {
      const value = own(c, a.value, checkExpr(c, a.value, a.type ? resolve(c, a.type) : null));
      const l = bind(c, a, a.name, value.t, 'own', a.mut);
      return stmt(a, 'let', { local: l, value });
    }
    case 'Set': return assign(c, a);
    case 'Drop': return discard(a, checkExpr(c, a.value, null, { failing: true, exit: true }));
    case 'Do': {
      if (a.value.k === 'Match') return match(c, a.value, scoped);
      const x = checkExpr(c, a.value, null, { exit: true });
      used(a, x);
      return discard(a, x);
    }
    case 'If': return condition(c, a, scoped);
    case 'While': return whileLoop(c, a);
    case 'For': return forLoop(c, a);
    case 'Return': case 'Fail': return leave(c, a);
    case 'Break': case 'Continue': {
      const k = a.k.toLowerCase();
      if (!c.loop || c.task) throw oops(a, `${quote(k)} needs a surrounding loop.`, 'Use it inside a `while` or `for` loop.');
      if (k === 'break') c.loop.breaks.push(fork(c));
      else backEdge(c);
      c.alive = false;
      return stmt(a, k);
    }
    case 'Wild': {
      const b = fork(c);
      b.wild = true;
      const body = scoped(b, a.body);
      join(c, [b]);
      return stmt(a, 'block', { body });
    }
    case 'Together': return together(c, a);
    case 'Assert': {
      const cond = checkExpr(c, a.cond, BOOL);
      const both = cond.e === 'bin' && cond.op === '==' ? { l: cond.l, r: cond.r } : {};
      return stmt(a, 'assert', { cond, text: a.text, ...both });
    }
    default: throw oops(a, 'This statement is not supported.', 'Use a binding, a call or a control statement.');
  }
}

export function block(c, nodes) {
  return nodes.map(a => statement(c, a));
}
