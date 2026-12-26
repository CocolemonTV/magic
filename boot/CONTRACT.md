# How the parts of the boot compiler fit together

`source → parse.js → AST → check.js → core → emit.js → C → cc`

The boot compiler is plain JavaScript modules (Node 20+, no dependencies, no classes, no framework). It gets replaced by a compiler written in Magic, so keep it small and boring. `SPEC.md` decides what the language does. `errors.js` and `types.js` are shared: read them first, don't change them without saying so in your report.

Every user mistake is `throw oops(at, what, fix)`. Anything else thrown is a compiler bug.

## parse.js: `parse(text, file) → AST`

Every node has `k`, `file`, `line`, `col`, `len` (1-based, `len` covers the most useful part of it for the `^^^`). `Block` is an array of statements. `T?` below means "or null".

```
File    { items, comments: [{line, text, own: bool}] }     // comments only for fmt
Use     { name }
Fn      { name, pub, generics: [Str], params: [Param], self: 'read'|'mut'|'take'|null, ret: Type?, err: Type?, body: Block?, short: Expr?, doc }   // self is only set inside struct/enum and is not in params
Param   { name, mode: 'read'|'mut'|'take', type }
Extern  { name, params, ret }
Struct  { name, pub, generics, fields: [{name, type, value: Expr?, at}], fns: [Fn], doc }
Enum    { name, pub, generics, variants: [{name, fields: [{name, type}], at}], fns, doc }
Const   { name, pub, type: Type?, value }
Test    { name, body }

Type    { k:'TName', mod: Str?, name, args: [Type] } | { k:'TOpt', of } | { k:'TFn', params: [{mode, type}], ret: Type?, err: Type? } | { k:'TUnit' }

Let     { name, mut: bool, type: Type?, value }            // name '_' never appears here
Drop    { value }                                          // _ = value
Set     { op: '='|'+='|'-='|'*='|'/='|'%=', place, value }
Do      { value }                                          // an expression on its own line
If      { cond, let: name?, then: Block, else: Block? }    // `if let x = e`: let = x, cond = e. else-if is a Block holding one If
While   { cond, let: name?, body }
For     { names: [{name, mut}], over: Expr | Range, body }
Return  { value: Expr? }   Fail { value }   Break {}   Continue {}
Assert  { cond, text }                                     // text = its source
Together{ parts: [{ name: Str?, call: Expr, at }] }
Wild    { body }

Int     { value: BigInt }   Float { value: Number }   Byte { value }   Bool { value }   None {}   Unit {}
Text    { parts: [Str | Expr] }                            // every string literal; without {} it is one Str
Name    { name }
Dot     { of, name }                                       // field, method, module item, variant: check.js decides
Variant { name }                                           // .Circle
Index   { of, args: [Expr] }                               // a[i], also f[Int]
Slice   { of, from: Expr?, to: Expr?, closed }
Call    { of, args: [{ name: Str?, value }] }              // f(x), Point(x: 1), .Circle(2.0). `mut x` / `take x` are Mut/Take nodes in value
Mut     { of }   Take { of }   Try { of }
Un      { op: '-'|'~'|'not', of }
Bin     { op, l, r }                                       // + - * / % +% -% *% == != < <= > >= | ^ & << >> and or
Else    { of, name: Str?, body: Block }                    // `x else 80` is a Block holding one Do; `else return` a Block holding Return
IfVal   { cond, let: Str?, then: Block, else: Block }      // if used as a value
Match   { on: Expr, arms: [Arm] }                          // statement (inside Do) or value
Arm     { pats: [Pat], body: Block, at }                   // `=> expr` is a Block holding one Do
Range   { from, to, closed }                               // only in For.over and patterns
List    { items }   MapLit { items: [{key, value}] }
TypeRef { type }                                           // a capitalised name used as a value: List[Int], Point, shapes.Point. `List.filled` is Dot{of:TypeRef}
Lambda  { params: [name], body: Expr }                     // fn(a, b) => a < b      (captures nothing)

Pat     { k:'PVariant', name, binds: [Str|null]? } | { k:'PNone' } | { k:'PName', name } | { k:'PAny' } | { k:'PLit', value: Expr } | { k:'PRange', from, to, closed }
```

## check.js: `check(entryFile, load, { test }) → Core`

`load(name, from) → { file, text } | null` finds a module. `check` parses what it needs, resolves names, infers types, expands generics (one copy per set of types), applies the ownership rules, and desugars into a smaller tree with a type on every expression. After `check`, nothing can be wrong with the program: `emit` never reports an error.

```
Core    { types: [struct/enum/opt/list/map types, each after the ones it holds by value], fns: [FnInst], tests: [{name, fn: id}], main: id?, externs: [...], usesThreads }
FnInst  { id, name, params: [Local], ret: T, err: T?, body: [CStmt], file, line }     // ret is UNIT when there is none. `self` is a normal first param
Local   { id, name, t, mode: 'own'|'read'|'mut'|'view'|'viewmut', taken: bool }        // own: a variable, or a take param. taken: something moves out of it
```

`own` locals are freed by `emit` when their scope ends, unless they were moved. A local with `taken: true` needs a live flag, because the move can be conditional. `read`/`mut` params and `view`/`viewmut` names point at somebody else's value and are never freed.

Statements:
```
let {local, value}            set {place, value}            // set frees what was there first, after value is worked out
setop {op, place, value}      drop {value}                  // work it out, then free the result
if {cond, then, else}         while {cond, body}            // cond may be a `do`
block {body}                  // its own scope
range {local, from, to, closed, body}
each {index: Local?, local, over, body}                     // over: Str or List, a place, or an own temporary emit keeps alive. local is view/viewmut, or a copy for plain T
eachmap {key, val: Local?, over, body}
iflet {local, of, then, else}                               // of has type opt. local: view when `of` is a place, own when it is fresh
switch {on, arms: [{ tests: [CTest], binds: [{local, field}], body }], take: bool}   // tried in order; the last arm always matches
        CTest = {variant: index} | {none:true} | {some:true} | {lit: CExpr} | {from, to, closed} | {any:true}
return {value?}   fail {value}   break   continue   trap {text: CExpr}   assert {cond, text, l?, r?}
together {parts: [{local: Local?, call: CExpr}]}
```

Expressions, each `{ e, t, file, line }`:
```
int {value: BigInt}  float {value}  bool {value}  str {value: JS string}  none  unit
local {local}   field {of, i}   index {of, at}   slice {of, from, to}            // places. index on a map traps when missing
view {of: call of a built-in that returns a view}                                 // trim, first, last, get
copy {of}       // deep copy of an owning place. Plain places are just read
move {of}       // take a local (or a field path of one): mark it gone
bin {op, l, r}  un {op, of}  and {l, r}  or {l, r}                               // l and r have the same type; t says which arithmetic
call {fn: id, args: [{mode, value}]}   callptr {of, args}   fnref {fn}   extern {name, args}
built {name: 'List.push' | 'Str.split' | 'print' | ..., args: [{mode, value}], T?: type arguments}
make {fields: [CExpr]}   variant {i, fields}   some {of}   list {items}   maplit {items: [[k, v]]}
try {of}        // of.t is res. On failure: return the error from this function
else {of, err: Local?, body: [CStmt], value: CExpr?}                              // value missing when the body always leaves
do {body: [CStmt], local}                                                         // run body, which gives `local` a value on every path that ends; the result is that local, moved out
text {parts: [string | CExpr]}   conv {of, wrap}
```
An argument with mode `read` or `mut` is a place (passed by address when it is big) or a fresh temporary that `emit` frees after the call. Everything runs left to right.

## emit.js: `emit(core, { test, leaks }) → C text`

One self-contained C11 file that starts with `#include "magic.h"` (or its text, so `magic c` output stands alone). Names in C keep the Magic name in them so the output can be read. `rt/magic.h` holds the runtime: text, lists, maps, traps, input and output. `#line` is not used; traps carry file and line.

## magic.js

The command from SPEC section 10. Finds a C compiler (`$CC`, clang, gcc, cc), builds in a temp folder, passes exit codes through.

## What the safety review decided (tests/REVIEW.md, all 19 points)

`SPEC.md` has the rules. These are for the people writing the compiler:

- A view carries the set of paths it may point into, through fields, indexes, slices, `trim`, `first`, `get` and `else`. Freeze every one of them.
- `emit` keeps the owner of a view alive: a fresh value under a chain of views is freed once, after the statement or the block that uses the view.
- Arguments, list items and fields that are already worked out own their value until the call or the constructor takes over. `try`, `return`, `fail`, `break` and `continue` in a later one free them.
- `move` of a field path frees the other fields on the way. `switch` with `take` moves out the bound fields and frees the ignored ones.
- `set` and `setop` work out the value, then the place, once. When the value is a view into the same variable, `check` refuses it.
- Two types with the same name in different files are different types: pass an id as the second argument of `struct` and `enumeration` in `types.js`. `key` is for telling types apart, `show` is for people.
- A specialisation that is already being made is reused. Stop at 64 types deep with an error at the first use.
- An inclusive range stops at its end before adding one. A slice of a slice checks against the slice. Sizes are checked before they are multiplied.
- `sort_by` never reads outside the list and never holds an element twice, whatever the comparison says.
