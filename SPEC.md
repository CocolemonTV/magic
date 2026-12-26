# Magic 0.1

A small compiled language. As fast as C, no garbage collector, no lifetimes, and safe code can't read freed memory, run off the end of a list, or race.

This file decides. If the compiler and this file disagree, one of them has a bug.

```magic
struct Word {
    text: Str
    count: Int
}

fn count_words(text: Str) -> List[Word] {
    var counts: Map[Str, Int] = [:]
    for word in text.split(" ") {
        if word.is_empty() { continue }
        counts[word.copy()] = (counts.get(word) else 0) + 1
    }
    var words: List[Word] = []
    for word, count in counts {
        words.push(Word(text: word.copy(), count: count))
    }
    words.sort_by(more_common)
    return words
}

fn more_common(a: Word, b: Word) -> Bool = a.count > b.count

fn main() ! IoError {
    let text = try read_file("book.txt")
    for i, word in count_words(text) {
        if i == 10 { break }
        print("{word.count} {word.text}")
    }
}
```

## 1. The one idea: every value has one owner

There are no pointers or references. A value lives in one variable, one field or one list slot. When that place goes away, the value is freed.

**Plain** types copy by themselves: numbers, `Bool`, fn values, and structs, enums and `T?` made only of plain types. A struct with a `drop` method is never plain.
**Owning** types hold memory: `Str`, `List`, `Map`, and anything containing one. Using one as a new value needs a word:

- `take a` moves it. `a` is gone afterwards. Using `a` again is a compile error, until a `var` is given a new value.
- `a.copy()` makes a second one (deep).
- A fresh value (a call's result, a literal, an operator's result) has no owner yet, so it just moves. Returning a local variable moves it too: `return words`.

**Views.** These expressions name a value that already lives somewhere: a variable, `v.field`, `v[i]`, `s[a..b]`, and the methods marked *view* in section 7. A view can be read, compared, printed, or passed to a function without copying. It can't be stored: `let`, `return`, `set`, a struct field or a `take` parameter with an owning view is an error that suggests `take` or `.copy()`. Plain views simply copy.

**Parameters** come in three kinds:

| written | called | means |
| --- | --- | --- |
| `x: T` | `f(x)` | look. The callee can't change, keep or `take` it. No copy is made. |
| `mut x: T` | `f(mut x)` | change the caller's value in place. The argument must be a changeable place (`var`, `mut` parameter, or a part of one). |
| `take x: T` | `f(take x)` or `f(fresh())` | the callee owns it now. Inside, `x` can be changed. |

A method's receiver needs no word at the call: `list.push(1)` changes `list`, so `list` must be changeable. A method with `take self` is called `(take x).method()`.

**No overlap.** In one call, a `mut` argument (or `mut self` receiver) may not overlap any other argument. `f(mut a, a)`, `f(mut a.x, a)`, `f(mut a[i], mut a[j])` and `list.push(list[0].len())`: the last one is fine, because its argument is a plain fresh value; the others are errors when `a` owns memory. A number, `Bool` or other plain value that is only read is copied first, so it never overlaps. Two paths overlap when they start at the same variable and one is a prefix of the other, or they differ only in an index. `a.x` and `a.y` don't overlap.

**Nothing moves under a view.** Arguments and operands run left to right. Once a view of an owning value or a `mut` argument has been worked out, nothing later in the same call or expression may change or take the variable it starts from: `both(names[0], grow(mut names))` is an error. In `place = value` the value is worked out first, then the place.

**Choosing between views.** `names.first() else "nobody"` is a view when both sides are (a text literal counts as either), and it freezes everything it might point into. For owning types, a view on one side and a fresh value on the other is an error that suggests `.copy()`. `if` and `match` used as values always make a fresh value, so their blocks need `take` or `.copy()` for owning types.

**Frozen while viewed.** `for x in list`, `if let x = view` and `match view` bind names straight into the value. `while let` too. Until that block ends, the path it came from can't be changed, moved or passed as `mut`, and neither can anything that contains it. Other fields are free: `for item in state.items { state.count += 1 }` is fine. `for mut x in list` allows changing `x` but not touching `list`. A fresh value that a view points into lives until the block ends, or until the end of the statement when there is no block.

**A part can't be taken** out of a list, map, `mut`/look parameter or view: `take list[0]` is an error (use `.remove(0)`, `.pop()`). `take point.name` of a local variable is allowed: the other fields are freed right there and the whole variable counts as gone.

**Moves follow the flow.** Gone in one branch means gone after the `if`. The same goes for the skipped side of `and`, `or` and `else`, and for every `break` and `continue`. Taking a variable declared outside a loop, inside the loop, is an error unless the loop always leaves or gives it a new value first.

Since nothing can point at anything else, freed memory can't be reached and two threads can't see the same changing value. That is the whole safety argument.

## 2. Files and items

One file is one module. `use shapes` loads `shapes.magic` from the same folder, else from the compiler's `std/` folder. Its `pub` items are used as `shapes.area(...)`, `shapes.Circle`. Files may use each other in a circle.

Items: `use`, `fn`, `struct`, `enum`, `const`, `test`, `extern fn`. Order doesn't matter. `pub` goes in front.

Newlines end statements, and a line holds one statement: `{ return x }` fits on a line, two of them don't. A line continues when it ends inside `(` or `[`, or after a binary operator, comma or `=`, or when the next line starts with `.`, or before the `->` or `!` of a function's signature. There are no semicolons. Comments are `//`, and `///` documents the item below.

**Names are checked:** types and variants start with a capital, everything else with a small letter. `const` may be ALL_CAPS. An inner block may reuse a name (`if let port = port { }`), the same block may not. An unused variable, `use` or result of type `T?`/failing call is an error; `_` throws a value away (`_ = f()`). `_` also works as a loop name and as a parameter name.

## 3. Types

`Int` (64-bit signed, the usual one), `I8 I16 I32`, `U8 U16 U32 U64`, `Float` (64-bit), `F32`, `Bool`, `Str`, `List[T]`, `Map[K, V]`, `T?`, `fn(T, mut U) -> R`, structs, enums. No value: `()`.

- Number literals take the type that is wanted, else `Int` or `Float`: `let x: U8 = 200`. `1_000`, `0xff`, `0b101`, `1.5`, `2e9`. A literal that doesn't fit is a compile error. `'a'` is a `U8`; escapes `'\n' '\t' '\r' '\0' '\\' '\'' '\x41'`.
- Numbers never convert by themselves. `Int(x)`, `U8(x)`, `Float(x)` convert, and trap when the value doesn't fit (`Int(2.9)` is 2; NaN traps). `U8.wrap(x)` keeps the low bits.
- `+ - *` trap on overflow, `/ %` trap on zero (and on `min / -1`). They round toward zero. `+% -% *%` wrap around. `<< >>` trap when the shift is out of range. Floats follow IEEE.
- `T` becomes `T?` by itself where a `T?` is wanted. `none` is the empty one. `T??` is not allowed, also not through generics: `first()` on a `List[Int?]` is an error, use `xs[0]`.
- `==` and `!=` compare whole values for every type except fn values. `< <= > >=` work on numbers, `Bool` and `Str` (bytes).
- `Str` is bytes, normally UTF-8. `s[i]` is a `U8`, `s.len()` counts bytes.
- Map keys: integers, `Bool`, `Str`, and structs and enums made of those. A map remembers the order things were added.

```magic
struct Point {
    x: Float
    y: Float = 0.0            // a default

    fn zero() -> Point = Point(x: 0.0)          // Point.zero()
    fn length(self) -> Float = sqrt(self.x * self.x + self.y * self.y)
    fn shift(mut self, dx: Float) { self.x += dx }
}

enum Shape {
    Circle(r: Float)
    Rect(w: Float, h: Float)
    Empty

    fn area(self) -> Float {
        return match self {
            .Circle(r) => 3.14159 * r * r
            .Rect(w, h) => w * h
            .Empty => 0.0
        }
    }
}
```

- Make a struct with every field named: `Point(x: 1.0, y: 2.0)`. Fields with a default can be left out. A default is worked out again each time and can use literals, `const`s and functions, not other fields or the caller's variables.
- Make a variant with `Shape.Circle(2.0)`, `Shape.Rect(w: 1.0, h: 2.0)`, or `.Circle(2.0)` where a `Shape` is wanted. Names are optional for variants, order is not.
- A type may contain itself through an enum payload, a `T?` field, a `List` or a `Map`: `struct Node { value: Int  left: Node?  right: Node? }`. The compiler puts it on the heap; you never see that. A struct that directly contains itself is an error.
- `fn drop(mut self)` runs just before the value is freed, then its fields are freed. Only structs can have one. Nobody can call it by hand, it can't fail, and it can't replace `self` as a whole. A type with `drop`, or with one anywhere inside, can't be copied in any way (`.copy()`, `List.filled`, `values()`), and can't be taken apart.
- A `const` is made of literals, operators, other `const`s, and structs, variants, lists and maps of those. No calls. It is only ever looked at, so `take` on one is an error.
- `fn text(self) -> Str`, if there is one, is what `"{x}"` and `print` use. Otherwise: `Point(x: 1.0, y: 2.0)`, `Rect(w: 1.0, h: 2.0)`, `Empty`, `[1, 2]`, `["a": 1]`, `none`. A `Str` inside another value prints in quotes with escapes, and so does one in a `Str?`, so `"none"` and `none` look different. Floats print the shortest text that reads back the same, always with `.0` or an exponent; `inf`, `-inf`, `nan`.

**Generics.** `fn largest[T](items: List[T]) -> T`, `struct Pair[A, B] { a: A  b: B }`. Type arguments are worked out from the arguments, or written: `Pair[Int, Str](a: 1, b: "x")`, `empty[Int]()`. The body is checked for each set of types it is used with; an error says which use caused it. Types that would grow forever (`grow([x])` inside `grow`) are an error.

## 4. Statements

```magic
let x = 1               // never changes
var y: Int = 2          // changes
y = 3
y += 1                  // += -= *= /= %= and Str += Str. The right side is worked out first
point.x = 1.0
list[0] = 5             // traps past the end
map["a"] = 1            // adds or replaces. The key is taken. map["a"] += 1 needs it to be there

if a > 1 and not done { } else if b { } else { }   // else sits next to the }
if let word = words.first() { }      // runs when it isn't none
while n > 0 { }
while let line = read_line() { }
for i in 0..10 { }                   // 0 to 9.  0..=10 includes 10
for x in list { }      for i, x in list { }      for mut x in list { }
for k, v in map { }    for k, mut v in map { }   // keys never change in place
for b in text { }                    // each U8
break
continue
return x
```

`if` needs a `Bool`. A `for` over a fresh value keeps it alive for the loop.

**`match`** must cover everything. Patterns: `.Variant(a, _, c)`, `none`, a name (the rest, or a `T?`'s value), `_`, literals (numbers, `Str`, `Bool`, bytes), ranges `1..=9`, and several with `|` when they bind nothing. `=>` takes an expression, a block, or `return`/`fail`/`break`/`continue`. `match take x { .Text(s) => ... }` gives the parts away.

**As values.** `let a = if hot { 1 } else { 2 }` and `let n = match x { ... }`: the value is the last expression of each block. Function bodies are different: they need `return`, or the short form `fn f(x: Int) -> Int = x * 2`. A function that can end without its `return` is an error.

`{` after `if`, `while`, `for` or `match` always starts the block.

## 5. When things go wrong

A function that can fail says with what: `fn port(s: Str) -> Int ! PortError`. The error is one enum (or struct). `fn main() ! IoError` prints `failed: <error>` to stderr and exits with 1.

```magic
fail PortError.Empty                       // or: fail .Empty
let n = try port(s)                        // fails the same way. Needs the same error type
let n = port(s) else 80                    // a default. Works on T? too
let n = port(s) else return                // or fail, break, continue, return x
let n = port(s) else (e) {                 // a block's last expression is the value
    print("{e}")
    80
}
let n = maybe else trap("no port")
```

`else` binds loosest of all operators and goes on the same line as what it follows. A failing call must have `try`, `else` or `_ =`.

**Traps** are for bugs, not for errors you expect: they print and stop the program with exit code 70. Out of bounds, overflow, division by zero, a missing map key, `trap("why")`, a failed `assert`.

```
trapped: index 5 is past the end of a list of 3
  at shop.magic:12
```

## 6. Operators, loosest to tightest

`else` · `or` · `and` · `not` · `== != < <= > >=` (no chains) · `|` · `^` · `&` · `<< >>` · `+ - +% -%` · `* / % *%` · unary `- ~ try take mut` · `x.y  x[i]  x[a..b]  f(x)`

`+` on two `Str` makes a new one. Two maps are equal when they hold the same things, in any order. `upper` and `lower` change A to Z only. `and`/`or` stop early. Everything else runs left to right.

`"{expr}"` puts a value in text; `{{` and `}}` are plain braces. Escapes: `\n \t \r \0 \\ \" \x41 \u{1F34B}`. In text `\x` stops at `\x7F`; for other raw bytes use `push_byte`.

## 7. Built in

*view* means the result is a view (section 1). `take` means it keeps the argument.

**Anywhere:** `print(x)` (adds a newline), `write(x)` (doesn't), `print_err(x)`, `trap(s)`, `assert cond`, `min(a, b)`, `max(a, b)`, `abs(x)`, `sqrt sin cos tan atan2 exp ln pow floor ceil round`, `args() -> List[Str]` (without the program's name), `exit(code)`, `clock() -> Float` (seconds, only for measuring), `read_line() -> Str?`, `read_all() -> Str`, `read_file(path) -> Str ! IoError`, `write_file(path, text) ! IoError`.
`enum IoError { NotFound(path: Str)  Denied(path: Str)  Other(path: Str, why: Str) }`

**Files and programs:** `is_file(path) -> Bool`, `list_folder(path) -> List[Str] ! IoError` (names, sorted), `make_folder(path) ! IoError` (fine if it is there), `remove_file(path) ! IoError`, `append_file(path, text) ! IoError`, `run(program, args) -> Int ! IoError` (its exit code, or 128 plus the signal that stopped it; `args` is a `List[Str]`, no shell in between, shares the terminal), `env(name) -> Str?`. A zero byte in a path gives `IoError.Other`.

**Str:** `len is_empty contains(s) starts_with(s) ends_with(s) find(s) -> Int? · trim()` *view* `· split(sep) -> List[Str] · lines() -> List[Str] · upper lower repeat(n) replace(a, b) · to_int() -> Int? · to_float() -> Float? · copy · push(s) · push_byte(b) · push_char(code)` (a Unicode code point as UTF-8, traps when there is no such character) ` · clear · reserve(n)`. `trim` removes ASCII spaces, and `upper` and `lower` change ASCII letters only. `to_int` and `to_float` read plain decimal numbers (`-17`, `2.5`, `1e9`) and give `none` for anything else: spaces, hex, or a number that doesn't fit.

**List[T]:** `len is_empty · push(take x) · pop() -> T? · insert(i, take x) · remove(i) -> T · clear · reserve(n) · swap(i, j) · reverse · sort() · sort_by(fn(T, T) -> Bool) · contains(x) · find(x) -> Int? · join(sep) -> Str` (for `List[Str]`) `· first() last() get(i) -> T?` *view* `· copy`. `xs[a..b]` is a view of part of a list. `List.filled(n, x)` makes `n` copies.

**Map[K, V]:** `len is_empty · has(k) · get(k) -> V?` *view* `· remove(k) -> V? · keys() -> List[K] · values() -> List[V] · clear · copy`. `m[k]` is a place; reading or changing a missing key traps. `m[k] = v` adds it.

Sorting is stable.

## 8. Two things at once

```magic
together {
    let left = total(numbers[0..half])
    let right = total(numbers[half..n])
}
print("{left + right}")
```

Every line in `together` is a call (with or without `let x =`), and each runs on its own thread. The block ends when all are done, and only then can the names be used. A line may look at anything. If one line changes or takes something, no other line may touch it, however deep inside its arguments. Two indexes into the same list count as the same place. The compiler checks that with the rules from section 1, so there are no data races. `try` and `else` aren't allowed on these lines; a failing call is an error there for now.

## 9. Tests and C

`test "adds up" { assert total([1, 2]) == 3 }` runs with `magic test file.magic`. A failed `assert a == b` prints both sides.

```magic
extern fn cos(x: Float) -> Float          // a C function. Plain types and Str only
wild { let y = cos(1.0) }                 // calling one needs wild: C can do anything
```

A `Str` arrives in C as a `const char *` that lives until the call returns; one with a zero byte inside traps. C functions can't return a `Str` and can't be used as fn values.

`magic build` passes `--link m` style flags on to the C compiler.

## 10. The command

`magic run f.magic [args]` · `magic build f.magic [-o out] [--fast]` · `magic check f.magic` · `magic test f.magic` · `magic fmt f.magic` · `magic new name` · `magic c f.magic` (shows the C)

`run` and `test` build for quick starts, `build --fast` for speed. Every check from this file stays on in both.

Errors look like this, one blank line between them, exit code 2:

```
shop.magic:4:13
  4 |     let b = a
    |             ^
`a` owns memory, so it can't be in two places.
Give it away with `take a`, or make a second one with `a.copy()`.
```

First line: what is wrong. Second line: what to do about it. Say it in plain words, name the thing, never blame. No codes.

## Not in 0.1

Closures that capture, traits, async, packages, labels on loops, tuples, integer generics, 128-bit and SIMD types, Windows.
