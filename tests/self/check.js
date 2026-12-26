import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../../boot/check.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cache = join(root, '.cache/self/check_body');
const binary = join(cache, 'core_dump');
const env = { ...process.env, MAGIC_HOME: root, TMPDIR: cache, MAGIC_CACHE: cache };

function* files(dir) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file);
    if (entry.isFile() && file.endsWith('.magic')) yield file;
  }
}

function load(name, from) {
  const choices = from ? [dirname(from), join(root, 'std')].map(d => join(d, name + '.magic')) : [name];
  for (const file of choices) {
    const source = resolve(root, file);
    if (existsSync(source)) return { file, text: readFileSync(source, 'utf8') };
  }
  return null;
}

function expected(file) {
  try {
    return check(file, load, { test: true });
  } catch (e) {
    if (!e.ours) throw e;
    const { file, line, col = 1, len = 1 } = e.at;
    return { error: { at: { file, line, col, len }, message: e.message, fix: e.fix } };
  }
}

// Visit both representations in the same order. Number types before visiting
// their fields so recursive types can refer back to the same definition.
function canonical(program) {
  if (program.error) return program;
  const functions = program.fns.map((f, i) => ({
    f, id: f.id ?? i, file: program.files ? program.files[f.file] : f.file
  }));
  // A method may be scheduled before or after the function that needs it.
  functions.sort((a, b) => a.file.localeCompare(b.file) || a.f.line - b.f.line ||
    a.f.name.localeCompare(b.f.name));
  const ids = new Map(functions.map(({ id }, i) => [id, i]));
  const types = new Map(), shapes = [];
  function fn(id) {
    if (id === null) return null;
    assert.ok(ids.has(id), 'unknown function ' + id);
    return ids.get(id);
  }
  function type(t) {
    if (t === null) return null;
    const shape = program.shapes ? program.shapes[t.ty] : t;
    if (!types.has(shape)) {
      types.set(shape, shapes.length);
      shapes.push(shape);
    }
    return types.get(shape);
  }
  function definition(shape) {
    const { key, plain, ...out } = shape;
    for (const k of ['of', 'from', 'to', 'ok', 'ret', 'err']) {
      if (k in shape) out[k] = type(shape[k]);
    }
    for (const k of ['drop', 'text']) if (k in shape) out[k] = fn(shape[k]);
    const field = f => ({ ...f, t: type(f.t) });
    if (shape.params) out.params = shape.params.map(field);
    if (shape.fields) out.fields = shape.fields.map(field);
    if (shape.variants) out.variants = shape.variants.map(v => ({ ...v, fields: v.fields.map(field) }));
    return out;
  }
  function body(f) {
    const locals = new Map();
    function local(l) {
      if (!locals.has(l)) locals.set(l, locals.size);
      return { ...l, id: locals.get(l), t: type(l.t) };
    }
    function visit(x) {
      if (typeof x === 'bigint') return String(x);
      if (x === null || typeof x !== 'object') return x;
      if (Array.isArray(x)) return x.map(visit);
      if ('expr' in x) return visit(f.exprs[x.expr]);
      if ('var' in x) return local(f.locals[x.var]);
      if ('taken' in x) return local(x);
      if ('ty' in x || ('key' in x && 'k' in x && typeof x.key === 'string')) return type(x);
      const out = {};
      for (const k of Object.keys(x).sort()) {
        if (k === 'fn') out[k] = fn(x[k]);
        else if (k === 'file' && program.files) out[k] = program.files[x[k]];
        else out[k] = visit(x[k]);
      }
      return out;
    }
    const params = f.locals ? f.locals.slice(0, f.params) : f.params;
    return {
      name: f.name, file: program.files ? program.files[f.file] : f.file, line: f.line,
      params: params.map(local), ret: type(f.ret), err: type(f.err), body: visit(f.body)
    };
  }
  const order = program.types.map(type);
  const fns = functions.map(({ f }) => body(f));
  const externs = program.externs.map(e => ({
    name: e.name, params: e.params.map(p => type(p.t ?? p)), ret: type(e.ret)
  }));
  const definitions = [];
  for (const shape of shapes) definitions.push(definition(shape));
  return {
    order, definitions, fns, externs, tests: program.tests.map(t => ({ name: t.name, fn: fn(t.fn) })),
    main: fn(program.main), usesThreads: program.usesThreads
  };
}

function run(exe, args, input) {
  const result = spawnSync(exe, args, {
    cwd: root, env, input, encoding: 'utf8', timeout: 45000, maxBuffer: 64 * 1024 * 1024
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.signal);
  return result.stdout;
}

// Keep the failure report small even when checking the compiler itself.
function compare(file, got, want) {
  assert.deepEqual(got.error, want.error, file);
  if (want.error) return;
  const { fns, ...rest } = got;
  const { fns: expectedFns, ...expectedRest } = want;
  assert.deepEqual(rest, expectedRest, file);
  assert.equal(fns.length, expectedFns.length, file);
  for (const [i, f] of fns.entries()) {
    assert.deepEqual(f, expectedFns[i], file + ' in ' + f.name);
  }
}

test('both checkers agree on Core and diagnostics for every Magic file', t => {
  mkdirSync(cache, { recursive: true });
  // Optimizing the checker takes longer than running the comparison.
  const c = run(process.execPath, ['boot/magic.js', 'c', 'src/core_dump.magic']);
  run(env.CC || 'cc', ['-std=c11', '-fno-strict-aliasing', '-fwrapv', '-O0', '-pthread',
    '-x', 'c', '-', '-lm', '-o', binary], c);
  let checked = 0, rejected = 0;
  for (const dir of ['tests', 'examples', 'std', 'bench', 'src']) {
    const paths = Array.from(files(dir));
    // The compiler modules import most of the compiler again for each entry.
    const size = dir === 'src' ? 1 : 64;
    for (let i = 0; i < paths.length; i += size) {
      const batch = paths.slice(i, i + size);
      const output = run(binary, ['--batch', '--test'], batch.join('\n') + '\n');
      const lines = output.trimEnd().split('\n');
      assert.equal(lines.length, batch.length, batch[0]);
      for (const [j, file] of batch.entries()) {
        const got = canonical(JSON.parse(lines[j]));
        const want = canonical(expected(file));
        compare(file, got, want);
        if (want.error) rejected++;
        else checked++;
      }
    }
  }
  t.diagnostic(`${checked} matching programs, ${rejected} matching errors`);
});
