# Magic

A small compiled language. About as fast as C, with no garbage collector, and safe code can't read freed memory, run off the end of a list or let two threads change the same thing at once.

```magic
struct Player {
    name: Str
    score: Int
}

fn best(players: List[Player]) -> Str {
    var name = "nobody"
    var top = 0
    for p in players {
        if p.score > top {
            top = p.score
            name = p.name.copy()
        }
    }
    return name
}

fn main() {
    let players = [Player(name: "Ada", score: 7), Player(name: "Bob", score: 9)]
    print("{best(players)} wins")
}
```

## The idea

Every value has one owner. There are no pointers and no references, so nothing can point at memory that is gone.

- Reading is free: `best(players)` looks at the list without copying it.
- Changing says so: `grow(mut players)`.
- Giving away says so: `keep(take players)`, and then `players` is gone. Using it again is an error when you compile, not a crash later.
- A second one is `players.copy()`. You can see every copy of a list or text in the code.

There is nothing else to learn about memory. No lifetimes, no `free`, no collector.

```
shop.magic:4:13
  4 |     let b = a
    |             ^
`a` owns memory, so it can't be in two places.
Give it away with `take a`, or make a second one with `a.copy()`.
```

## Try it

You need a Mac or Linux and a C compiler (`clang` or `gcc`).

```sh
./make.sh
bin/magic run examples/hello.magic
```

`make.sh` builds the compiler from one C file, then uses that to build it again from `src/`, where it is written in Magic.

| | |
| --- | --- |
| `magic run f.magic` | build and run |
| `magic build f.magic --fast` | a program you can give to someone |
| `magic check f.magic` | only look for mistakes |
| `magic test f.magic` | run the `test` blocks |
| `magic fmt f.magic` | tidy up the layout |
| `magic new name` | start a project |

Start with [the 20 lessons](examples/tour), then [everything about the language](SPEC.md).

## How it compares

RACE

| | Magic | C | Rust | Go | Zig |
| --- | --- | --- | --- | --- | --- |
| Reading freed memory | can't compile | yours to avoid | can't compile | can't happen | yours to avoid |
| Two threads changing one thing | can't compile | yours to avoid | can't compile | yours to avoid | yours to avoid |
| Number too big, past the end of a list | stops the program | anything can happen | stops (numbers: only if you turn it on) | past the end stops, numbers wrap | stops in the safe build |
| Garbage collector | no | no | no | yes | no |
| Lifetimes in the code | no | no | yes | no | no |

What the others have and Magic doesn't: years of use, thousands of libraries, debuggers, and people who know them. Magic is version 0.1. Don't put it in anything that matters yet.

Not in it: closures that capture, traits, async, packages, Windows.

## Is it really safe?

Nobody has proved it on paper. What there is:

- 358 programs that do something wrong, each of which must be refused.
- A machine that writes random programs, some with a rule broken on purpose, and compares what they do with a separate interpreter while memory checks are on. `node tests/fuzz/run.js`
- A check of that machine: it switches off one rule of the compiler at a time and sees if the machine notices. `node tests/fuzz/plant.js`

If you find a program that compiles and reads memory it shouldn't, that is the most useful bug report there is.
`wild { }` turns the promise off for calls to C. That's the only place.

## The folders

`src/` the compiler, in Magic · `rt/` the C that every program carries · `std/` json, csv, base64, random, time, args, paths · `boot/` the first compiler, in JavaScript, still used to check the real one · `bench/` the race · `editors/` VS Code and Vim

MIT
