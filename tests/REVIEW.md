# Safety review for Magic 0.1

These examples review the first draft. Statements without a function go
in `fn main() { ... }`. Some examples were already forbidden and show
where a compiler shortcut would lose the protection of a rule. These are
design cases, not observed crashes.

**Decisions since the review.** Follow [the current spec](../SPEC.md) and
[boot contract](../boot/CONTRACT.md) when a suggestion below differs.
In particular, §1 rejects mixed fresh and borrowed alternatives outright,
freezes paths through `while let` and allows changes to disjoint fields.
§2 permits inner shadowing and unused `_` parameters. §3 restricts drop to
structs and bans taking apart any value containing a destructor.
§8 publishes results after the join. §9 traps on embedded zero bytes and
forbids C string returns and extern function values.

### Cases to check against the revised rules

- [Moving an enum payload](bad/own_drop_match_take.magic) transfers a
  `Ticket` with a destructor. §3 now forbids taking apart **any** type
  containing one. Apply that test to `match take` as well as field moves.
  Checking the outer enum's own `drop` flag misses every such case.
- [Using a constant as a field default](bad/own_default_borrow.magic)
  assumes that “only ever looked at” means a named owning constant is a
  view. For `const title = "oak"`, allow `name: Str = title.copy()`.
  If `name: Str = title` is meant to work by expanding the initializer
  each time, say so and restrict initializers with effects. Otherwise
  two reads of `const title = read_all()` could consume input twice.
  A literal spelled directly in the default is already fresh.
- [Duplicate type parameters](bad/name_duplicate_generic.magic) require a
  source position. The contract represents generic names as strings.
  When finding a declaration's location, a string's `.at` is a function,
  not a source position. Use the declaration for string entries.

## Ways to lose an owner or leave a live view pointing at freed memory

### 1. A fallback does not turn a view into an owner (§1, §5)

```magic
var names = ["Ada"]
let name = names.first() else read_all()
names.clear()
print(name)
```

§1 classifies two views, but leaves this combination open. On success
`name` would point into a freed slot if the whole expression counted as
fresh. The reverse, `read_line() else names[0]`, borrows on failure.
Even `names.first() else return` can still yield the view.

**Rule.** For each arm that can produce an owning value, keep its source.
If any arm borrows, the result can only be read, and all possible sources
stay live through that read. Keep a fresh arm alive that long and free it
afterwards. A literal can supply a fresh value when all other arms own.
Apply this to block tails and optional promotion too. The Core `else`
node needs this information, even when its left side is not a place.

### 2. A view can have more than one source (§1)

```magic
fn grow(mut xs: List[Str]) -> Int {
    xs.push("new")
    return xs.len()
}
fn show(s: Str, n: Int) { print("{s} {n}") }
fn main() {
    let a: List[Str] = []
    var b = ["old"]
    show(a.first() else b[0], grow(mut b))
}
```

Remembering only `a` misses the selected slot of `b`. Growth can move it.
The same applies if the view is passed through `.trim()`, a field, another
index or a second slice. A reborrow through a loop name still points into
the original collection.

**Rule.** Carry the set of possible paths through all view operations,
including parentheses and `else`. Reserve each path until the last operation
that uses the view. A call returning a genuinely fresh result ends its
own argument views.

### 3. A fresh parent may die before its last child view (§1, §4)

```magic
for word in read_all().split(",")[0..1][0..1] {
    print(word.trim())
}
if let line = read_all().lines().first() {
    print(line)
}
```

The loop keeps a fresh iterable alive, but here the outer expression is
a view. Freeing the temporary list after slicing leaves a dangling view.
Freeing the slice itself can free an interior address. In Core, the
`iflet` distinction “place or fresh” also misses built-in views.

**Rule.** Keep the ultimate owner of every intermediate view through the
call, loop or selected block, including `match` and `while let`. Free only
the owner, on every exit. Check each slice against the immediate input's
length before composing offsets.

### 4. `while let` and nested mutable iteration (§1, §4)

```magic
var lines = ["a"]
while let line = lines.first() {
    lines.clear()
    print(line)
    break
}
```

The freeze list names `if let`, but omits `while let`. Clearing the list
invalidates the bound name. A second way to lose a lock is to replace the
outer freeze when entering an inner block.

```magic
var book: Map[Str, List[Str]] = ["a": ["one"]]
for key, mut row in book {
    for word in row {
        book.clear()
        print("{key} {word}")
    }
}
```

**Rule.** Freeze for each successful `while let` iteration. Stack all
enclosing restrictions. Only the mutable iteration binding permits writes
to its element. Never allow structural changes through the original map,
even via a method, until the iteration ends. The map example is already
forbidden.

### 5. Running a destructor as a normal method (§3)

```magic
struct Ticket {
    id: Int
    fn drop(mut self) { print("release {self.id}") }
}
fn main() {
    var t = Ticket(id: 7)
    t.drop()
}
```

Ordinary method syntax would release ticket 7 twice. A destructor that
assigns to `self` could also run itself again before the first drop ends.
A destructor can legitimately read or replace a field, e.g.
`fn drop(mut self) { print(self.name) }`. Freeing the fields first breaks
that code.

**Rule.** Reserve `drop` for automatic calls only. Require exactly
`fn drop(mut self)`, with no failure. During drop, forbid replacing the
whole receiver, including passing it as a whole to another mutable
parameter. Run the body once before dropping the fields that remain.

### 6. Copying through a container bypasses a direct drop check (§3, §7)

Using the same `Ticket` type, consider each line separately.

```magic
let tickets = [Ticket(id: 7)]
print(tickets.copy())
print(List.filled(2, tickets[0]))
let table = ["a": Ticket(id: 8)]
print(table.values())
```

All three operations create a second release obligation for a single
ticket. An enum with a destructor is a special risk. §1 singles out
structs, §3 says “a type”, and the boot enum descriptor has no drop slot.

**Rule.** A type with drop is owning. Forbid implicit or explicit copies
through any containing type, including `keys()`, `values()`, `filled` and
generic instantiations. Inspect recursive types with a visited set.
Support enum drop the same way or reject its declaration. A normal move
of the whole value remains safe.

### 7. Taking one field can leak all its siblings (§1, §3)

```magic
struct Pair {
    left: Str
    right: Str
}
fn main() {
    let p = Pair(left: read_all(), right: "a" + "b")
    let s = take p.left
    print(s)
}
```

The whole variable is gone. Simply clearing its Core live flag leaks
`right`. Dropping the whole pair also frees `s`.

**Rule.** Save the moved field, drop the other live fields along the
entire path once, then mark the root dead. Reject a path that crosses
a destructor, even below a wrapper. Apply the same rule to a
`take` parameter when it is a local owner.

### 8. Destructuring a moved value (§1, §4)

```magic
enum Reply {
    Text(body: Str, tag: Str)
    Empty
}
fn body(take r: Reply) -> Str {
    match take r {
        .Text(s, _) => return s
        .Empty => return ""
    }
}
```

If `s` remains a view, cleaning up the switch frees the returned string.
If the payload simply disappears, the ignored tag leaks. A plain
`match r` must never let `return s` move a borrowed binding.

**Rule.** Evaluate the scrutinee once. Transfer only the selected
payload's bound fields, drop ignored fields and free any box once.
Clean up unconsumed bindings on all exits. Only owned locals, including
these transferred bindings, qualify for implicit return moves.

### 9. An earlier argument can be lost on an early exit (§1, §5)

```magic
fn send(take payload: Str, header: Str) { print(header + payload) }
fn run() ! IoError {
    let data = read_all()
    send(take data, try read_file("header"))
}
```

On failure, `data` is gone and `send` never starts. No callee can free the
payload. The same happens halfway through a list, map, default field or
constructor, and with `else break`, `continue`, `return` or `fail`.

**Rule.** Give evaluated arguments temporary owners until control
actually passes to the callee. Unwind only completed temporaries on
ordinary early exits. Initialize fields in source order, before arranging
them in layout order. A callee owns its `take` parameters on every path,
including failure.

### 10. Place evaluation and implicit receivers (§1, §6)

```magic
struct Row {
    names: List[Str]
}
fn clear(mut row: Row) -> Int {
    row.names.clear()
    return 0
}
fn main() {
    var r = Row(names: ["one"])
    r.names.insert(clear(mut r), "two")
}
```

The receiver is an argument even though no `mut` appears. Reserving only
the last field name misses writes to the parent. Index and slice bounds
can run code too. In `items[choose()] += next()`, emitting a C compound
assignment can call `choose` first or twice. In `s += s.trim()`, resizing
before reading the right side invalidates it.

**Rule.** Apply the same path checks to receivers, arguments, operands
and already evaluated bases of places. Evaluate the right side first
for all assignments, then compute the place once. Snapshot an overlapping
right side before changing storage or refuse the overlap. Never rely on
C argument evaluation order.

### 11. Locks across threads reach inside expressions (§8)

```magic
fn clear(mut row: List[Str]) -> Int {
    row.clear()
    return 0
}
fn main() {
    var rows = [["one"], ["two"]]
    let i = 0
    let j = 0
    together {
        print(clear(mut rows[i]))
        print(rows[j][0])
    }
}
```

Checking the two outer calls sees only reads. The nested call frees the
slot used by the other thread. Different index expressions can refer to
one element. A second problem arises in `together { let a = read_all()
... print(a) }` if a sibling can see a result before the join.

**Rule.** Check every nested access against every other line using
the same path rules, including index expressions, method receivers,
moves and active views. Only publish names after joining. Inputs must
outlive the join. Distinct struct fields may be independent if generated
code touches only the named field, including its live flag.

### 12. Shared constants and defaults (§2, §3)

```magic
const names = ["first"]
struct Note {
    tags: List[Str] = ["new"]
}
fn main() {
    var a = Note()
    let b = Note()
    a.tags.clear()
    print(b.tags)
    let all = take names
    print(all)
}
```

Reusing one evaluated default shares storage. Moving a global constant
lets another function or thread read its dead storage. A default that
can see the caller's locals can silently move a different value at each
call site.

**Rule.** Resolve defaults at their declaration and evaluate each omitted
one afresh, in declaration order after explicit fields. Require an owned
result. Treat a stored constant as an immutable, non-movable view with a
single lifetime covering all uses. Forbid cyclic initialization. If
constants are expanded at use sites instead, require fresh values there.

## Other checks needed for the safety argument

### 13. Moves follow edges, including skipped code (§1, §6)

```magic
fn consume(take word: Str) -> Bool = word.is_empty()
fn run(flag: Bool) {
    var word = read_all()
    while flag {
        if consume(take word) { continue }
        if flag { break }
        word = "again"
    }
}
```

The continue path reaches the next test with no word. The break path
leaves it gone after the loop. A trailing assignment proves neither path
safe. Also, after `_ = flag and consume(take word)` the move may have
been skipped, so always suppressing cleanup leaks on false.

**Rule.** Join only paths that reach a point. Check every back edge,
including `continue` and the condition. Join each break with other exits.
Track possible moves through short circuit, match guards implicit in
pattern selection and `else`. Set live flags on executed moves and
reinitializations only. Never read or assign a part of a dead aggregate.

### 14. Recursive representation and expanding types (§3)

```magic
struct Node {
    next: Node?
}
fn grow[T](x: T) { grow([x.copy()]) }
fn main() {
    let n = Node(next: none)
    let root = Node(next: take n)
    print(root)
    grow(1)
}
```

A tree of otherwise plain fields may contain a heap box. Bitwise copying
that box duplicates ownership. Separately, instantiation of `grow`
never repeats a type. `struct Loop[T] { next: Loop[List[T]]? }` has
the same problem even if the data is finite. Direct cycles through
several structs have no finite unboxed layout either.

**Rule.** A boxed edge makes its container owning, as in boot `plain`.
Reject cycles consisting solely of inline fields. Reuse a specialization
already in progress and diagnose unbounded growth at its use, with a
finite compiler limit as a backstop.

### 15. Two distinct types can have one printed key (boot/types.js)

```magic
fn maybe[T](take x: T) -> T? { return x }
fn one() -> Int = 1
fn main() {
    let callback = maybe(one)
    print(callback())
}
```

An optional function returning Int and a function returning optional Int
both spell `fn() -> Int?` under the current key builder. Interning by
that string can turn a tagged value into a callable one. Similarly,
`T?` with `T = Int?` evades a syntax-only ban on nested optionals.
`List[Int?].first()` has the same conflict.

**Rule.** Intern by kind and delimited child identities, including modes,
error types, type arguments and defining module. Keep display strings
separate. Recheck the ban on `T??` after substitution, including built-in
signatures. Do not silently merge a missing slot and a stored `none`.

### 16. A module name is not a type identity (§2)

```magic
// red.magic
pub struct Box { value: Str }
pub fn make() -> Box = Box(value: "red")
```

```magic
// main.magic
use red
struct Box { value: Int }
fn main() {
    let b: Box = red.make()
    print(b.value)
}
```

Merging by short name can read a string as an integer and skip its drop.
A local called `red` can also redirect a qualified lookup if resolution
switches namespaces halfway through a path.

**Rule.** Bind imports to resolved files. Give each declaration its own
identity, even across repeated checks in one process. Resolve a path once
in its lexical scope and diagnose ambiguity. Import cycles need a
declaration pass before bodies, without exposing private items.

### 17. Ordering, hashing and callbacks (§3, §7)

```magic
struct Key { name: Str }
fn before(a: Str, b: Str) -> Bool {
    if a == b { trap("tie") }
    return a < b
}
fn main() {
    var m = [Key(name: "a"): 1]
    for k, mut count in m {
        k.name.clear()
        count += 1
    }
    var words = ["a", "a"]
    words.sort_by(before)
}
```

Changing a key invalidates its hash. The key write is already forbidden.
A shallow `keys()` copy would allow the same change indirectly. Sorting
an owning list by copying handles into two live slots can double-drop
during cleanup. A comparator can also always return true.

**Rule.** Keep keys deeply immutable while stored. Transfer keys on
insertion, free unused duplicate keys and replaced values once, and
return independent copies from `keys()`. Sort with bounded indices even
for inconsistent comparisons. Keep one owner per element across calls.
A trap terminates the program (§5), so there is no resumed partial sort
or requirement to unwind it. A test runner that recovers must isolate
the process or restore ownership first.

### 18. C strings, effects and lengths (§3, §9)

```magic
extern fn puts(s: Str) -> I32
fn main() {
    let text = "shortLONG"
    wild { _ = puts(text[0..5]) }
}
```

A byte slice need not have a terminator at its end. C could see the rest
of the buffer or read past it. `"a\0b"` goes the other way and can
silently shorten a path. An extern stored in an ordinary function value
could lose the requirement for `wild`.

**Rule.** Supply a terminated buffer through the call, specify embedded
zero handling, and reject zeros in file paths. Retaining a pointer is
the wild caller's responsibility. Disallow extern function values unless
their type preserves the effect. Reject borrowed C string returns until
a copy and ownership convention is defined.

### 19. Bounds and sizes must survive lowering (§3, §4, §7)

```magic
let bytes = [1, 2, 3]
print(bytes[1..2][0..2])
for i in 9223372036854775807..=9223372036854775807 {
    print(i)
}
```

The second slice exceeds the first even though it fits the original.
An inclusive range can overflow by incrementing after its last iteration.
An unchecked allocation product in `List.filled(n, x)` can allocate less
than the initialization loop writes.

**Rule.** Validate bounds before pointer arithmetic. Check additions and
products against the target allocation size before allocating, including
terminators. Stop an inclusive loop at its endpoint before incrementing,
even after continue. Implement checked arithmetic before C signed
overflow, including the minimum divided or reduced modulo minus one.

## Ordinary code that the first draft shut out

These are possible relaxations, not required failures for the test suite.

| Everyday code | What gets in the way | Smallest safe change |
| --- | --- | --- |
| `let label = name.trim()` followed by `print(label)` | A named owning view cannot be stored. | Allow immutable local views with a freeze through their last use. Keep the ban on escaping them. |
| `let x = words.first() else "unknown"` | This is still a view even though the fallback looks like a value. | Suggest `(words.first() else "unknown").copy()` directly in the diagnostic. |
| `fn head[T](xs: List[T]) -> T = xs[0]` | Works for numbers but the first use with strings fails. The spec's `largest` has the same issue. | Diagnose at the call and show the body location. Offer `.copy()` for copyable results. |
| `for item in state.items { state.count += 1 }` | The whole variable freezes, including unrelated fields. | Freeze the path and its ancestors against replacement. Permit disjoint sibling writes. |
| `swap(mut xs[0], mut xs[1])` | All indices overlap even when provably distinct. | Suggest `xs.swap(0, 1)`. Optionally prove distinct constant indices after bounds checks. |
| `if let x = queue.first() { print(x) ... queue.clear() }` | The freeze outlasts the last read. | End a view after its last reachable use, retaining the iteration lock for an active iterator. |
| `let x = parse(s)` followed by `if let x = x { print(x) }` for an optional result | All shadowing within a function is forbidden. The opening `count_words` example reuses parameter `text` as a loop key. | Rename the example's key. Optionally allow a new binding after the old binding's last use, resolving the initializer first. |
| `fn ignore(x: Int) { }` for a callback | Unused variables are errors and only loops explicitly permit a placeholder binding. | Accept `_: Int` as a parameter. Still drop a discarded owned parameter. |
| `xs.pop()` to discard the last item | Optional results must be used. | Keep the check and suggest `_ = xs.pop()`. |
| `let v = map.get(key)` for `Map[Str, Int?]` | The return would require two levels of optionality. | Offer `has` and indexing, or use a separate lookup enum when the value itself is optional. |

## Other wording raised in the first review

- §1 gives both a root-wide reservation and a disjoint-field exception.
  `f(mut p.x, mut p.y)` should use the exception. Preserve the freeze of
  an entire container when two paths cross a possibly equal index.
- §1 says a part of a “view” cannot be taken but also calls every variable
  a view. Allow moving an owned local or its fields. A look parameter,
  iteration variable, slice and borrowed pattern binding have no such right.
- §3 promises whole-value equality except for functions. For
  `struct Job { run: fn() -> Int }`, reject `a == b` too, unless comparison
  of function fields is specified.
- §4 shows changing a map entry and says assigning it adds a key. Define
  `m[k] += 1` as a checked read and update of an existing key. For
  `m[k] = v`, evaluate `v` first and take the key only on the insertion
  path or consume and discard it on replacement. The static move happens
  on both paths.
- §7 calls `split` and `lines` fresh. For `let xs = s.lines()` followed
  by `s.clear()`, each returned string must remain independent. The same
  applies to paths embedded in an `IoError` after the caller drops its path.

