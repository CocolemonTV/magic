// The types. Equal types are the same object, so === compares them.
const seen = new Map(), one = (key, make) => { let t = seen.get(key); if (!t) { t = make(); t.key = key; seen.set(key, t); } return t; };
export const INTS = { Int: [64, true], I8: [8, true], I16: [16, true], I32: [32, true], U8: [8, false], U16: [16, false], U32: [32, false], U64: [64, false] };
export const num = name => one(name, () => ({ k: 'num', name, int: name in INTS, bits: INTS[name]?.[0] ?? (name === 'F32' ? 32 : 64), signed: INTS[name]?.[1] ?? true }));
export const INT = num('Int'), FLOAT = num('Float'), U8 = num('U8');
export const BOOL = one('Bool', () => ({ k: 'bool' })), STR = one('Str', () => ({ k: 'str' })), UNIT = one('()', () => ({ k: 'unit' })), NEVER = one('never', () => ({ k: 'never' }));
export const list = of => one(`List[${of.key}]`, () => ({ k: 'list', of })), map = (key, val) => one(`Map[${key.key}, ${val.key}]`, () => ({ k: 'map', from: key, to: val })), opt = of => one(of.k === 'fn' ? `(${of.key})?` : `${of.key}?`, () => ({ k: 'opt', of }));
/** What a failing call has before try or else unwraps it. */
export const res = (ok, err) => one(`${ok.key} ! ${err.key}`, () => ({ k: 'res', ok, err }));
/** params: [{ mode: 'read' | 'mut' | 'take', t }] */
export const fn = (params, ret, err = null) => one(`fn(${params.map(p => (p.mode === 'read' ? '' : p.mode + ' ') + p.t.key).join(', ')}) -> ${ret.key}${err ? ` ! ${err.key}` : ''}`, () => ({ k: 'fn', params, ret, err }));
/** Structs and enums start empty and get filled in, because they can contain themselves. name is what people see: shapes.Pair[Int, Str]. id tells apart two types with the same name. */
export const struct = (name, id = name) => one(id, () => ({ k: 'struct', name, fields: [], drop: null, text: null }));   // fields: [{ name, t, boxed }], drop/text: FnInst id
export const enumeration = (name, id = name) => one(id, () => ({ k: 'enum', name, variants: [], text: null }));          // variants: [{ name, fields: [{ name, t, boxed }] }]
/** How a type is written in Magic. */
export function show(t) {
  if (t.k === 'struct' || t.k === 'enum') return t.name; if (t.k === 'list') return `List[${show(t.of)}]`; if (t.k === 'map') return `Map[${show(t.from)}, ${show(t.to)}]`;
  if (t.k === 'opt') return t.of.k === 'fn' ? `(${show(t.of)})?` : `${show(t.of)}?`; if (t.k === 'res') return `${show(t.ok)} ! ${show(t.err)}`; if (t.k !== 'fn') return t.key;
  return `fn(${t.params.map(p => (p.mode === 'read' ? '' : p.mode + ' ') + show(p.t)).join(', ')})${t.ret.k === 'unit' ? '' : ` -> ${show(t.ret)}`}${t.err ? ` ! ${show(t.err)}` : ''}`;
}

/** Does it copy by itself? Call after every struct and enum it mentions has been filled in. */
export function plain(t, busy = new Set()) {
  if (t.k === 'str' || t.k === 'list' || t.k === 'map') return false;
  if (t.k === 'opt') return plain(t.of, busy); if (t.k === 'res') return plain(t.ok, busy) && plain(t.err, busy);
  if (t.k !== 'struct' && t.k !== 'enum') return true;
  if (t.plain !== undefined) return t.plain; if (busy.has(t)) return true; busy.add(t);
  const fields = t.k === 'struct' ? t.fields : t.variants.flatMap(v => v.fields), yes = !t.drop && fields.every(f => !f.boxed && plain(f.t, busy)); busy.delete(t);
  if (!busy.size) t.plain = yes; return yes;
}
