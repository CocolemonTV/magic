import { readFileSync } from 'node:fs';
import { BOOL, INT, STR, UNIT, list, plain, res } from './types.js';

const runtime = readFileSync(new URL('../rt/magic.h', import.meta.url), 'utf8');
const clean = s => String(s).replace(/[^a-zA-Z0-9_]/g, '_');
const quote = s => '"' + Array.from(Buffer.from(s), b =>
  b >= 32 && b <= 126 && ![34, 63, 92].includes(b) ? String.fromCharCode(b)
    : '\\' + b.toString(8).padStart(3, '0')).join('') + '"';
const str = s => `M_STR(${quote(s)})`;
const scalar = t => ['num', 'bool', 'unit', 'fn', 'never'].includes(t.k);
const roundUp = (n, a) => Math.ceil(n / a) * a;
const indirect = p => p.mode === 'mut' || p.mode === 'viewmut' || p.mode === 'view'
  || (p.mode === 'read' && !small(p.t));
const small = t => plain(t) && layout(t)[0] <= 16;
const indirectTake = p => (p.mode === 'own' || p.mode === 'take') && !small(p.t);

// Size and alignment of plain aggregates on the 64-bit targets.
function layout(t) {
  function group(fields, union = false) {
    let size = 0, align = 1;
    for (const [n, a] of fields) {
      size = union ? Math.max(size, n) : roundUp(size, a) + n;
      align = Math.max(align, a);
    }
    return [roundUp(size || 1, align), align];
  }
  const record = fields => group(fields.map(f => layout(f.t)));
  switch (t.k) {
    case 'num': return [t.bits / 8, t.bits / 8];
    case 'fn': return [8, 8];
    case 'struct': return record(t.fields);
    case 'enum': return group([[4, 4], group(t.variants.map(v => record(v.fields)), true)]);
    case 'opt': return group([[1, 1], layout(t.of)]);
    case 'res': return group([[1, 1], group([layout(t.ok), layout(t.err)], true)]);
    default: return [1, 1];
  }
}

function contains(t, target, seen = new Set()) {
  if (t === target) return true;
  if (seen.has(t)) return false;
  seen.add(t);
  const fields = t.fields ?? t.variants?.flatMap(v => v.fields) ?? [];
  return [...fields.map(f => f.t), t.of, t.from, t.to].some(x => x && contains(x, target, seen));
}

export function emit(core, { test = false, leaks = false } = {}) {
  const functions = new Map(core.fns.map((f, i) => [f.id, { ...f, c: `F${i}_${clean(f.name)}` }]));
  const results = new Map();
  function result(f) {
    if (!f.err) return f.ret;
    const base = res(f.ret,f.err);
    if (!results.has(base.key)) results.set(base.key,{ ...base, ok:f.ret, err:f.err });
    return results.get(base.key);
  }
  const types = new Map([[STR, 'MStr'], [BOOL, 'bool'], [INT, 'int64_t'], [UNIT, 'uint8_t'], [list(STR), 'MStrings']]);
  const locals = new Map(), declarations = [], forwards = [], prototypes = [], bodies = [], pending = new Map();
  const name = l => {
    if (!locals.has(l.id)) locals.set(l.id, `v${locals.size}_${clean(l.name)}`);
    return locals.get(l.id);
  };
  let serial = 0, lines, indent, current, owners, loops;
  const tmp = () => `tmp${++serial}`;
  const at = n => `((MAt){${quote(n.file ?? current?.file ?? '<runtime>')}, ${n.line ?? current?.line ?? 1}})`;
  const line = s => lines.push('    '.repeat(indent) + s);
  function block(head, body) {
    line(head ? head + ' {' : '{');
    indent++;
    body();
    indent--;
    line('}');
  }
  function define(signature, body) {
    prototypes.push(signature + ';');
    lines = [];
    indent = 0;
    block(signature, body);
    bodies.push(lines.join('\n'));
  }
  function helper(id, signature, body) {
    if (!pending.has(id)) pending.set(id, () => define(`static inline ${signature(id)}`, body));
    return id;
  }
  function declare(type, value) {
    const x = tmp();
    line(`${type} ${x} = ${value};`);
    return x;
  }
  const fieldName = (f, i) => `f${i}_${clean(f.name)}`;
  const field = (x, f, i) => `(${x}).${fieldName(f, i)}`;
  // An absent recursive child needs no allocation. Reads still need an address.
  const emptyOptions = new Set();
  const optionalBox = f => f.boxed && f.t.k === 'opt';
  function access(x, f, i) {
    const p = field(x,f,i);
    if (!optionalBox(f)) return f.boxed ? `(*${p})` : p;
    const c = ct(f.t);
    emptyOptions.add(c);
    return `(*(${p} ? ${p} : &none_${c}))`;
  }
  const tag = (x, i) => `(${x}).data.v${i}`;
  const param = (p, id = '') => {
    const t = ct(p.t);
    if (p.mode === 'mut') return `${t} *restrict ${id}`;
    if (!small(p.t)) return `const ${t} *${id}`;
    return `${t} ${id}`;
  };
  function ct(t) {
    if (t.k === 'res') {
      if (!results.has(t.key)) results.set(t.key,t);
      t = results.get(t.key);
    }
    if (types.has(t)) return types.get(t);
    if (t.k === 'num') return t.int ? (t.signed ? 'int' : 'uint') + t.bits + '_t' : t.bits === 32 ? 'float' : 'double';
    if (t.k === 'never') return 'uint8_t';
    const c = `T${types.size}_${clean(t.name ?? t.k)}`;
    types.set(t, c);
    if (t.k === 'fn') {
      const args = t.params.map(p => param(p)).join(', ') || 'void';
      declarations.push(`typedef ${ct(result(t))} (*${c})(${args});`);
    } else {
      forwards.push(`typedef struct ${c} ${c};`);
      // Pointer edges need a forward declaration only.
      declarations.push(t);
    }
    return c;
  }
  function typeDefinitions() {
    const done = new Set(), defs = [], entries = [];
    function byValue(t) {
      const c = ct(t);
      if (!c.startsWith('T') || done.has(t) || t.k === 'fn') return c;
      done.add(t);
      function fields(fs) {
        return fs.map((f, i) => `${f.boxed ? ct(f.t)+' *' : byValue(f.t)+' '}${fieldName(f,i)};`).join(' ') || 'char empty;';
      }
      let body;
      switch (t.k) {
        case 'struct': body = fields(t.fields); break;
        case 'enum': {
          const variants = t.variants.map((v,i) => `struct { ${fields(v.fields)} } v${i};`);
          body = `int tag; union { ${variants.join(' ') || 'char empty;'} } data;`;
          break;
        }
        case 'list': body = `${ct(t.of)} *ptr; int64_t len, cap;`; break;
        case 'map':
          body = `struct E${c} *ptr; int64_t len, cap, *table;`;
          entries.push(`struct E${c} { ${ct(t.from)} key; ${ct(t.to)} val; uint64_t hash; };`);
          break;
        case 'opt': body = `bool some; ${byValue(t.of)} value;`; break;
        case 'res': body = `bool failed; union { ${byValue(t.ok)} value; ${byValue(t.err)} error; };`; break;
        default: throw Error(`unknown type ${t.key}`);
      }
      defs.push(`struct ${c} { ${body} };`);
      return c;
    }
    for (const t of declarations) if (typeof t !== 'string') byValue(t);
    const empty = [...emptyOptions].map(c => `static const ${c} none_${c} = {0};`);
    return [...forwards, ...declarations.filter(t => typeof t === 'string'), ...defs, ...entries, ...empty];
  }

  const each = (x, body) => block(`for (int64_t i = 0; i < (${x}).len; ++i)`, body);
  function variants(t, x, body) {
    if (t.k === 'struct') return body(t, null);
    t.variants.forEach((v,i) => block(`if ((${x}).tag == ${i})`, () => body(v,i)));
  }
  function drop(t, x, stack = null) {
    if (plain(t)) return;
    if (t === STR) return line(`m_str_free(&${x});`);
    const c = ct(t);
    const id = helper('clear_'+c, id => `void ${id}(${c} *x, MStack *stack)`, () => destroy(t));
    if (stack) return line(`${id}(&${x}, ${stack});`);
    const s = declare('MStack', '{0}');
    line(`${id}(&${x}, &${s});`);
    line(`m_drain(&${s});`);
  }
  function defer(t, ptr, free) {
    const c = ct(t);
    const id = helper((free ? 'box_' : 'item_')+c, id => `void ${id}(MStack *s, void *p)`, () => {
      drop(t, `(*((${c} *)p))`, 's');
      if (free) line('m_free(p);');
    });
    line(`m_defer(stack, ${id}, ${ptr});`);
  }
  function destroy(t) {
    switch (t.k) {
      case 'opt': block('if (x->some)', () => drop(t.of, 'x->value', 'stack')); break;
      case 'res':
        block('if (x->failed)', () => drop(t.err, 'x->error', 'stack'));
        block('else', () => drop(t.ok, 'x->value', 'stack'));
        break;
      case 'map': case 'list': {
        const recursive = [t.of, t.from, t.to].some(v => v && contains(v, t));
        if (recursive) line('m_defer(stack, m_release, x->ptr);');
        const items = t.of ? [[t.of,'']] : [[t.from,'.key'], [t.to,'.val']];
        if (items.some(([v]) => !plain(v))) each('*x', () => {
          for (const [v, suffix] of items) {
            const place = 'x->ptr[i]' + suffix;
            if (!plain(v) && contains(v,t)) defer(v, '&'+place, false);
            else drop(v, place, 'stack');
          }
        });
        if (!recursive) line('m_free(x->ptr);');
        if (t.k === 'map') line('m_free(x->table);');
        break;
      }
      default:
        if (t.drop != null) line(`${functions.get(t.drop).c}(x);`);
        variants(t, '*x', (v,i) => v.fields.forEach((f,j) => {
          const obj = i == null ? '*x' : tag('*x', i);
          if (optionalBox(f)) block(`if (${field(obj,f,j)})`, () => defer(f.t, field(obj,f,j), true));
          else if (f.boxed) defer(f.t, field(obj,f,j), true);
          else drop(f.t, field(obj,f,j), 'stack');
        }));
    }
  }
  function storeField(obj, f, i, value, loc) {
    const p = field(obj,f,i);
    if (!f.boxed) return line(`${p} = ${value};`);
    function box(v) {
      line(`${p} = m_alloc(NULL, 1, sizeof *${p}, ${loc});`);
      line(`*${p} = ${v};`);
    }
    if (!optionalBox(f)) return box(value);
    const v = declare(ct(f.t),value);
    block(`if (${v}.some)`, () => box(v));
    line(`else ${p} = NULL;`);
  }
  function takeField(obj, f, i, keep) {
    const p = field(obj,f,i);
    if (!keep) {
      if (optionalBox(f)) block(`if (${p})`, () => drop(f.t,'*'+p));
      else drop(f.t,access(obj,f,i));
    }
    if (f.boxed) line(`m_free(${p});`);
  }
  function copy(t, x, loc) {
    if (plain(t)) return x;
    if (t === STR) return `m_copy(${x}, ${loc})`;
    const c = ct(t);
    const id = helper('copy_'+c, id => `${c} ${id}(const ${c} *x, MAt at)`, () => {
      line(`${c} r = {0};`);
      switch (t.k) {
        case 'opt': block('if (x->some)', () => line(`r.some = true; r.value = ${copy(t.of,'x->value','at')};`)); break;
        case 'list':
          reserveList(t, 'r', 'x->len', 'at');
          each('*x', () => line(`r.ptr[r.len++] = ${copy(t.of,'x->ptr[i]','at')};`));
          break;
        case 'map':
          each('*x', () => line(`${put(t)}(&r, ${copy(t.from,'x->ptr[i].key','at')}, ${copy(t.to,'x->ptr[i].val','at')}, at);`));
          break;
        default:
          if (t.k === 'enum') line('r.tag = x->tag;');
          variants(t, '*x', (v,i) => v.fields.forEach((f,j) => {
            const from = access(i == null ? '*x' : tag('*x',i), f,j);
            storeField(i == null ? 'r' : tag('r',i), f,j,copy(f.t,from,'at'),'at');
          }));
      }
      line('return r;');
    });
    return `${id}(&${x}, ${loc})`;
  }

  function equal(t, a, b) {
    if (scalar(t)) return `(${a} == ${b})`;
    if (t === STR) return `m_same(${a}, ${b})`;
    const c = ct(t);
    const id = helper('equal_'+c, id => `bool ${id}(const ${c} *a, const ${c} *b)`, () => {
      const requireEqual = (t, a, b) => line(`if (!${equal(t,a,b)}) return false;`);
      switch (t.k) {
        case 'opt': line(`return a->some == b->some && (!a->some || ${equal(t.of,'a->value','b->value')});`); return;
        case 'map': case 'list':
          line('if (a->len != b->len) return false;');
          each('*a', () => {
            if (t.of) requireEqual(t.of, 'a->ptr[i]', 'b->ptr[i]');
            else {
              line(`int64_t j = ${lookup(t)}(b, &a->ptr[i].key, a->ptr[i].hash);`);
              line('if (j < 0) return false;');
              requireEqual(t.to, 'a->ptr[i].val', 'b->ptr[j].val');
            }
          });
          break;
        default:
          if (t.k === 'enum') line('if (a->tag != b->tag) return false;');
          variants(t, '*a', (v,i) => v.fields.forEach((f,j) => {
            const get = x => access(i == null ? x : tag(x,i), f,j);
            requireEqual(f.t, get('*a'), get('*b'));
          }));
      }
      line('return true;');
    });
    return `${id}(&${a}, &${b})`;
  }
  function compare(t, a, op, b) {
    if (op === '==' || op === '!=') return (op === '!=' ? '!' : '') + equal(t,a,b);
    return t === STR ? `(m_cmp(${a}, ${b}) ${op} 0)` : `(${a} ${op} ${b})`;
  }
  function hash(t, x) {
    if (scalar(t)) return `m_mix(m_seed ^ (uint64_t)(${x}))`;
    if (t === STR) return `m_hash_str(${x})`;
    const c = ct(t);
    const id = helper('hash_'+c, id => `uint64_t ${id}(const ${c} *x)`, () => {
      line(`uint64_t h = m_seed${t.k === 'enum' ? ' ^ (uint64_t)x->tag' : ''};`);
      variants(t, '*x', (v,i) => v.fields.forEach((f,j) => {
        line(`h = m_mix(h ^ ${hash(f.t, access(i == null ? '*x' : tag('*x',i), f,j))});`);
      }));
      line('return h;');
    });
    return `${id}(&${x})`;
  }
  function lookup(t) {
    const c = ct(t);
    return helper('lookup_'+c, id => `int64_t ${id}(const ${c} *m, const ${ct(t.from)} *key, uint64_t hash)`, () => {
      line('if (!m->len) return -1;');
      line('uint64_t mask = (uint64_t)m->cap * 2 - 1;');
      block('for (uint64_t h = hash; ; ++h)', () => {
        line('int64_t i = m->table[h & mask] - 1;');
        line(`if (i < 0 || (m->ptr[i].hash == hash && ${equal(t.from,'m->ptr[i].key','*key')})) return i;`);
      });
    });
  }
  function rebuild(t) {
    const c = ct(t);
    return helper('rebuild_'+c, id => `void ${id}(${c} *m)`, () => {
      line('if (!m->cap) return;');
      line('memset(m->table, 0, (size_t)m->cap * 2 * sizeof(int64_t));');
      each('*m', () => line('m->table[m_probe(m->table, m->cap, m->ptr[i].hash)] = i+1;'));
    });
  }
  function put(t) {
    const c = ct(t);
    return helper('put_'+c, id => `void ${id}(${c} *restrict m, ${ct(t.from)} key, ${ct(t.to)} val, MAt at)`, () => {
      line(`uint64_t h = ${hash(t.from,'key')};`);
      line(`int64_t i = ${lookup(t)}(m, &key, h);`);
      block('if (i >= 0)', () => {
        drop(t.from, 'key');
        drop(t.to, 'm->ptr[i].val');
        line('m->ptr[i].val = val;');
        line('return;');
      });
      line(`${insert(t)}(m, key, val, h, at);`);
    });
  }
  function insert(t) {
    const c = ct(t);
    return helper('insert_'+c, id => `void ${id}(${c} *restrict m, ${ct(t.from)} key, ${ct(t.to)} val, uint64_t h, MAt at)`, () => {
      block('if (M_RARE(m->len == m->cap))', () => {
        line('m->cap = m_capacity(m->cap, m->len+1, at);');
        line('m->ptr = m_alloc(m->ptr, m->cap, sizeof *m->ptr, at);');
        line('m->table = m_alloc(m->table, m->cap, 2 * sizeof(int64_t), at);');
        line(`${rebuild(t)}(m);`);
      });
      line(`m->ptr[m->len] = (struct E${c}){key, val, h};`);
      line('m->table[m_probe(m->table, m->cap, h)] = ++m->len;');
    });
  }
  function reserveList(t, x, n, loc) {
    const c = ct(t);
    const id = helper('reserve_'+c, id => `void ${id}(${c} *restrict x, int64_t n, MAt at)`, () => {
      line('if (M_RARE(n < 0)) M_TRAP("negative size", at);');
      block('if (M_RARE(n > x->cap))', () => {
        line('x->cap = m_capacity(x->cap, n, at);');
        line('x->ptr = m_alloc(x->ptr, x->cap, sizeof *x->ptr, at);');
      });
    });
    line(`${id}(&${x}, ${n}, ${loc});`);
  }
  const readArg = (t, x) => small(t) ? x : '&'+x;
  function sort(t, cmp) {
    const c = ct(t), v = ct(t.of);
    const less = (a,b) => cmp ? `less(${readArg(t.of,a)}, ${readArg(t.of,b)})` : compare(t.of,a,'<',b);
    const extra = cmp ? `, ${ct(cmp)} less` : '';
    const merge = helper((cmp ? 'merge_by_' : 'merge_')+c,
      id => `void ${id}(${v} *restrict p, ${v} *restrict buf, int64_t n${extra})`, () => {
        block('if (n <= 16)', () => {
          block('for (int64_t i = 1; i < n; ++i)', () => {
            line(`${v} x = p[i];`);
            line('int64_t j = i;');
            block(`while (j && ${less('x','p[j-1]')})`, () => line('p[j] = p[j-1]; --j;'));
            line('p[j] = x;');
          });
          line('return;');
        });
        line('int64_t mid = n/2;');
        const args = cmp ? ', less' : '';
        line(`${merge}(p, buf, mid${args});`);
        line(`${merge}(p+mid, buf, n-mid${args});`);
        line(`if (!${less('p[mid]','p[mid-1]')}) return;`);
        line('int64_t i = 0, j = mid;');
        block('for (int64_t k = 0; k < n; ++k)', () => {
          line(`if (i == mid || (j < n && ${less('p[j]','p[i]')})) buf[k] = p[j++];`);
          line('else buf[k] = p[i++];');
        });
        line('memcpy(p, buf, (size_t)n * sizeof *p);');
      });
    return helper((cmp ? 'sort_by_' : 'sort_')+c, id => `void ${id}(${c} *x${extra}, MAt at)`, () => {
      block('for (int64_t i = 1; i < x->len; ++i)', () => {
        block(`if (${less('x->ptr[i]','x->ptr[i-1]')})`, () => {
          line(`${v} *buf = x->len <= 16 ? NULL : m_alloc(NULL, x->len, sizeof *buf, at);`);
          line(`${merge}(x->ptr, buf, x->len${cmp ? ', less' : ''});`);
          line('m_free(buf); return;');
        });
      });
    });
  }

  function simpleText(t, x) {
    if (t === STR) return x;
    if (t === BOOL) return `(${x} ? M_STR("true") : M_STR("false"))`;
    if (t === UNIT) return str('()');
    if (t.k === 'fn') return str('fn');
    if (t.k !== 'num') return null;
    const buf = tmp();
    line(`char ${buf}[64];`);
    return t.int ? `m_digits(${buf}, (uint64_t)(${x}), ${t.signed ? `(${x} < 0)` : 'false'})`
      : `m_float(${buf}, ${x}, ${t.bits === 32})`;
  }
  function show(t, x, out, loc, nested = false) {
    const s = simpleText(t, x);
    if (s) return line(`${nested && t === STR ? 'm_quote' : 'm_append'}(${out}, ${s}, ${loc});`);
    const c = ct(t);
    const id = helper('show_'+c, id => `void ${id}(MStr *out, const ${c} *x, MAt at)`, () => {
      const add = s => line(`m_append(out, ${str(s)}, at);`);
      const sub = (t,x) => show(t,x,'out','at',true);
      if (t.text != null) {
        line(`MStr s = ${functions.get(t.text).c}(${readArg(t,'*x')});`);
        line('m_append(out, s, at); m_str_free(&s);');
      } else if (t.k === 'opt') {
        block('if (x->some)', () => sub(t.of,'x->value'));
        block('else', () => add('none'));
      } else if (t.k === 'list' || t.k === 'map') {
        add('[');
        if (t.k === 'map') block('if (!x->len)', () => add(':'));
        each('*x', () => {
          block('if (i)', () => add(', '));
          if (t.of) sub(t.of,'x->ptr[i]');
          else { sub(t.from,'x->ptr[i].key'); add(': '); sub(t.to,'x->ptr[i].val'); }
        });
        add(']');
      } else variants(t, '*x', (v,i) => {
        add((i == null ? v.name.split('[')[0].split('.').at(-1) : v.name) + (v.fields.length || i == null ? '(' : ''));
        v.fields.forEach((f,j) => {
          add((j ? ', ' : '') + f.name + ': ');
          sub(f.t, access(i == null ? '*x' : tag('*x',i), f,j));
        });
        if (v.fields.length || i == null) add(')');
      });
    });
    line(`${id}(${out}, &${x}, ${loc});`);
  }
  function output(t, x, loc, stream = 'stdout', newline = true) {
    const s = simpleText(t,x);
    if (s) return line(`m_out(${stream}, ${s}, ${newline});`);
    const buf = declare('MStr','{0}');
    show(t,x,'&'+buf,loc);
    line(`m_out(${stream}, ${buf}, ${newline});`);
    drop(STR,buf);
  }

  function math(t, op, a, b, loc) {
    const c = ct(t), cast = x => `((${c})(${x}))`;
    if (t === STR) return `m_cat(${a}, ${b}, ${loc})`;
    if (!t.int) return op === '%' ? `fmod${t.bits === 32 ? 'f' : ''}(${a}, ${b})` : cast(`${a} ${op} ${b}`);
    const checked = { '+':'add', '-':'sub', '*':'mul' }[op];
    if (checked) {
      const x = tmp();
      line(`${c} ${x};`);
      line(`if (M_RARE(__builtin_${checked}_overflow(${a}, ${b}, &${x}))) m_overflow(${loc});`);
      return x;
    }
    if (op === '/' || op === '%') {
      line(`if (M_RARE(!${b})) M_TRAP("division by zero", ${loc});`);
      if (t.signed) line(`if (M_RARE(${b} == -1 && ${a} == INT${t.bits}_MIN)) m_overflow(${loc});`);
    }
    if (op === '<<' || op === '>>') {
      line(`if (M_RARE((uint64_t)${b} >= ${t.bits})) M_TRAP("shift out of range", ${loc});`);
      if (op === '<<') return cast(`(uint64_t)${a} << ${b}`);
    }
    if (op.length === 2 && op.endsWith('%')) return cast(`(uint64_t)${a} ${op[0]} (uint64_t)${b}`);
    return cast(`${a} ${op} ${b}`);
  }
  function convert(n) {
    const { t, of, wrap } = n, a = expr(of).x, loc = at(n), c = ct(t);
    if (t.int && of.t.int && !wrap) {
      const x = tmp();
      line(`${c} ${x};`);
      line(`if (M_RARE(__builtin_add_overflow(${a}, 0, &${x}))) M_TRAP("conversion out of range", ${loc});`);
      return x;
    }
    if (t.int && !of.t.int) {
      const v = declare('double', `trunc((double)${a})`);
      const top = `0x1p${t.bits - Number(t.signed)}`;
      line(`if (M_RARE(!(${v} >= ${t.signed ? '-'+top : '0'} && ${v} < ${top}))) M_TRAP("conversion out of range", ${loc});`);
      return `(${c})${v}`;
    }
    if (!t.int && t.bits === 32 && !of.t.int && of.t.bits === 64)
      line(`if (M_RARE(isfinite(${a}) && fabs(${a}) > FLT_MAX)) M_TRAP("conversion out of range", ${loc});`);
    return `(${c})${a}`;
  }

  // An expression owns its fresh result until an enclosing operation accepts it.
  // A later operand can leave early, so transfers happen only after all operands.
  function track(t, x, flag = null, local = null) {
    const v = { t,x };
    if (!plain(t)) {
      v.owner = { t, x, flag, local, active:true };
      owners.push(v.owner);
    }
    return v;
  }
  const fresh = (t, init = '{0}') => track(t, declare(ct(t), init));
  function give(v) {
    if (v.owner) v.owner.active = false;
    return v.x;
  }
  function release(o) {
    if (!o?.active) return;
    if (o.flag) block(`if (${o.flag})`, () => drop(o.t,o.x));
    else drop(o.t,o.x);
  }
  function unwind(mark) {
    for (let i = owners.length-1; i >= mark; i--) release(owners[i]);
  }
  function end(mark) {
    unwind(mark);
    owners.length = mark;
  }
  function scope(body) {
    const mark = owners.length;
    body();
    end(mark);
  }
  function localValue(l) {
    const key = name(l);
    if (captures && !captures.inner.has(key)) {
      captures.refs.set(key,l);
      return `(*ctx->${key})`;
    }
    return indirect(l) ? `(*${key})` : key;
  }
  function localOwner(l) {
    if (captures?.refs.has(name(l)) && l.taken) return { flag:`(*ctx->live_${name(l)})`, active:true, t:l.t, x:localValue(l) };
    return owners.find(o => o.local === name(l));
  }
  function own(l, live = true) {
    if (l.mode !== 'own' || plain(l.t)) return;
    const flag = l.taken || !live ? declare('bool', live) : null;
    track(l.t,name(l),flag,name(l));
  }
  function bind(l, x) {
    const pointer = indirect(l);
    const decl = pointer ? `${l.mode === 'viewmut' ? '' : 'const '}${ct(l.t)} *` : ct(l.t);
    line(`${decl} ${name(l)} = ${pointer ? '&' : ''}${x};`);
    own(l);
  }
  function move(n) {
    const v = fresh(n.t, place(n.of));
    let part = n.of;
    while (part.e === 'field') {
      const parent = place(part.of);
      part.of.t.fields.forEach((f,i) => takeField(parent,f,i,i === part.i));
      part = part.of;
    }
    const o = localOwner(part.local);
    if (o?.flag) line(`${o.flag} = false;`);
    return v;
  }
  function findMap(t, x, key) {
    // Let C reuse a probe across has(k) followed by an update of the same key.
    const c = ct(t);
    const find = helper('find_'+c, id => `__attribute__((pure)) int64_t ${id}(const ${c} *m, const ${ct(t.from)} *key)`, () => {
      line(`return ${lookup(t)}(m, key, ${hash(t.from,'*key')});`);
    });
    return declare('int64_t',`${find}(&${x}, &${key})`);
  }
  function place(n, write = false) {
    if (n.e === 'local') return localValue(n.local);
    const a = expr(n.of, true).x, t = n.of.t;
    if (n.e === 'field') {
      const f = t.fields[n.i], p = field(a,f,n.i);
      if (!write || !optionalBox(f)) return access(a,f,n.i);
      block(`if (!${p})`, () => {
        line(`${p} = m_alloc(NULL, 1, sizeof *${p}, ${at(n)});`);
        line(`*${p} = (${ct(f.t)}){0};`);
      });
      return `(*${p})`;
    }
    const i = expr(n.at).x;
    if (t.k === 'map') {
      const j = findMap(t,a,i);
      line(`if (M_RARE(${j} < 0)) M_TRAP("missing map key", ${at(n)});`);
      return `(${a}).ptr[${j}].val`;
    }
    const j = index(t,a,i,at(n));
    return `(${a}).ptr[${j}]`;
  }
  function index(t, x, i, loc) {
    return declare('int64_t', `m_index(${i}, (${x}).len, "${t === STR ? 'a string' : 'a list'}", ${loc})`);
  }

  function listCall(n, values) {
    const [x,a,b] = values.map(v => v.x), t = values[0].t, loc = at(n);
    const len = `(${x}).len`, p = `(${x}).ptr`;
    const option = (cond, value) => {
      const r = declare(ct(n.t),'{0}');
      block(`if (${cond})`, () => line(`${r}.some = true; ${r}.value = ${value};`));
      return r;
    };
    switch (n.name) {
      case 'List.filled': {
        const r = declare(ct(n.t),'{0}');
        reserveList(n.t,r,x,loc);
        block(`while (${r}.len < ${x})`, () => line(`${r}.ptr[${r}.len++] = ${copy(n.t.of,a,loc)};`));
        return r;
      }
      case 'List.reserve': reserveList(t,x,a,loc); break;
      case 'List.push': case 'List.insert': {
        const insert = n.name === 'List.insert';
        if (insert) line(`if (M_RARE((uint64_t)${a} > (uint64_t)${len})) m_bad_index(${a}, ${len}, "a list", ${loc});`);
        reserveList(t,x,`${len}+1`,loc);
        if (insert) line(`memmove(${p}+${a}+1, ${p}+${a}, (size_t)(${len}-${a}) * sizeof *${p});`);
        line(`${p}[${insert ? a : len}] = ${give(values.at(-1))}; ++${len};`);
        break;
      }
      case 'List.pop': return option(len, `${p}[--${len}]`);
      case 'List.remove': {
        const i = index(t,x,a,loc), r = declare(ct(t.of),`${p}[${i}]`);
        line(`--${len}; memmove(${p}+${i}, ${p}+${i}+1, (size_t)(${len}-${i}) * sizeof *${p});`);
        return r;
      }
      case 'List.first': return option(len,`${p}[0]`);
      case 'List.last': return option(len,`${p}[${len}-1]`);
      case 'List.get': return option(`(uint64_t)${a} < (uint64_t)${len}`,`${p}[${a}]`);
      case 'List.swap': case 'List.reverse': {
        function swap(i,j) {
          const r = declare(ct(t.of),`${p}[${i}]`);
          line(`${p}[${i}] = ${p}[${j}]; ${p}[${j}] = ${r};`);
        }
        if (n.name === 'List.swap') swap(index(t,x,a,loc), index(t,x,b,loc));
        else block(`for (int64_t i = 0; i < ${len}/2; ++i)`, () => swap('i',len+'-1-i'));
        break;
      }
      case 'List.sort': case 'List.sort_by':
        line(`${sort(t,values[1]?.t)}(&${x}${a ? ', '+a : ''}, ${loc});`);
        break;
      case 'List.contains': case 'List.find': {
        const i = declare('int64_t','0');
        line(`while (${i} < ${len} && !${equal(t.of,`${p}[${i}]`,a)}) ++${i};`);
        return n.t === BOOL ? `${i} < ${len}` : option(`${i} < ${len}`,i);
      }
      case 'List.join': return `m_join(${x}, ${a}, ${loc})`;
      case 'Map.keys': case 'Map.values': {
        const r = declare(ct(n.t),'{0}'), f = n.name === 'Map.keys' ? 'key' : 'val';
        reserveList(n.t,r,len,loc);
        each(x, () => line(`${r}.ptr[${r}.len++] = ${copy(n.t.of,`${p}[i].${f}`,loc)};`));
        return r;
      }
      case 'Map.has': case 'Map.get': case 'Map.remove': {
        const i = findMap(t,x,a);
        if (n.name === 'Map.has') return `${i} >= 0`;
        const r = option(`${i} >= 0`,`${p}[${i}].val`);
        if (n.name === 'Map.remove') block(`if (${r}.some)`, () => {
          drop(t.from,`${p}[${i}].key`);
          line(`--${len}; memmove(${p}+${i}, ${p}+${i}+1, (size_t)(${len}-${i}) * sizeof *${p});`);
          line(`${rebuild(t)}(&${x});`);
        });
        return r;
      }
      case 'List.clear': case 'Map.clear':
        drop(t,x);
        line(`${x} = (${ct(t)}){0};`);
        break;
      default: throw Error(`unknown built-in ${n.name}`);
    }
    return '0';
  }

  function fileCall(name, t, path, arg, loc) {
    const r = declare(ct(t),'{0}'), out = '&'+r+'.value';
    let call;
    switch (name) {
      case 'read_file': call = `m_file(${path}, "rb", ${out}, NULL, ${loc})`; break;
      case 'write_file': case 'append_file':
        call = `m_file(${path}, "${name === 'append_file' ? 'ab' : 'wb'}", NULL, &${arg}, ${loc})`; break;
      case 'run': call = `m_run(${path}, ${arg}, ${out}, ${loc})`; break;
      case 'list_folder': call = `m_list_folder(${path}, ${out}, ${loc})`; break;
      default: call = `m_${name}(${path}, ${loc})`;
    }
    const err = declare('int',call);
    block(`if (${err})`, () => {
      const e = r+'.error';
      line(`${r}.failed = true;`);
      line(`${e}.tag = ${err} == ENOENT ? 0 : (${err} == EACCES || ${err} == EPERM ? 1 : 2);`);
      variants(t.err,e,(v,i) => {
        storeField(tag(e,i),v.fields[0],0,copy(STR,path,loc),loc);
        if (i === 2) storeField(tag(e,i),v.fields[1],1,`m_reason(${err}, ${loc})`,loc);
      });
    });
    return r;
  }
  function builtin(n, values) {
    const { name, t } = n, loc = at(n), [x,a,b] = values.map(v => v.x);
    if (name.endsWith('.len')) return `(${x}).len`;
    if (name.endsWith('.is_empty')) return `!(${x}).len`;
    if (name.endsWith('.copy')) return copy(t,x,loc);
    if (/^(List|Map)\./.test(name)) return listCall(n,values);
    switch (name) {
      case 'print': case 'print_err': case 'write':
        output(values[0].t,x,loc,name === 'print_err' ? 'stderr' : 'stdout',name !== 'write'); break;
      case 'trap': line(`m_trap(${x}, ${loc});`); break;
      case 'exit': line(`exit((int)${x});`); break;
      case 'clock': return 'm_clock()';
      case 'args': return `m_args(${loc})`;
      case 'is_file': return `m_is_file(${x}, ${loc})`;
      case 'read_file': case 'write_file': case 'append_file': case 'list_folder':
      case 'make_folder': case 'remove_file': case 'run': return fileCall(name,t,x,a,loc);
      case 'env': {
        const r = declare(ct(t),'{0}');
        line(`${r}.some = m_env(${x}, &${r}.value, ${loc});`);
        return r;
      }
      case 'read_all': return `m_read_all(stdin, ${loc})`;
      case 'read_line': {
        const r = declare(ct(t),'{0}');
        line(`${r}.some = m_read_line(&${r}.value, ${loc});`);
        return r;
      }
      case 'min': case 'max': return `(${x} ${name === 'min' ? '<' : '>'} ${a} ? ${x} : ${a})`;
      case 'abs':
        if (!t.int) return `fabs${t.bits === 32 ? 'f' : ''}(${x})`;
        if (!t.signed) return x;
        line(`if (M_RARE(${x} == INT${t.bits}_MIN)) m_overflow(${loc});`);
        return `(${x} < 0 ? -${x} : ${x})`;
      case 'Str.contains': return `m_find(${x}, ${a}) >= 0`;
      case 'Str.starts_with': case 'Str.ends_with': {
        const m = `(${x}).len`, k = `(${a}).len`;
        const slice = name === 'Str.starts_with' ? `0, ${k}` : `${m}-${k}, ${m}`;
        return `${k} <= ${m} && m_same(m_sub(${x}, ${slice}), ${a})`;
      }
      case 'Str.find': {
        const i = declare('int64_t',`m_find(${x}, ${a})`);
        return `(${ct(t)}){${i} >= 0, ${i}}`;
      }
      case 'Str.trim': return `m_trim(${x})`;
      case 'Str.split': return `m_split(${x}, ${a}, false, ${loc})`;
      case 'Str.lines': return `m_split(${x}, M_STR("\\n"), true, ${loc})`;
      case 'Str.upper': case 'Str.lower': return `m_case(${x}, ${name === 'Str.upper'}, ${loc})`;
      case 'Str.repeat': return `m_repeat(${x}, ${a}, ${loc})`;
      case 'Str.replace': return `m_replace(${x}, ${a}, ${b}, ${loc})`;
      case 'Str.to_int': case 'Str.to_float': {
        const r = declare(ct(t),'{0}');
        const dest = name === 'Str.to_int' ? `&${r}.value, NULL` : `NULL, &${r}.value`;
        line(`${r}.some = m_number(${x}, ${dest}, ${loc});`);
        return r;
      }
      case 'Str.push': line(`m_append(&${x}, ${a}, ${loc});`); break;
      case 'Str.push_byte': line(`m_byte(&${x}, ${a}, ${loc});`); break;
      case 'Str.push_char': line(`m_push_char(&${x}, ${a}, ${loc});`); break;
      case 'Str.reserve': line(`m_reserve(&${x}, ${a}, ${loc});`); break;
      case 'Str.clear': line(`(${x}).len = 0;`); break;
      default: return `${name === 'ln' ? 'log' : name}${t.bits === 32 ? 'f' : ''}(${[x,a].filter(Boolean).join(', ')})`;
    }
    return '0';
  }
  const externs = new Map();
  function external(n, values) {
    const type = t => t === UNIT ? 'void' : t === STR ? 'const char *' : ct(t);
    const params = values.map(v => type(v.t)).join(', ') || 'void';
    externs.set(n.name,`extern ${type(n.t)} ${n.name}(${params});`);
    const buffers = [];
    const args = values.map(v => {
      if (v.t !== STR) return v.x;
      line(`if (M_RARE((${v.x}).len && memchr((${v.x}).ptr, 0, (size_t)(${v.x}).len))) M_TRAP("zero byte in C string", ${at(n)});`);
      const p = declare('char *',`m_cstr(${v.x}, ${at(n)})`);
      buffers.push(p);
      return p;
    });
    const call = `${n.name}(${args.join(', ')})`;
    let r = '0';
    if (n.t === UNIT) line(call+';');
    else r = declare(ct(n.t),call);
    for (const p of buffers) line(`m_free(${p});`);
    return r;
  }
  function call(n, view = false) {
    const mark = owners.length;
    const target = n.e === 'callptr' ? expr(n.of).x : functions.get(n.fn)?.c;
    const values = n.args.map(a => expr(a.value, a.mode === 'mut' ? 'mut' : false));
    let init;
    if (n.e === 'built') init = builtin(n,values);
    else if (n.e === 'extern') init = external(n,values);
    else {
      const args = values.map((v,i) => {
        const mode = n.args[i].mode;
        if (mode === 'mut') return '&'+v.x;
        if (mode === 'take' || mode === 'own') give(v);
        return readArg(v.t,v.x);
      });
      init = `${target}(${args.join(', ')})`;
    }
    const x = declare(ct(n.t),init);
    if (view) return { x,t:n.t };
    end(mark);
    return track(n.t,x);
  }

  function unwrap(n) {
    const v = expr(n.of), x = `(${v.x})`, t = n.t;
    const ok = v.t.k === 'res' ? `!${x}.failed` : `${x}.some`;
    if (n.e === 'try') {
      block(`if (${x}.failed)`, () => {
        const err = declare(ct(v.t.err), x+'.error');
        finish(err,true,v.owner);
      });
      give(v);
      return fresh(t, x+'.value');
    }
    const r = declare(ct(t),'{0}'), flag = plain(t) ? null : declare('bool','false');
    const before = lines.length, keep = [];
    block(`if (${ok})`, () => {
      line(`${r} = ${x}.value;`);
      if (flag && v.owner) line(`${flag} = ${v.owner.flag ?? 'true'};`);
    });
    give(v);
    block('else', () => scope(() => {
      if (n.err) bind(n.err,x+'.error');
      if (v.t.k === 'res' && n.err?.mode !== 'own') track(v.t.err,x+'.error');
      statements(n.body);
      if (n.value) {
        const mark = owners.length;
        const b = expr(n.value);
        line(`${r} = ${give(b)};`);
        if (flag && b.owner) line(`${flag} = ${b.owner.flag ?? 'true'};`);
        // A view chosen here can outlive the C block that made its parent.
        if (flag) for (const o of owners.slice(mark)) {
          if (!o.active) continue;
          const x = tmp(), live = tmp();
          keep.push({ ...o,x,flag:live });
          line(`${x} = ${o.x}; ${live} = ${o.flag ?? 'true'};`);
          o.active = false;
        }
      }
    }));
    for (const o of keep) {
      lines.splice(before,0,'    '.repeat(indent)+`${ct(o.t)} ${o.x} = {0}; bool ${o.flag} = false;`);
      owners.push(o);
    }
    return track(t,r,flag);
  }
  function expr(n, ref = false) {
    const { t,e } = n, loc = at(n);
    switch (e) {
      case 'unit': case 'none': return fresh(t);
      case 'str': return fresh(t,str(n.value));
      case 'bool': return fresh(t,n.value ? 'true' : 'false');
      case 'int': return fresh(t,`(${ct(t)})UINT64_C(${BigInt.asUintN(64, BigInt(n.value))})`);
      case 'float': {
        const v = n.value;
        return fresh(t,Number.isNaN(v) ? 'NAN' : !Number.isFinite(v) ? (v < 0 ? '-INFINITY' : 'INFINITY') : Object.is(v,-0) ? '-0.0' : Number.isInteger(v) && Math.abs(v)<1e21 ? v+'.0' : String(v));
      }
      case 'local': case 'field': case 'index': {
        const x = place(n,ref === 'mut');
        return ref || !plain(t) ? { t,x } : fresh(t,x);
      }
      case 'slice': {
        const a = expr(n.of,true).x, len = `(${a}).len`;
        const lo = n.from ? expr(n.from).x : '0';
        const hi = n.to ? expr(n.to).x : len;
        line(`m_slice(${lo}, ${hi}, ${len}, ${loc});`);
        const x = declare(ct(t),`{(${lo}) ? (${a}).ptr + ${lo} : (${a}).ptr, ${hi}-${lo}, 0}`);
        return { x,t };
      }
      case 'view': return call(n.of,true);
      case 'copy': return fresh(t,copy(t,expr(n.of).x,loc));
      case 'move': return move(n);
      case 'conv': return fresh(t,convert(n));
      case 'and': case 'or': {
        const x = declare('bool',expr(n.l).x);
        block(`if (${e === 'and' ? '' : '!'}${x})`, () => scope(() => line(`${x} = ${expr(n.r).x};`)));
        return { x,t };
      }
      case 'un': {
        const a = expr(n.of).x;
        return fresh(t,n.op === '-' && t.int ? math(t,'-','0',a,loc) : `(${ct(t)})(${n.op === 'not' ? '!' : n.op}${a})`);
      }
      case 'bin': {
        const a = expr(n.l).x, b = expr(n.r).x;
        return fresh(t,t === BOOL ? compare(n.l.t,a,n.op,b) : math(t,n.op,a,b,loc));
      }
      case 'call': case 'callptr': case 'built': case 'extern': return call(n);
      case 'fnref': return fresh(t,functions.get(n.fn).c);
      case 'some': {
        const v = expr(n.of);
        const x = declare(ct(t),`{true, ${give(v)}}`);
        return !plain(t) && !v.owner ? { t,x } : track(t,x,v.owner?.flag);
      }
      case 'make': case 'variant': {
        const values = n.fields.map(f => expr(f)), r = fresh(t);
        if (e === 'variant') line(`${r.x}.tag = ${n.i};`);
        const fs = e === 'variant' ? t.variants[n.i].fields : t.fields;
        fs.forEach((f,i) => storeField(e === 'variant' ? tag(r.x,n.i) : r.x,f,i,give(values[i]),loc));
        return r;
      }
      case 'list': case 'maplit': {
        const r = fresh(t);
        if (e === 'list') reserveList(t,r.x,n.items.length,loc);
        for (const item of n.items) {
          if (e === 'list') line(`${r.x}.ptr[${r.x}.len++] = ${give(expr(item))};`);
          else {
            const k = expr(item[0]), v = expr(item[1]);
            line(`${put(t)}(&${r.x}, ${give(k)}, ${give(v)}, ${loc});`);
          }
        }
        return r;
      }
      case 'try': case 'else': return unwrap(n);
      case 'do': {
        const x = name(n.local), r = declare(ct(t),'{0}');
        block('', () => {
          const mark = owners.length;
          line(`${ct(t)} ${x} = {0};`);
          own(n.local,false);
          scope(() => statements(n.body));
          line(`${r} = ${x};`);
          owners.length = mark;
        });
        return track(t,r);
      }
      case 'text': {
        const r = fresh(t);
        for (const part of n.parts) {
          if (typeof part === 'string') line(`m_append(&${r.x}, ${str(part)}, ${loc});`);
          else scope(() => show(part.t,expr(part).x,'&'+r.x,loc));
        }
        return r;
      }
      default: throw Error(`unknown expression ${e}`);
    }
  }

  function finish(x, failure = false, skip = null) {
    const value = current.err ? `(${ct(result(current))}){.${failure ? 'failed = true, .error' : 'value'} = ${x}}` : x;
    const r = declare(ct(result(current)),value);
    for (let i = owners.length-1; i >= 0; i--) if (owners[i] !== skip) release(owners[i]);
    line(`return ${r};`);
  }
  // Reuse the probe in m[k] = (m.get(k) else initial) + step. Even a
  // single intervening call could change the key or resize the map.
  function updateMap(p, value, loc) {
    const simple = v => v && ['int','float','local'].includes(v.e);
    const same = (a,b) => a.e === 'local' && b.e === 'local' && a.local.id === b.local.id;
    if (value.e !== 'bin' || value.t.k !== 'num' || !simple(value.r)) return false;
    const left = value.l;
    if (left.e !== 'else' || left.body.length || !simple(left.value) || left.of.e !== 'view') return false;
    const get = left.of.of, key = p.at.e === 'copy' ? p.at.of : p.at;
    if (get.name !== 'Map.get' || !same(p.of,get.args[0].value) || !same(key,get.args[1].value)) return false;
    const m = expr(p.of,true), k = expr(key,true), t = m.t;
    const h = declare('uint64_t',hash(t.from,k.x));
    const i = declare('int64_t',`${lookup(t)}(&${m.x}, &${k.x}, ${h})`);
    const slot = `(${m.x}).ptr[${i}].val`;
    const a = declare(ct(value.t),`${i} >= 0 ? ${slot} : ${expr(left.value).x}`);
    const result = declare(ct(value.t),math(value.t,value.op,a,expr(value.r).x,at(value)));
    block(`if (${i} >= 0)`, () => line(`${slot} = ${result};`));
    block('else', () => scope(() => {
      const owned = give(expr(p.at));
      line(`${insert(t)}(&${m.x}, ${owned}, ${result}, ${h}, ${loc});`);
    }));
    return true;
  }
  function assign(n) {
    const p = n.place, loc = at(n);
    if (!n.op && p.e === 'index' && p.of.t.k === 'map') {
      if (updateMap(p,n.value,loc)) return;
      const v = expr(n.value), m = expr(p.of,true), k = expr(p.at);
      line(`${put(m.t)}(&${m.x}, ${give(k)}, ${give(v)}, ${loc});`);
      return;
    }
    const v = expr(n.value), x = place(p,true);
    if (n.op) {
      if (p.t === STR) line(`m_extend(&${x}, ${v.x}, ${loc});`);
      else line(`${x} = ${math(p.t,n.op.replace(/=$/,''),x,v.x,loc)};`);
      return;
    }
    const o = p.e === 'local' && localOwner(p.local);
    if (o) release(o);
    else drop(p.t,x);
    line(`${x} = ${give(v)};`);
    if (o?.flag) line(`${o.flag} = true;`);
  }
  function loop(head, n, setup = () => {}) {
    loops.push(owners.length);
    block(head, () => scope(() => { setup(); statements(n.body); }));
    loops.pop();
  }
  function iterate(n) {
    const v = expr(n.over,true), x = `(${v.x})`, i = tmp();
    loop(`for (int64_t ${i} = 0; ${i} < ${x}.len; ++${i})`, n, () => {
      const item = `${x}.ptr[${i}]`;
      if (n.key) {
        bind(n.key,item+'.key');
        if (n.val) bind(n.val,item+'.val');
      } else {
        if (n.index) bind(n.index,i);
        bind(n.local,item);
      }
    });
  }
  function range(n) {
    const a = expr(n.from).x, b = expr(n.to).x, i = name(n.local);
    const start = `${ct(n.local.t)} ${i} = ${a}`;
    if (!n.closed) return loop(`for (${start}; ${i} < ${b}; ++${i})`,n);
    // Stop at MAX without ever computing MAX + 1, including on continue.
    const more = declare('bool',`${a} <= ${b}`);
    loop(`for (${start}; ${more}; ${more} = ${i} != ${b}, ${i} += ${more})`,n);
  }
  function condition(cond) {
    const mark = owners.length;
    const x = declare('bool',expr(cond).x);
    end(mark);
    return x;
  }
  function testPattern(v, pat) {
    const x = `(${v.x})`;
    if (pat.any) return 'true';
    if (pat.none) return '!'+x+'.some';
    if (pat.some) return x+'.some';
    if (pat.variant != null) return `${x}.tag == ${pat.variant}`;
    if (pat.lit) return equal(v.t,x,expr(pat.lit).x);
    return `(${compare(v.t,x,'>=',expr(pat.from).x)} && ${compare(v.t,x,pat.closed ? '<=' : '<',expr(pat.to).x)})`;
  }
  function match(n) {
    const v = expr(n.on,true), x = `(${v.x})`;
    if (n.take) give(v);
    const matched = declare('bool','false');
    for (const arm of n.arms) {
      const cond = arm.tests.map(p => testPattern(v,p)).join(' || ') || 'true';
      block(`if (!${matched} && (${cond}))`, () => scope(() => {
        line(`${matched} = true;`);
        const i = arm.tests[0]?.variant, variant = v.t.variants?.[i];
        const binds = arm.binds ?? [];
        if (n.take && !binds.length) drop(v.t,x);
        else if (variant) {
          const obj = tag(x,i);
          variant.fields.forEach((f,j) => {
            const l = binds.find(b => b.field === j)?.local;
            if (l) bind(l,access(obj,f,j));
            if (n.take) takeField(obj,f,j,l);
          });
        } else if (binds.length) {
          bind(binds[0].local,v.t.k === 'opt' && !arm.tests[0]?.any ? x+'.value' : x);
        }
        statements(arm.body);
      }));
    }
  }
  function assertion(n) {
    let a,b;
    const equality = n.cond.e === 'bin' && n.cond.op === '==';
    let cond;
    if (equality) {
      a = expr(n.l ?? n.cond.l);
      b = expr(n.r ?? n.cond.r);
      cond = equal(a.t,a.x,b.x);
    } else cond = expr(n.cond).x;
    block(`if (M_RARE(!(${cond})))`, () => {
      const msg = declare('MStr','{0}'), loc = at(n);
      line(`m_append(&${msg}, ${str('assertion failed: '+n.text)}, ${loc});`);
      if (equality) {
        line(`m_append(&${msg}, M_STR("\\n  left: "), ${loc});`);
        show(a.t,a.x,'&'+msg,loc);
        line(`m_append(&${msg}, M_STR("\\n  right: "), ${loc});`);
        show(b.t,b.x,'&'+msg,loc);
      }
      line(`m_trap(${msg}, ${loc});`);
    });
  }

  // Capture addresses, so argument evaluation (including moves) runs on its worker.
  const contexts = [];
  let captures = null;
  function worker(part) {
    const { call, local } = part, id = tmp(), type = 'Work_'+id;
    const outer = { lines,indent,owners,loops,captures };
    const refs = new Map(), inner = new Set();
    function declared(n) {
      if (!n || typeof n !== 'object' || n.key && typeof n.key === 'string') return;
      if (n.local && n.e !== 'local') inner.add(name(n.local));
      for (const [key,v] of Object.entries(n)) {
        if (['t','T','local'].includes(key)) continue;
        if (v?.mode && v.id != null) inner.add(name(v));
        else declared(v);
      }
    }
    declared(call);
    captures = { refs,inner,outer };
    owners = [];
    loops = [];
    define(`static void *work_${id}(void *arg)`, () => {
      line(`${type} *ctx = arg;`);
      line('m_stack_init(false);');
      const v = expr(call);
      if (local) line(`ctx->result = ${give(v)};`);
      end(0);
      line('return NULL;');
    });
    ({ lines,indent,owners,loops,captures } = outer);
    const fields = [`${ct(call.t)} result;`], init = [];
    for (const [key,l] of refs) {
      const read = l.mode === 'read' || l.mode === 'view';
      fields.push(`${read ? 'const ' : ''}${ct(l.t)} *${key};`);
      init.push(`.${key} = &${localValue(l)}`);
      const flag = localOwner(l)?.flag;
      if (flag) {
        fields.push(`bool *live_${key};`);
        init.push(`.live_${key} = &${flag}`);
      }
    }
    contexts.push(`typedef struct { ${fields.join(' ')} } ${type};`);
    line(`${type} ${id} = {${init.join(', ') || '0'}};`);
    return id;
  }
  function together(n) {
    const ids = n.parts.map((part,i) => {
      if (i === n.parts.length-1) return null;
      const id = worker(part);
      line(`pthread_t thread_${id};`);
      line(`if (pthread_create(&thread_${id}, NULL, work_${id}, &${id})) M_TRAP("cannot start thread", ${at(n)});`);
      return id;
    });
    for (const [i,part] of n.parts.entries()) {
      if (!ids[i]) {
        const v = expr(part.call);
        if (part.local) line(`${ct(v.t)} ${name(part.local)} = ${give(v)};`);
      }
    }
    ids.forEach((id,i) => {
      if (!id) return;
      line(`if (pthread_join(thread_${id}, NULL)) M_TRAP("cannot join thread", ${at(n)});`);
      const l = n.parts[i].local;
      if (l) line(`${ct(l.t)} ${name(l)} = ${id}.result;`);
    });
  }
  function statement(n) {
    const k = n.k ?? n.s;
    const mark = owners.length;
    switch (k) {
      case 'let': line(`${ct(n.local.t)} ${name(n.local)} = ${give(expr(n.value))};`); break;
      case 'set': case 'setop': assign(n); break;
      case 'drop': expr(n.value); break;
      case 'block': block('', () => scope(() => statements(n.body))); break;
      case 'if':
        block(`if (${condition(n.cond)})`, () => scope(() => statements(n.then)));
        if (n.else?.length) block('else', () => scope(() => statements(n.else)));
        break;
      case 'iflet': {
        const f = n.of.e === 'field' && n.of.of.t.fields[n.of.i];
        let cond, value;
        if (f && optionalBox(f)) {
          const p = field(expr(n.of.of,true).x,f,n.of.i);
          cond = `${p} && ${p}->some`;
          value = `${p}->value`;
        } else {
          const v = expr(n.of,true);
          if (n.local.mode === 'own') give(v);
          cond = `(${v.x}).some`;
          value = `(${v.x}).value`;
        }
        block(`if (${cond})`, () => scope(() => {
          bind(n.local,value);
          statements(n.then);
        }));
        if (n.else?.length) block('else', () => scope(() => statements(n.else)));
        break;
      }
      case 'while': loop('for (;;)',n,() => line(`if (!${condition(n.cond)}) break;`)); break;
      case 'range': range(n); break;
      case 'each': case 'eachmap': iterate(n); break;
      case 'switch': match(n); break;
      case 'return': case 'fail': finish(n.value ? give(expr(n.value)) : '0',k === 'fail'); break;
      case 'break': case 'continue': unwind(loops.at(-1)); line(k+';'); break;
      case 'trap': line(`m_trap(${expr(n.text).x}, ${at(n)});`); break;
      case 'assert': assertion(n); break;
      case 'together': together(n); break;
      default: throw Error(`unknown statement ${k}`);
    }
    end(mark);
    if (k === 'let') own(n.local);
    if (k === 'together') for (const p of n.parts) if (p.local) own(p.local);
  }
  function statements(body) { body.forEach(statement); }

  for (const t of core.types) ct(t);
  for (const f of functions.values()) {
    current = f;
    owners = [];
    loops = [];
    const params = f.params.map(p => param(p,(indirectTake(p) ? 'arg_' : '')+name(p))).join(', ') || 'void';
    define(`static ${ct(result(f))} ${f.c}(${params})`, () => {
      for (const p of f.params) {
        if (indirectTake(p)) line(`${ct(p.t)} ${name(p)} = *arg_${name(p)};`);
        own(p);
      }
      statements(f.body);
      end(0);
      if (f.ret === UNIT) line(`return (${ct(result(f))}){0};`);
      else line(`M_TRAP("missing return", ${at(f)});`);
    });
  }
  define('int main(int argc, char **argv)', () => {
    line('m_start(argc, argv);');
    const run = test ? core.tests.map(t => t.fn) : core.main == null ? [] : [core.main];
    for (const id of run) {
      const f = functions.get(id);
      const r = declare(ct(result(f)),f.c+'()');
      if (f.err) block(`if (${r}.failed)`, () => {
        line('fflush(stdout); fputs("failed: ", stderr);');
        output(f.err,r+'.error',at(f),'stderr');
        drop(f.err,r+'.error');
        line('return m_finish(1);');
      });
      drop(f.ret,f.err ? r+'.value' : r);
    }
    line('return m_finish(0);');
  });
  for (const generate of pending.values()) generate();
  return [leaks ? '#define MAGIC_LEAKS 1\n'+runtime : runtime, ...typeDefinitions(), ...contexts,
    ...externs.values(), ...prototypes, '', ...bodies, ''].join('\n');
}
