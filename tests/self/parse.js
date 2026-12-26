import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '../../boot/parse.js';
import { fmt } from '../../boot/fmt.js';
import { render } from '../../boot/errors.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cache = join(root, '.cache/self');
const binary = join(cache, 'parse_dump');
const env = { ...process.env, TMPDIR: cache, MAGIC_CACHE: cache };

before(() => {
  mkdirSync(cache, { recursive: true });
  const result = spawnSync(process.execPath,
    ['boot/magic.js', 'build', '--fast', 'src/parse_dump.magic', '-o', binary],
    { cwd: root, env, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
});

function* files(dir = '') {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== '.git') yield* files(path);
    if (entry.isFile() && path.endsWith('.magic')) yield path;
  }
}

function expected(s, file) {
  let tree;
  try {
    tree = parse(s, file);
  } catch (e) {
    if (!e.ours) throw e;
    const { at, message, fix } = e;
    return { error: { at, message, fix }, report: render(e, new Map([[file, s]])) };
  }
  // Represent every BigInt by its decimal digits, including small literals.
  const json = JSON.stringify(tree, (_, v) => typeof v === 'bigint' ? String(v) : v);
  return { tree: JSON.parse(json), formatted: fmt(s, file) };
}

function compare(inputs) {
  let rejected = 0;
  // Bound each batch's output even when there are thousands of small files.
  for (let i = 0; i < inputs.length; i += 64) {
    const batch = inputs.slice(i, i + 64);
    const input = batch.map(pair => JSON.stringify(pair)).join('\n') + '\n';
    const result = spawnSync(binary, ['--batch'], {
      cwd: root, input, env, timeout: 10000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8'
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, batch[0][0] + '\n' + result.stderr);
    assert.equal(result.stderr, '');
    const lines = result.stdout.trimEnd().split('\n');
    assert.equal(lines.length, batch.length);
    for (const [j, [file, s]] of batch.entries()) {
      const want = expected(s, file);
      const label = file === 'stdin' ? JSON.stringify(s.slice(0, 180)) : file;
      const got = JSON.parse(lines[j]);
      assert.deepEqual(got, want, label);
      if (want.error) rejected++;
    }
  }
  return rejected;
}

test('trees, positions, errors and exact formatting of every Magic file', t => {
  const inputs = Array.from(files(), file => [file, readFileSync(join(root, file), 'utf8')]);
  assert.ok(inputs.length > 0);
  const rejected = compare(inputs);
  t.diagnostic(inputs.length + ' files, ' + rejected + ' syntax errors');
});

test('single-file output and exit codes', () => {
  for (const s of ['fn f()=1.5 // 🍋', 'fn main() { x++ }']) {
    const want = expected(s, 'stdin');
    for (const format of [false, true]) {
      const result = spawnSync(binary, format ? ['--fmt'] : [], { input: s, env, timeout: 5000 });
      assert.ifError(result.error);
      assert.equal(result.status, want.error ? 2 : 0, result.stderr.toString());
      assert.equal(result.stderr.toString(), want.error ? want.report + '\n' : '');
      if (format) assert.deepEqual(result.stdout, Buffer.from(want.formatted ?? ''));
      else assert.deepEqual(JSON.parse(result.stdout), want.error ?? want.tree);
    }
  }
});

function* generated() {
  yield '';
  yield 'const x=1;';
  yield '///\u00a0hello\u2003\n/// 🍋\ufeff\npub fn f() {}';
  yield '// comment\r\n/// one  \r\n/// two\r\npub fn f()=() // done';
  yield 'struct Pair[A,B]{a:A b:B fn f(take self) = take self.b}';
  yield 'pub enum E{A(x:Int,y:Str) B fn g(mut self){}}';
  yield 'fn f[T](a:fn(mut T,take Str)->()!Err,b:m.X[U8]?)!Err{try g(a,b)}';
  yield 'extern fn cos(x:Float)->Float\nfn f(){wild { _ = cos(1.0) }}';
  yield 'fn f(){ together{let a=f()\n g()} }';
  yield 'fn f(){for i,mut x in xs {x+=i}\nfor _ in 0..=1 {continue}}';
  yield 'fn f(){if let v = x {} else if y {} else {}\nwhile let x=f(){ break }}';
  yield 'fn f(){assert  a  + // hi\n  b==c\nassert x== "🍋"}';
  yield 'fn f(){let x=[1,2,3,]\n // a\n .first() else 0}';
  yield 'fn f()=match take x{.A(a,_)=>a .B=>return .C | none=>fail .Missing _=>break}';
  yield 'fn f()=match n{-2..=3 | 5 | false | "a" => return 2, x=>x}';
  yield 'fn f()=if x {1} else if y {2} else {3}';
  yield 'fn f(){let x=f() else (e) { print(e)\n0 }\nif a else (b) {} }';
  yield 'const x=fn(a,b)=>a.x<b.x';
  yield 'const x= [[:], ["a":1,"b":2], [], f[fn(Int), ()](a[:])]';
  yield 'const x= [[:], ["a":1,"b":2], [], f[fn(Int), ()](a[..], a[..=3], a[1..])]';
  yield String.raw`const x="{{{if ok { "nested {user.name}" } else { "no" }}}} \u{1F34B}\n\x41"`;
  yield String.raw`const x=['a','\n','\t','\r','\0','\\','\'','\xFF',"\0","🍋{f("x")}"]`;
  for (const op of 'or and == != < <= > >= | ^ & << >> + - +% -% * / % *%'.split(' ')) {
    yield 'fn f() = a ' + op + '\n -b.g(mut x, take y)[n]';
    yield 'fn f() = a ' + op;
  }
  for (const n of [1, 40, 41, 42, 43, 44, 45, 100]) {
    yield 'const x=f("' + '🍋'.repeat(n) + '",1,2)';
  }
  for (const n of ['001_01', '0xDEAD', '0b101_011', '1.2e-9', '5e-324', '1e-999', '1e999',
    '0x' + 'a'.repeat(256), '0b' + '1'.repeat(1025), '9'.repeat(309), '9'.repeat(310),
    '0'.repeat(500) + '99', '0b12', '1__2', '1e+', '0x', '0b_1', '123abc']) {
    yield 'const x=' + n;
  }
  for (const bad of [';', ':=', '++', '--', '&&', '||', '::', 'null', '@', '!', '&x',
    '1<2<3', 'f(a b)', 'a[1)', 'f([:])', 'f(x,', '"{"', '"{a"', '"{a b}"', '"{"open"',
    '"{a', '"{}"', '"}"', '"\\q"', '"\\u{d800}"', '"\\u{110000}"', '"\\x80"', '"\\xA"',
    "'λ'", "''", "'ab'", 'if x { 1 }', 'a\nelse b', '🍋', 'a\nlet b=1;']) {
    yield 'fn main() {\n\tlet x = ' + bad + '\n}';
  }
  for (const bad of ['let mut x=0', 'let _=0', '1=0', 'let x:i64=1', 'let y: List<int>=[]',
    'let x: T??=none', 'let x=1 let y=2', 'for x {}', 'for mut i,x in a {}', 'for a,b,c in d {}',
    'together { let x = 2 }', 'if x {}\nelse {}', 'let x\nreturn']) {
    yield 'fn f(){\n' + bad + '\n}';
  }
  for (const n of [10, 179, 180, 190]) {
    yield 'const x=' + '('.repeat(n) + '1' + ')'.repeat(n);
  }
  const source = 'pub fn f[T](x:T?) -> T ! Err { return x else fail .Missing }';
  for (let i = 0; i < source.length; i++) yield source.slice(0, i);
}

test('generated programs and broken fragments', t => {
  const inputs = Array.from(generated(), s => ['stdin', s]);
  const total = inputs.length;
  const rejected = compare(inputs);
  assert.ok(rejected > 0 && rejected < total);
  t.diagnostic(total + ' generated cases, ' + rejected + ' syntax errors');
});

test('dumping a long field chain uses bounded stack space', () => {
  const input = 'const x=a' + '.b'.repeat(50000);
  const expected = parse(input, 'stdin');
  const result = spawnSync(binary, [], { input, env, timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, String(result.stderr));
  let got = JSON.parse(result.stdout).items[0].value;
  let want = expected.items[0].value;
  // JSON.stringify and deepEqual would also run out of stack on this tree.
  while (want.k === 'Dot') {
    assert.equal(got.k, want.k);
    assert.equal(got.col, want.col);
    assert.equal(got.name, want.name);
    got = got.of;
    want = want.of;
  }
  assert.deepEqual(got, want);
});

test('parse 100,000 lines with the fast build', t => {
  const input = Array.from({ length: 20000 }, (_, i) => [
    'fn f' + i + '(x: Int) -> Int {',
    '    let y = x + ' + i,
    '    if y > 0 { return y }',
    '    return -y',
    '}\n'
  ].join('\n')).join('');
  const result = spawnSync(binary, ['--bench'], { input, env, encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const times = result.stdout.trim().split('\n').map(line => {
    assert.match(line, / ms for 20000 items and 180000 expressions$/);
    return Number.parseFloat(line);
  });
  assert.equal(times.length, 5);
  assert.ok(times.every(Number.isFinite));
  // Report elapsed time without making the test depend on other work on this machine.
  times.sort((a, b) => a - b);
  t.diagnostic('Median of five parses: ' + times[2].toFixed(1) + ' ms');
});
