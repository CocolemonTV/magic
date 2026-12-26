# The compiler, in Magic

`magic.magic` is the command. A program goes through these files in order:

| | |
| --- | --- |
| `modules` | finds the files |
| `parse`, `ast` | text to a tree |
| `check*`, `types` | names, types, owners. After this nothing can be wrong with the program |
| `core` | the smaller tree the checker hands over |
| `emit*` | that tree to C |
| `runtime` | `rt/magic.h` as text. `make.sh` writes it, don't edit it |

`fmt` tidies up layout and `errors` prints mistakes. `parse_dump` and `core_dump` exist for the tests.

```sh
./make.sh                          # build bin/magic
node tests/run.js --with bin/magic # every test program
node --test tests/self/*.js        # does it agree with the first compiler, and can it build itself?
```

After a change that alters the C it writes, make a new seed and build twice:

```sh
MAGIC_HOME=. bin/magic c src/magic.magic > new.c && mv new.c seed/magic.c && ./make.sh
```

## The parser on its own

Run these from the project root with Node 20 or newer and a C compiler.

```sh
mkdir -p .cache/self
export MAGIC_CACHE="$PWD/.cache/self" TMPDIR="$PWD/.cache/self"
node --test tests/self/parse.js
for part in ast errors parse fmt parse_dump
do
    node boot/magic.js test --leaks "src/$part.magic" || exit 1
done
```

The Node test builds `.cache/self/parse_dump` with `--fast`. It compares the complete
trees and formatted text for every Magic file it finds, then tries generated
programs and broken fragments. For bad input it compares the file, line, column,
length, message, fix and the printed diagnostic. The file count can change as
other builds create and remove scratch files.

```sh
.cache/self/parse_dump examples/calc.magic
.cache/self/parse_dump --fmt examples/calc.magic
.cache/self/parse_dump --bench examples/calc.magic
printf 'const x=1+2\n' | .cache/self/parse_dump
```

With no path the command reads standard input. A successful dump is the file
object from [the compiler contract](../boot/CONTRACT.md). Integer values are
decimal strings so even a 309-digit literal survives JSON. On a syntax error the
dump prints the error object to stdout, the diagnostic to stderr and exits
with 2. `--fmt` writes only the formatted source to stdout and leaves the file
alone. The test suite uses `--batch` with one JSON pair `[file, source]` per line.

## Reading a tree

`parse.parse(source, path)` returns an `ast.File` or fails with an `errors.Error`.
Use `errors.render(error, sources)` with a map from path to source, or
`errors.report(error, source)` when working on a single file.

A file owns its path, comments, declarations and expressions. Each block is a
`List[ast.Stmt]`. A function has either a block or a short expression. A method's
receiver is separate from its parameters. Structs and enums share a
`Definition` for their name, documentation, visibility, type parameters and
methods.

`ast.Expr` is a small, plain index into that file's `exprs`. Every child is added
before its parent. Keep the file with the index. The checker can store results
in a parallel list indexed by `e.id`. For example, this visits the two operands
without copying the operator or either subtree.

```magic
fn visit(f: ast.File, e: ast.Expr) {
    match f.exprs[e.id].kind {
        .Bin(op, left, right) => {
            visit(f, left)
            print(op)
            visit(f, right)
        }
        _ => {}
    }
}
```

Use a loop or an explicit stack for very long chains. A chain like `a.b.c.d`
can keep growing without adding any delimiter nesting. The parser and JSON
writer both walk such chains in loops. The 180-level limit applies to nested
syntax.

A position is local to one file. Lines and columns start at one. The scanner
slices by byte offset and reports columns in UTF-16 units for compatibility
with the bootstrap compiler. Layout marks are collected only for formatting.
The formatter keeps each assertion's source verbatim because it becomes part
of the failure message.

## Timing

The Node test generates 20,000 five-line functions with distinct names,
180,000 expressions in all. It measures five parses with `clock()` and reports
the median. Reading input, printing JSON and dropping the returned file are
outside the timer. There is no time assertion on a shared machine.

On an arm64 Mac the fast build took 43.6 to 55.0 ms in one five-run sample,
with a median of 46.3 ms. A second input with 99,997 bindings in one function
took a median of 53.7 ms. Concurrent builds pushed the first benchmark to
a median of 181.0 ms in one test run. A timed invocation under load used
0.24 seconds of user CPU and 0.06 seconds of system CPU over 1.17 seconds
of elapsed time for all five parses, input, output and cleanup combined.

Timing the scan and the rest of the parser separately on the many-function
input gave medians of 10.4 ms scanning and 44.9 ms constructing the tree.
The latter includes copying source text and allocating names and lists.
Tokens keep offsets into the source. Only decoded literals need a separate
value list. The parser consumes those with `pop()` so it can move out strings.

## What was hard

- **Empty maps in calls.** `f([:])` reports “This argument needs a small
  letter at the start.” The argument reader sees a colon as the second token
  and tries to read a name. `f(([:]))` works. Both parsers still agree here.
- **Unused parameters.** Section 2 allows `fn f(_: Int) {}`. The bootstrap
  parser rejects the underscore as a parameter name. A named parameter
  with `_ = x` in the body works.
- **Newlines.** `fn f() { if true {} return }` parses even though section 2
  allows only one statement per line. Conversely, breaking a function
  signature between `)` and `->` reports a new statement. Break inside the
  parameter list instead.
- **Disjoint fields.** In `struct S { a: Str b: Str }`, a method containing
  `self.a += self.b` rejects the view of `self` even with a mutable receiver.
  `self.a.push(self.b)` works without copying. The error points at the
  assignment and gives no hint that the method works.
- **Arguments to a mutable receiver.** `p.emit(.End, p.i)` reports an overlap.
  The index is plain, but it still names a place. Binding `let i = p.i`
  before the call works. At EOF the source length is already available.
- **No stored owning views.** `let name = args.first() else ""` is refused
  for a list of strings. `let name = (args.first() else "").copy()` works.
  Likewise `fn first(xs: List[Str]) -> Str = xs[0]` needs a copy. A token
  keeps offsets so comparisons can use `s[a..b]` directly. Returning a
  borrowed substring from a helper would save repeated slicing.
- **Moving fields.** After `let tree = take p.tree`, even `p.marks.len()`
  is invalid. The move ends the whole local. Separate `parse` and `layout`
  entry points each take just the result they need. For text parts,
  `take parts[0]` is forbidden. Popping a reversed list gives an owned
  value for `match take part`.
- **Numbers.** `0x1_0000_0000_0000_0000` can be a Float literal but cannot
  fit in U64. `to_int()` has no base argument or arbitrary precision.
  The scanner limits significant digits first, then converts binary and hex
  using decimal digits. On this runtime `"1e-999".to_float()` and
  `"1e999".to_float()` can both give `none`. The first must become zero
  and the second must fail. The parser checks the decimal point and exponent
  when conversion fails.
- **Unicode.** `"🍋".len()` is 4 but the bootstrap counts 2 columns.
  `"\u{a0}x".trim()` keeps the leading space that JavaScript trims.
  The position counter and documentation reader handle these separately.
- **Long chains.** Passing a nested JSON value for `a` followed by 50,000
  copies of `.b` through a recursive printer trapped with stack overflow.
  Writing the left child last lets the dump use a loop and count the
  closing braces.
