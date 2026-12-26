import { oops } from './errors.js';
import { BOOL, STR, show } from './types.js';
import { quote, unknown, arity, mismatch, contains } from './check-types.js';
import { literal, checkExpr } from './check-expr.js';
import { stmt, fork, join, bind, hold } from './check-flow.js';

function constant(p, t) {
  if (!['Int', 'Float', 'Byte', 'Bool', 'Text'].includes(p.k) &&
      !(p.k === 'Un' && p.op === '-' && ['Int', 'Float'].includes(p.of.k)))
    throw oops(p, 'A pattern needs a literal.', 'Use a number, byte, Bool or plain text here.');
  const x = literal(p, t);
  if (x.t !== t) mismatch(p, t, x.t);
  return x;
}

function fullRange(t, tests) {
  const spans = tests.map(p => p.lit ? [p.lit.value, p.lit.value] :
    [p.from.value, p.to.value - (p.closed ? 0n : 1n)]);
  spans.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const limit = 1n << BigInt(t.bits - (t.signed ? 1 : 0));
  let next = t.signed ? -limit : 0n;
  for (const [lo, hi] of spans) {
    if (lo > next) return false;
    if (hi >= next) next = hi + 1n;
  }
  return next === limit;
}

function exhaustive(at, t, tests) {
  if (tests.some(p => p.any)) return;
  let missing;
  if (t.k === 'enum') {
    const variants = new Set(tests.map(p => p.variant));
    const v = t.variants.find((_, i) => !variants.has(i));
    if (!v && tests.length) return;
    missing = v && '.' + v.name;
  } else if (t.k === 'opt') {
    if (!tests.some(p => p.none)) missing = 'none';
    else if (!tests.some(p => p.some)) missing = 'the non-empty value';
    else return;
  } else if (t === BOOL) {
    const booleans = new Set(tests.map(p => p.lit.value));
    if (booleans.size === 2) return;
    missing = booleans.has(true) ? 'false' : 'true';
  } else if (t.int && fullRange(t, tests)) return;
  throw oops(at, `This match doesn't cover ${missing ?? 'every ' + show(t) + ' value'}.`,
    'Add the missing case, or use `_` for everything else.');
}

function pattern(b, p, t, take, binds, many) {
  function capture(name, type, field) {
    if (!name || name === '_') return;
    if (many) throw oops(p, `A pattern with alternatives can't bind ${quote(name)}.`, 'Give each alternative its own arm.');
    binds.push({ local: bind(b, p, name, type, take ? 'own' : 'view'), field });
  }
  switch (p.k) {
    case 'PAny': return { any: true };
    case 'PName':
      if (t.k === 'opt') {
        capture(p.name, t.of, 0);
        return { some: true };
      }
      capture(p.name, t, null);
      return { any: true };
    case 'PNone':
      if (t.k !== 'opt') throw oops(p, `${quote(t)} can never be none.`, 'Use `none` only with an optional value.');
      return { none: true };
    case 'PVariant': {
      if (t.k !== 'enum') throw oops(p, `${quote(t)} is not an enum.`, 'Use a variant only with an enum.');
      const variant = t.variants.findIndex(v => v.name === p.name);
      if (variant === -1) unknown(p, 'variant', p.name, t.variants.map(v => v.name));
      const fs = t.variants[variant].fields, names = p.binds ?? [];
      arity(p, p.name, fs.length, names.length, 'field');
      names.forEach((name, i) => capture(name, fs[i].t, i));
      return { variant };
    }
    case 'PLit': return { lit: constant(p.value, t) };
    case 'PRange': {
      if (t.k !== 'num' && t !== STR) throw oops(p, 'This type cannot be matched with a range.', 'Use a number, byte or text range.');
      const from = constant(p.from, t), to = constant(p.to, t);
      return { from, to, closed: p.closed };
    }
    default: throw oops(p, 'This pattern is not supported.', 'Use a literal, variant, name or `_`.');
  }
}

export function match(c, a, branch) {
  const on = checkExpr(c, a.on), take = on.e === 'move';
  if (take && contains(on.t, t => t.drop))
    throw oops(a, `${quote(on.t)} contains a value with a drop method and can't be taken apart.`, 'Match without `take` to look at the fields.');
  const paths = [], tests = [];
  const arms = a.arms.flatMap(arm => {
    const b = fork(c), binds = [];
    if (!take) hold(b, on, 'freeze');
    const pats = arm.pats.map(p => pattern(b, p, on.t, take, binds, arm.pats.length > 1));
    tests.push(...pats);
    paths.push(b);
    const body = branch(b, arm.body, arm.at);
    // Different tags can have different fields that must be released.
    if (take && on.t.k === 'enum') return pats.map(p => ({ tests: [p], binds, body }));
    return [{ tests: pats, binds, body }];
  });
  exhaustive(a, on.t, tests);
  join(c, paths);
  return stmt(a, 'switch', { on, arms, take });
}
