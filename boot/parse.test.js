import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from './parse.js';
import { fmt } from './fmt.js';

const file = 'sample.magic';
const body = text => parse('fn main() {\n' + text + '\n}', file).items[0].body;
const expression = s => body('let x = ' + s)[0].value;

function tree(x) {
  if (!x || typeof x !== 'object') return x;
  if (Array.isArray(x)) return x.map(tree);
  const { file, line, col, len, ...fields } = x;
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tree(v)]));
}

function roundTrip(text) {
  const before = parse(text, file);
  const formatted = fmt(text, file);
  assert.equal(fmt(formatted, file), formatted);
  assert.deepEqual(tree(parse(formatted, file)), tree(before));
  return formatted;
}

test('declarations, documentation, receivers, parameter modes and nested types', () => {
  const source = `use shapes
/// A pair.
/// In order.
pub struct Pair[A, B] {
    a: A
    b: B = 1 // default
    fn read(self) -> A = self.a
    pub fn change(mut self, take b: B) { self.b = take b }
    fn give(take self) -> A = take self.a
}
enum Size { Big(w: Int, h: Int) Small }
pub const PI: Float = 3.14
extern fn cos(x: Float) -> Float
pub fn run[T](x: shapes.Point, mut xs: Map[Str, List[T?]], f: fn(mut T, take Str) -> () ! Error) -> T ! Error {
    return try f(mut x, "text")
}
test "it works" { assert true }`;
  const ast = parse(source, file);
  assert.equal(ast.k, 'File');
  assert.deepEqual(ast.items.map(x => x.k), ['Use', 'Struct', 'Enum', 'Const', 'Extern', 'Fn', 'Test']);
  assert.deepEqual(ast.comments.at(-1), { line: 6, text: '// default', own: false });
  const [, pair, size, pi, ext, run, example] = ast.items;
  assert.deepEqual(pair.generics, ['A', 'B']);
  assert.equal(pair.doc, 'A pair.\nIn order.');
  assert.deepEqual(pair.fns.map(x => x.self), ['read', 'mut', 'take']);
  assert.equal(pair.fns[1].params.length, 1);
  assert.equal(pair.fns[1].params[0].mode, 'take');
  assert.equal(pair.fields[1].value.value, 1n);
  assert.deepEqual(size.variants[0].fields.map(f => f.name), ['w', 'h']);
  assert.equal(pi.pub, true);
  assert.equal(ext.ret.name, 'Float');
  assert.equal(run.params[0].type.mod, 'shapes');
  assert.equal(run.params[1].type.args[1].args[0].k, 'TOpt');
  assert.equal(run.params[2].type.ret.k, 'TUnit');
  assert.deepEqual(run.params[2].type.params.map(p => p.mode), ['mut', 'take']);
  assert.equal(run.err.name, 'Error');
  assert.equal(example.name, 'it works');
  roundTrip(source);
});

test('precedence, associativity, prefix and postfix expressions', () => {
  const x = expression('a else b or c and not d == e | f ^ g & h << i +% j *% -k.x[0]()');
  assert.equal(x.k, 'Else');
  let v = x.body[0].value;
  for (const op of ['or', 'and', 'not', '==', '|', '^', '&', '<<', '+%', '*%', '-']) {
    assert.equal(v.op, op);
    v = v.r ?? v.of;
  }
  assert.equal(v.k, 'Call');
  assert.equal(v.of.of.k, 'Dot');
  assert.equal(expression('a - b + c').l.op, '-');
  assert.equal(expression('(a < b) == c').l.op, '<');
  assert.equal(expression('try f(mut x, take y)').of.args[1].value.k, 'Take');
  assert.equal(expression('(take x).give()').of.of.k, 'Take');
});

test('slices, generic calls, collections, lambdas and named arguments', () => {
  assert.equal(expression('[:]').k, 'MapLit');
  assert.deepEqual(expression('[]').items, []);
  const map = expression('["a": [1, 2], "b": [],]');
  assert.equal(map.items[0].value.items[1].value, 2n);
  assert.equal(expression('xs[..b]').from, null);
  assert.equal(expression('xs[a..]').to, null);
  assert.equal(expression('xs[a..=b]').closed, true);
  const call = expression('f[Int?, fn(Int) -> Bool](fn(x) => x < 1)');
  assert.deepEqual(call.of.args.map(arg => arg.type.k), ['TOpt', 'TFn']);
  assert.deepEqual(call.args[0].value.params, ['x']);
  const p = expression('shapes.Pair[Int, Str](a: 1, b: "x")');
  assert.equal(p.of.type.mod, 'shapes');
  assert.equal(p.of.type.args.length, 2);
  assert.equal(p.args[1].name, 'b');
  assert.equal(expression('Shape.Circle(2.0)').of.of.k, 'TypeRef');
  assert.equal(expression('.Circle(2.0)').of.k, 'Variant');
});

test('statements, control flow and fallback blocks', () => {
  const s = body(`var n: Int = 0
n += 1
_ = f()
if let x = a { print(x) } else if b { return } else { fail .No }
while let line = read_line() { continue }
for i in 1..=9 { break }
for k, mut v in counts { v = k }
for _ in items {}
let a = if opt else (x) { 1 } else { 2 }
let b = f() else (e) {
    print(e)
    80
}
let c = f() else return 3
together { let r = f() g() }
wild { print(cos(0.0)) }
assert   n==1 // one`);
  assert.deepEqual(s.map(x => x.k), ['Let', 'Set', 'Drop', 'If', 'While', 'For', 'For', 'For', 'Let', 'Let', 'Let', 'Together', 'Wild', 'Assert']);
  assert.equal(s[1].op, '+=');
  assert.equal(s[3].else[0].then[0].value, null);
  assert.equal(s[4].let, 'line');
  assert.equal(s[5].over.closed, true);
  assert.equal(s[6].names[1].mut, true);
  assert.equal(s[8].value.cond.body[0].value.name, 'x');
  assert.equal(s[9].value.name, 'e');
  assert.equal(s[9].value.body[1].value.value, 80n);
  assert.equal(s[10].value.body[0].k, 'Return');
  assert.deepEqual(s[11].parts.map(p => p.name), ['r', null]);
  assert.equal(s[13].text, 'n==1');
});

test('one statement per line, and text escapes stop at 7F', () => {
  for (const src of ['print(1) print(2)', 'if a { print(1) return }', 'let b = f() else (e) { print(e) 80 }']) assert.throws(() => body(src), /share this line/, src);
  assert.throws(() => body('print("\\xFF")'), /stops at/); body("let x = '\\xFF'");
});

test('discard parameters, split signatures and empty map arguments round trip', () => {
  roundTrip(`extern fn cos(_: Float)
    -> Float
fn size(m: Map[Str, Int], _: Int, _: Str)
    -> Int = m.len()
fn main()
    ! IoError { print(size([:], 1, "")) }`);
  assert.throws(() => body('if true {} return'), /share this line/);
  assert.throws(() => body('let x = if true { 1 } else { 2 } print(x)'), /share this line/);
});

test('match arms beginning with dots, patterns and early exits', () => {
  const x = expression(`match take x {
    .Text(s, _) => s
    .Empty => 0
    .Other | none => fail .Missing
    -2..=9 | 'b' | "abc" | false => return
    v => {
        print(v)
        1
    }
    _ => break
}`);
  assert.equal(x.on.k, 'Take');
  assert.deepEqual(x.arms[0].pats[0].binds, ['s', null]);
  assert.equal(x.arms[1].pats[0].binds, null);
  assert.equal(x.arms[2].pats[1].k, 'PNone');
  assert.equal(x.arms[2].body[0].k, 'Fail');
  assert.deepEqual(x.arms[3].pats.map(p => p.k), ['PRange', 'PLit', 'PLit', 'PLit']);
  assert.equal(x.arms[4].pats[0].k, 'PName');
  assert.equal(x.arms[5].pats[0].k, 'PAny');
});

test('numeric and byte literals keep their values', () => {
  const values = expression(String.raw`[1_000, 0xff, 0b101, 1.5, 2e9, 0xDEAD, 18446744073709551615, 'a', '\n', '\t', '\r', '\0', '\\', '\'', '\x41']`);
  assert.deepEqual(values.items.map(x => x.value), [1000n, 255n, 5n, 1.5, 2e9, 57005n, 18446744073709551615n, 97, 10, 9, 13, 0, 92, 39, 65]);
  assert.deepEqual(expression('""').parts, ['']);
});

test('nested interpolations use the original lines and columns', () => {
  const source = String.raw`fn main() {
    print("{{{if ok { "nested {user.name}" } else { "no" }}}} \u{1F34B}\n\x41")
    print("{f(
        "value: {x}"
    )}")
}`;
  const [a, b] = parse(source, file).items[0].body.map(d => d.value.args[0].value.parts);
  assert.equal(a[0], '{');
  assert.equal(a[2], '} 🍋\nA');
  const user = a[1].then[0].value.parts[1].of;
  assert.deepEqual(user, { k: 'Name', name: 'user', file, line: 2, col: source.split('\n')[1].indexOf('user') + 1, len: 4 });
  const x = b[0].args[0].value.parts[1];
  assert.deepEqual([x.line, x.col], [4, 18]);
  roundTrip(source);
});

test('newlines end statements except at continuation points', () => {
  const s = body('let a =\n 1 + // more\n 2\nlet b = f(1\n + 2,\n [3\n * 4])\n .copy()\nreturn\n (a)');
  assert.equal(s.length, 4);
  assert.equal(s[0].value.op, '+');
  assert.equal(s[1].value.of.name, 'copy');
  assert.equal(s[2].value, null);
  assert.equal(s[3].value.name, 'a');
  for (const bad of ['let x\n= 1', 'if yes\n{}', 'a\n+ b', 'let x = take\na', 'let y = a\nelse 1']) {
    assert.throws(() => body(bad), { ours: true });
  }
});

test('common mistakes give one positioned error with a useful next step', () => {
  const cases = [
    ['let x = 1;', ';', /newline/],
    ['let mut x = 0', 'mut', /var/],
    ['f(&x)', '&', /mut x/],
    ['a && b', '&&', /and/],
    ['a || b', '||', /or/],
    ['!ok', '!', /not/],
    ['n := 0', ':=', /let/],
    ['let x = null', 'null', /none/],
    ['let p = Point { x: 1 }', '{', /Point\(x: 1\)/],
    ['a < b < c', '< c', /and/],
    ['i++', '++', /\+= 1/],
    ['if ok print(1)', 'print', /\{/],
    ['let s = "hi', '"', /quote/],
    ['let s = "hi {name"', '{', /\}/],
    ["let s = 'hi'", "'", /double quotes/],
    ['let s = "a }"', '}', /}}/],
    ['let s = "{f(!x)}"', '!', /not/],
    ['let n = 0b102', '2', /0b/],
    ['let n = 1__2', '__', /1_000/],
    ['let x = [1, 2)', ')', /\]/],
  ];
  for (const [source, token, hint] of cases) {
    assert.throws(() => body(source), e => {
      assert.equal(e.ours, true);
      assert.equal(e.at.file, file);
      assert.deepEqual([e.at.line, e.at.col], [2, source.indexOf(token) + 1], source);
      assert.ok(e.at.len > 0);
      assert.match(e.fix, hint);
      return true;
    }, source);
  }
  assert.throws(() => parse('fn f(x: i32) {}', file), { ours: true, fix: /I32/ });
  assert.throws(() => body('if ok {}\nelse {}'), { ours: true, fix: /same line/ });
  for (const [source, hint] of [['fn f() {', /\}/], ['fn f() = (1', /\)/], ['fn f() = xs[', /\]/]]) {
    assert.throws(() => parse(source, file), { ours: true, fix: hint });
  }
});

test('formatting keeps comments, joins operators and indents blocks', () => {
  const source = '/// short\r\nfn f( x:Int )->Int{ // why\r\n\r\n\r\n // early\r\nif x<0{return -x} else{return x+1}}';
  assert.equal(roundTrip(source), `/// short
fn f(x: Int) -> Int { // why

    // early
    if x < 0 {
        return -x
    } else {
        return x + 1
    }
}
`);
  roundTrip(`fn f() {
    let x=1+ // continue
     2
    assert   x==  3
    print( // arguments
       x, // first
       [1,2,3]
    )
    print(- -x)
}`);
});

test('long calls and literals wrap one entry per line after column 100', () => {
  for (const [prefix, close] of [['run(', ')'], ['let xs = [', ']'], ['let data = [', ']']]) {
    const items = Array.from({ length: 14 }, (_, i) => prefix.includes('data') ? `"k${i}": ${i}` : 'argument' + i);
    const formatted = roundTrip(`fn f(){${prefix}${items.join(',')}${close}}`);
    assert.equal(formatted, `fn f() {\n    ${prefix}\n        ${items.join(',\n        ')}\n    ${close}\n}\n`);
  }
  const name = 'x'.repeat(91);
  assert.ok(roundTrip(`fn f(){run(${name})}`).includes('run(' + name + ')'));
  assert.ok(roundTrip(`fn f(){run(${name}x)}`).includes('run(\n'));
});

test('the six Magic examples in the spec round trip', () => {
  const spec = readFileSync(new URL('../SPEC.md', import.meta.url), 'utf8');
  const samples = [...spec.matchAll(/```magic\n([\s\S]*?)\n```/g)].map(m => m[1]);
  for (let s of samples) {
    if (s.startsWith('extern ')) s = s.replace('wild {', 'fn demo() { wild {') + '\n}';
    else if (!s.startsWith('struct ')) s = 'fn demo() {\n' + s + '\n}';
    // Section 4 shows alternative loops side by side on the page.
    if (/} +for /.test(s)) {
      assert.throws(() => parse(s, file), /share this line/);
      s = s.replace(/} +for /g, '}\nfor ');
    }
    roundTrip(s);
  }
});

test('generated expressions keep their trees and comments through two passes', () => {
  let seed = 39;
  function pick(list) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return list[seed % list.length];
  }
  function make(depth) {
    if (!depth) return pick(['x', 'none', 'true', '123', '"{{ok}}"', 'p.x', '.A', 'xs[0..2]']);
    const a = make(depth - 1), b = make(depth - 1);
    return pick([`f(${a}, // first\n${b})`, `[${a},${b}]`, `["key":${a}]`, `(${a}) + (${b})`,
      `if ok { ${a} } else { ${b} }`, `"a{${a}}b{${b}}"`, `(${a}) else (${b})`,
      `match x { .A => ${a}\n.B => ${b} }`, `Point(x:${a},y:${b})`]);
  }
  for (let i = 0; i < 200; i++) roundTrip(`fn f${i}(){let x=${make(4)} // result\nreturn x}`);
});

test('very deep input reports a source error before exhausting the stack', () => {
  for (const [left, right] of [['(', ')'], ['[', ']'], ['"{', '}"'], ['if ok {', '}']]) {
    assert.throws(() => body(left.repeat(5000) + '1' + right.repeat(5000)), { ours: true, fix: /smaller/ });
  }
});

test('parse 100,000 lines', t => {
  const count = 100_000;
  const text = 'fn main() {\n' + '    print("hello")\n'.repeat(count) + '}';
  const start = performance.now();
  const ast = parse(text, file);
  const ms = performance.now() - start;
  t.diagnostic(`${count} lines in ${Math.round(ms)} ms`);
  assert.equal(ast.items[0].body.length, count);
  assert.ok(ms < 2000);
});

test('a leading dot after return can start the next match arm', () => {
  const source = `fn f() {
    match x {
        .A => return
        .B => return .C
        .D => return
    }
}`;
  const arms = parse(source, file).items[0].body[0].value.arms;
  assert.equal(arms[0].body[0].value, null);
  assert.equal(arms[1].body[0].value.name, 'C');
  roundTrip(source);
});

test('missing pieces point to the unfinished line', () => {
  for (const [line, hint] of [
    ['var x: Int', /=/],
    ['let n = if ready { 1 }', /else/],
    ['print(1) print(2)', /line/],
    ['for true { break }', /while/],
    ['let xs: List<Int> = [1]', /List\[Int\]/],
  ]) {
    assert.throws(() => body(line + '\nprint(3)'), e => {
      assert.equal(e.at.line, 2);
      assert.match(e.fix, hint);
      return e.ours;
    });
  }
});
