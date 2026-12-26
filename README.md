# Magic

A small compiled language. Close to C in speed, with no garbage collector, and safe code can't read freed memory, run off the end of a list or let two threads change the same thing at once.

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

Start with [the 20 lessons](examples/tour), then [everything about the language](SPEC.md). You can also [try it in your browser](https://cocolemon.tv/magic/).

## How it compares

<!-- race -->
Eleven small programs that do the same work in every language. Magic takes about 1.2 times as long as C with every check on: quicker than Go, slower than Rust and Zig. It does worst at `json` and `nbody`. The programs are in [bench](bench), so you can run the race yourself.

| Seconds | Magic | C | Rust | Rust, checks on | Go | Zig | Zig, safe build |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| nbody | 0.22 | 0.14 | 0.15 | 0.14 | 0.28 | 0.14 | 0.14 |
| spectral-norm | 0.20 | 0.15 | 0.16 | 0.15 | 0.16 | 0.15 | 0.16 |
| fannkuch-redux | 1.88 | 2.00 | 2.23 | 2.26 | 2.00 | 2.33 | 2.76 |
| binary-trees | 1.66 | 1.16 | 1.35 | 1.41 | 1.70 | 1.17 | 1.19 |
| mandelbrot | 0.93 | 0.92 | 0.92 | 0.92 | 0.93 | 0.93 | 0.92 |
| sort | 0.98 | 0.87 | 0.90 | 0.93 | 0.92 | 0.93 | 0.92 |
| words | 0.20 | 0.13 | 0.34 | 0.34 | 0.29 | 0.18 | 0.21 |
| sieve | 0.49 | 0.46 | 0.51 | 0.49 | 0.46 | 0.45 | 0.48 |
| matmul | 0.09 | 0.09 | 0.08 | 0.08 | 0.10 | 0.06 | 0.08 |
| json | 0.15 | 0.09 | 0.08 | 0.08 | 0.26 | 0.08 | 0.09 |
| threads | 0.28 | 0.25 | 0.27 | 0.26 | 0.26 | 0.21 | 0.27 |
| **Time next to C** | **1.23×** | **1.00×** | **1.13×** | **1.12×** | **1.34×** | **0.99×** | **1.10×** |
| Memory next to C | 1.14× | 1.00× | 1.08× | 1.08× | 2.09× | 1.03× | 1.03× |

Apple M1 Pro, the middle one of 7 runs.
<!-- /race -->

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

- Hundreds of programs that do something wrong. Each one must be refused, or stopped at the right line.
- A machine that writes random programs, some with a rule broken on purpose, and compares what they do with a separate interpreter while memory checks are on. `node tests/fuzz/run.js`
- A check of that machine: it switches off one rule of the compiler at a time and sees if the machine notices. `node tests/fuzz/plant.js`

If you find a program that compiles and reads memory it shouldn't, that is the most useful bug report there is.
`wild { }` turns the promise off for calls to C. That's the only place.

## The folders

`src/` the compiler, in Magic · `seed/` the same compiler as one C file, to start from · `rt/` the C that every program carries · `std/` json, csv, base64, random, time, args, paths · `boot/` the first compiler, in JavaScript, still used to check the real one · `bench/` the race · `editors/` VS Code and Vim

MIT
