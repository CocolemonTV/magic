import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from './check.js';
import { INT, STR, U8, plain, show } from './types.js';
import { render } from './errors.js';

function program(source, modules = {}) {
  function load(name, from) {
    const file = from ? name + '.magic' : name;
    const text = file === 'main.magic' ? source : modules[name];
    return text == null ? null : { file, text };
  }
  return check('main.magic', load, { test: true });
}

function rejects(source, pattern, line) {
  assert.throws(() => program(source), e => {
    assert.equal(e.ours, true, e.stack);
    assert.ok(e.fix);
    assert.match(e.message + ' ' + e.fix, pattern);
    if (line) assert.equal(e.at.line, line);
    return true;
  });
}

const main = body => `fn main() {\n${body}\n}`;
const failing = `enum Issue { Empty }
fn fetch() -> Str ! Issue { fail .Empty }\n`;
const helpers = `fn grow(mut names: List[Str]) -> Int {
    names.push("x")
    return names.len()
}
fn both(word: Str, n: Int) { print("{word}{n}") }
`;

test('the opening program and both type examples in the spec', () => {
  const spec = readFileSync(new URL('../SPEC.md', import.meta.url), 'utf8');
  const blocks = spec.split('```magic\n').slice(1).map(s => s.split('```')[0]);
  const core = program(blocks[0] + '\n' + blocks[1]);
  assert.ok(core.fns.some(f => f.id === core.main && f.err.key === 'IoError'));
  assert.ok(core.fns.some(f => f.name === 'Shape.area' && f.body[0].value.e === 'do'));
  assert.equal(core.fns.find(f => f.name === 'Point.shift').params[0].mode, 'mut');
});

test('a stored owner gets the two-line diagnostic at the offending name', () => {
  const src = main('    let a = "x"\n    let b = a');
  assert.throws(() => program(src), e => {
    assert.equal(render(e, new Map([['main.magic', src]])),
      'main.magic:3:13\n  3 |     let b = a\n    |             ^\n' +
      '`a` owns memory, so it can\'t be in two places.\nGive it away with `take a`, or make a second one with `a.copy()`.');
    return true;
  });
  rejects(main('let count = 1\nprint(cout)'), /Did you mean `count`/);
});

test('recursive layouts and separate programs with the same type names', () => {
  const one = program('struct Node { next: Node? }');
  const two = program('enum Node { Empty }');
  const three = program('struct Node { data: Int }');
  const node = one.types.find(t => show(t) === 'Node');
  assert.equal(node.k, 'struct');
  assert.equal(node.fields[0].boxed, true);
  assert.equal(node.fields[0].t.of, node);
  assert.notEqual(node.key, two.types[0].key);
  assert.notEqual(node.key, three.types[0].key);
  assert.equal(plain(node), false);
  assert.equal(plain(two.types[0]), true);
  assert.equal(plain(three.types[0]), true);
  rejects('struct Bad { other: Other }\nstruct Other { first: Bad }', /contains itself/);
});

test('numbers, ranges, optional promotion and empty collections get context', () => {
  const core = program(main(`let b: U8 = 255
let xs: List[U8] = [0, b]
let m: Map[Str, U8] = [:]
let x: U8? = 1
print(m)
print(x)
for n in 0..b { print(xs[Int(n)]) }`));
  const body = core.fns[0].body;
  assert.equal(body[0].value.t, U8);
  assert.equal(body[1].value.items[0].t, U8);
  assert.equal(body[3].value.e, 'some');
  assert.equal(body.at(-1).local.t, U8);
  rejects(main('let b: U8 = 256\nprint(b)'), /U8/);
  rejects(main('let x: Int = 2.5\nprint(x)'), /Int/);
});

test('each generic instance is checked once, with its call site in errors', () => {
  const core = program(`struct Box[T] { value: T }
fn twice[T](x: T) -> List[T] = [x.copy(), x.copy()]
fn main() {
    print(twice(4))
    print(twice[Int](9))
    print(twice(Box(value: "ok")))
}`);
  assert.deepEqual(core.fns.filter(f => f.name.startsWith('twice[')).map(f => show(f.ret.of)), ['Int', 'Box[Str]']);
  rejects('fn square[T](x: T) -> T = x * x\nfn main() { print(square(true)) }', /square\[Bool\].*main.magic:2/);
});

test('circular imports, tests, lambdas and function values', () => {
  const core = program(`use util
pub fn base() -> Int = 3
test "works" {
    var xs = [util.number(), 1]
    xs.sort_by(fn(a, b) => a < b)
    assert xs[0] == 1
}`, { util: 'use main\npub fn number() -> Int = main.base()' });
  assert.equal(core.tests[0].name, 'works');
  assert.ok(core.fns.some(f => f.name === 'lambda'));
  rejects(main('let n = 1\nlet f: fn(Int) -> Int = fn(x) => x + n\nprint(f(2))'), /capture/);
});

test('a local can be returned, a viewed element cannot', () => {
  const core = program('fn make() -> List[Str] {\nlet xs = ["x"]\nreturn xs\n}');
  const [letNode, ret] = core.fns[0].body;
  assert.equal(ret.value.e, 'move');
  assert.equal(letNode.local.taken, true);
  assert.equal(letNode.local.t.of, STR);
  rejects('fn first(xs: List[Str]) -> Str = xs[0]', /copy/);
  rejects('fn first(xs: List[Str]) -> Str = take xs[0]', /remove/);
  rejects(main('let xs = ["a"]\nlet item: Str? = xs[0]\nprint(item)'), /copy/);
});

test('fallthrough joins moves, exits do not', () => {
  const before = 'let x = "hello"\n';
  rejects(main(before + 'if true { print(take x) }\nprint(x)'), /moved/);
  program(main(before + 'if true { print(take x)\nreturn }\nprint(x)'));
  rejects(main(before + 'let b = false and (take x).is_empty()\nprint(b)\nprint(x)'), /moved/);
  rejects(main(before + 'let b = read_line() else take x\nprint(b)\nprint(x)'), /moved/);
  rejects(main(before + 'match true { true => print(take x)\nfalse => print(0) }\nprint(x)'), /moved/);
  program(failing + 'fn run() ! Issue {\nlet x = "a"\n_ = try fetch()\nprint(take x)\n}');
});

test('every loop back edge restores owners, including continue inside else', () => {
  const start = 'var x = "a"\n';
  program(main(start + 'while true { print(take x)\nx = "b"\ncontinue }'));
  program(main(start + 'for _ in 1..4 { print(take x)\nbreak }'));
  rejects(main(start + 'while true { print(take x)\n_ = read_line() else continue\nx = "a" }'), /loop/);
  rejects(main(start + 'while true { print(take x)\nbreak }\nprint(x)'), /moved/);
  rejects(main(start + 'for _ in 1..4 { _ = take x }'), /loop/);
  program(main(start + 'while true { _ = take x\nbreak }\nx = "next"\nprint(x)'));
});

test('mutable fields may be disjoint, indexed arguments may alias', () => {
  const swap = 'fn swap(mut a: Int, mut b: Int) {\nlet old = a\na = b\nb = old\n}\n';
  program(swap + 'struct Pair { x: Int\ny: Int }\n' +
    main('var p = Pair(x: 0, y: 1)\nswap(mut p.x, mut p.y)'));
  rejects(swap + main('var a = [1, 2]\nswap(mut a[0], mut a[1])'), /overlap/);
  program(main('var xs = [1]\nxs.push(xs[0] + 1)'));
  program(main('var xs = [1]\nxs.push(xs[0])'));
  rejects(main('var xs = ["a"]\nxs.push(xs[0])'), /view/);
});

test('a copied argument does not release a mutable place or a view', () => {
  rejects(main('var s = " ab "\ns += s.trim()'), /view/);
  rejects(main('var a = ["x", "y"]\na[0] += a[1].trim()'), /view/);
  rejects(main('var a = [1]\ntogether { print(a[0])\na.push(2) }'), /together/);
  rejects('fn set(mut x: Int, n: Int) { x = n }\n' +
    'fn clear(mut a: List[Int]) -> Int { a.clear()\nreturn 1 }\n' +
    main('var a = [1]\nset(mut a[0], clear(mut a))'), /view/);
});

test('a later call cannot invalidate either source of a projected view', () => {
  const start = 'var a = ["a"]\nvar b = ["b"]\n';
  for (const root of ['a', 'b'])
    rejects(helpers + main(start + `both((a.first() else b[0]).trim(), grow(mut ${root}))`), /view/);
  program(helpers + main(start + 'both((a.first() else b[0]).copy(), grow(mut a))'));
  program(main('var a = ["a"]\nprint(a.first() else read_all().trim())'));
  rejects(main('var a = ["a"]\nlet s = a.first() else read_all().trim()\nprint(s)'), /copy/);
  rejects(main('var a = ["a"]\nprint(a.first() else { let s = "b"\ns })'), /outlives/);
});

test('freezes nest, including while let and mutable map iteration', () => {
  rejects(main('var xs = ["a"]\nwhile let x = xs.first() { xs.clear()\nprint(x) }'), /xs/);
  rejects(main('var m = [1: ["s"]]\nfor _, mut row in m { for x in row { print(x)\nm.clear() } }'), /m/);
  rejects(main('var xs = ["a"]\nfor mut x in xs { x.clear()\nprint(xs) }'), /xs/);
  program(main('var xs = ["a"]\nfor mut x in xs { x.push("b") }\nxs.clear()'));
});

test('switch tests are exhaustive and taking transfers only named fields', () => {
  const code = `enum Reply { Ok(s: Str, note: Str)
Empty }
fn unwrap(take r: Reply) -> Str {
  match take r { .Ok(s, _) => return s
  .Empty => return "nothing" }
}`;
  const sw = program(code).fns[0].body[0];
  assert.equal(sw.take, true);
  assert.equal(sw.arms[0].binds[0].local.mode, 'own');
  assert.equal(sw.arms[0].binds[0].field, 0);
  rejects(code.replace('match take', 'match'), /copy/);
  rejects('fn show(b: Bool) -> Int = match b { true => 1 }', /false/);
  program('fn byte(b: U8) -> Int = match b { 0..128 => 0\n128..=255 => 1 }');
});

test('drop cannot be bypassed by a copy or by taking fields', () => {
  const ticket = 'struct Ticket { n: Int\nfn drop(mut self) { print(self.n) }\n}\n';
  for (const use of ['print(x.copy())', 'print(List.filled(3, x))', 'print(take x.n)', 'x.drop()'])
    rejects(ticket + main('var x = Ticket(n: 1)\n' + use), /drop/);
  rejects(ticket + main('let m = [1: Ticket(n: 1)]\nprint(m.values())'), /drop/);
});

test('together sees all nested reads and publishes results after joining', () => {
  const core = program(helpers + main('var a = ["a"]\nvar b = ["b"]\ntogether {\nlet x = grow(mut a)\nlet y = grow(mut b)\n}\nprint(x + y)'));
  assert.equal(core.usesThreads, true);
  assert.equal(core.fns.find(f => f.id === core.main).body[2].parts[0].local.t, INT);
  rejects(helpers + main('var a = ["a"]\ntogether { print(a.len())\ngrow(mut a) }'), /together/);
  rejects(helpers + main('var a = ["a"]\ntogether { grow(mut a)\nprint(a[0]) }'), /together/);
  rejects(main('together { let x = clock()\nprint(x) }'), /x/);
  rejects(failing + main('together { print(fetch() else "x") }'), /together/);
});

test('optional promotion may borrow for a read, never for storage', () => {
  const prefix = 'fn see(s: Str?) { print(s) }\n';
  const core = program(prefix + main('let s = "safe"\nsee(s)\nprint(s)'));
  const call = core.fns.find(f => f.id === core.main).body[1].value;
  assert.equal(call.args[0].value.e, 'some');
  rejects(prefix + main('let s = "safe"\nlet copy: Str? = s\nsee(copy)'), /copy/);
  rejects('fn see(s: Str?, n: Int) { print("{s}{n}") }\n' + helpers +
    main('var xs = ["x"]\nsee(xs[0], grow(mut xs))'), /view/);
});

test('a later typed argument gives a literal its type without reordering moves', () => {
  const generic = 'fn pair[T](first: T, second: T) -> List[T] = [first.copy(), second.copy()]\n';
  const core = program(generic + main('let b: U8 = 1\nprint(pair(0, b))'));
  assert.equal(core.fns.find(f => f.name === 'pair[U8]').ret.of, U8);
  rejects(generic + main('let name = "a"\nprint(pair(take name, name))'), /moved/);
});

test('constant views, field defaults and map keys follow storage rules', () => {
  rejects('const title = "oak"\nstruct Label { name: Str = title }', /copy/);
  program('const TITLE = "oak"\nstruct Label { name: Str = TITLE.copy() }\n' + main('print(Label())'));
  const decl = 'var letters: Map[Str, Int] = [:]\nlet key = "a"\n';
  rejects(main(decl + 'letters[key] = 1\nprint(letters)'), /copy/);
  rejects(main(decl + 'letters[take key] = 1\nprint(key)'), /moved/);
  program(main(decl + 'letters[take key] = key.len()\nprint(letters)'));
});

test('recursive specializations stop with a source error', () => {
  rejects('fn grow[T](x: T) { grow([x.copy()]) }\nfn main() { grow(1) }', /generic|recursive/);
  rejects('struct More[T] { x: List[More[List[T]]] }\nfn read(x: More[Int]) { print(x) }', /growing/);
});

test('a failing call must be handled and C needs a wild block', () => {
  rejects(failing + main('fetch()'), /try/);
  rejects(failing + main('let s = try fetch()\nprint(s)'), /Issue/);
  rejects('extern fn atoi(s: Str) -> I32\n' + main('print(atoi("2"))'), /wild/);
  program('extern fn atoi(s: Str) -> I32\n' + main('wild { print(atoi("2")) }'));
});

test('optional edges cannot hide an illegal by-value cycle', () => {
  rejects(`struct A { a: B?
b: C?
c: D }
struct B { x: D }
struct C { x: D }
struct D { x: A }`, /contains itself/);
});

test('a call can give a literal its type on either side', () => {
  program(main('print(none == read_line())\nprint(0 < "s"[0])'));
  rejects(main('var xs = [1]\nxs.push[Str](2)'), /type argument/);
});

test('freezes permit siblings but protect the path and its ancestors', () => {
  const state = 'struct State { items: List[Str]\ncount: Int }\n';
  const setup = 'var state = State(items: ["a"], count: 0)\n';
  program(state + main(setup + 'for item in state.items { state.count += item.len() }'));
  program(state + main(setup + 'for mut item in state.items { item.push("s")\nprint(state.count) }'));
  for (const action of ['state.items.clear()', 'print(take state.count)', 'print(take state)'])
    rejects(state + main(setup + `for item in state.items { ${action}\nprint(item) }`), /state/);
  rejects(state + main(setup + 'for mut item in state.items { print(state)\nprint(item) }'), /state/);
});

test('a hidden owner still participates in joins and loop edges', () => {
  program(main('let x: Str? = "hello"\nif let x = x { print(x) }\nprint(x)'));
  rejects(main('let x = "x"\nif true { print(take x)\nlet x = "new"\nprint(x) }\nprint(x)'), /moved/);
  rejects(main('let x = "x"\nwhile true { print(take x)\nlet x = 0\nif true { print(x) }\ncontinue }'), /loop/);
});

test('constants contain data but cannot hide calls in constructors', () => {
  program('const greeting = "hello"\nconst msg = [greeting, "hi"]\nfn main() { print(msg) }');
  rejects('const path = read_all()', /constant/);
  rejects('struct Data { n: Float = clock() }\nconst sample = Data()', /constant/);
});

test('files, process arguments, environment and character output', () => {
  const core = program(`fn main() ! IoError {
    var text = env("FOO") else ""
    text.push_char(0x1f34b)
    try make_folder("notes")
    print(try list_folder("notes"))
    try append_file("notes/a", text)
    if is_file("notes/a") { try remove_file("notes/a") }
    print(try run("echo", [text.copy()]))
}`);
  assert.equal(core.fns[0].body[1].value.name, 'Str.push_char');
  rejects(main('let s = "hi"\ns.push_char(65)'), /mutable/);
  rejects(main('list_folder("notes")'), /IoError/);
});

test('type nesting stops at the documented bound', () => {
  const deep = n => 'fn use_value(x: ' + 'List['.repeat(n) + 'Int' + ']'.repeat(n) + ') { print(x) }';
  program(deep(64));
  rejects(deep(65), /nested|growing/);
});

test('two imports with the same name can define different types', () => {
  const files = {
    'root.magic': 'use left\nuse right\nfn main() { right.read(left.make()) }',
    'left.magic': 'use data\npub fn make() -> data.Row = data.Row(n: 1)',
    'right.magic': 'use data\npub fn read(row: data.Row) { print(row) }',
    'left/data.magic': 'pub struct Row { n: Int }',
    'right/data.magic': 'pub struct Row { n: Str }',
  };
  function load(name, from) {
    const file = !from ? name : name === 'data' ? from.split('.')[0] + '/data.magic' : name + '.magic';
    return { file, text: files[file] };
  }
  assert.throws(() => check('root.magic', load), e => {
    assert.equal(e.ours, true);
    assert.match(e.message, /Row/);
    assert.doesNotMatch(e.message, /#/);
    return true;
  });
});
