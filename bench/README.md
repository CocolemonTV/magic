# Magic benchmarks

From the project root, run a smoke test or select a subset.

```sh
node bench/run.js --quick
node bench/run.js --quick --program sort,words --lang c,rust-checked,zig-safe,magic
node --test bench/run.test.js
```

Omit `--quick` for full inputs and seven measured runs. Use a quiet machine for
comparisons. Each successful invocation replaces `bench/results.json`, including
filtered runs. The table reports wall time, maximum resident memory, build times,
executable bytes and source lines excluding comments and blank lines.

Use Node 20+, clang, rustc, Go and Zig 0.17.1. Set `GO` and `ZIG` to executable
paths if they aren't on PATH. All caches and temporary builds live under
`.cache/bench/`. Go uses its installed toolchain with module downloads disabled.
The runner reports missing tools and an incomplete Magic compiler. Once present,
a failing compiler or a result mismatch stops the run.

| Mode | Build |
| --- | --- |
| c | clang -std=c11 -O3 |
| rust | rustc -C opt-level=3 -C overflow-checks=off |
| rust-checked | rustc -C opt-level=3 -C overflow-checks=on |
| go | go build |
| zig | zig build-exe -lc -O ReleaseFast |
| zig-safe | zig build-exe -lc -O ReleaseSafe |
| magic | node boot/magic.js build --fast |

Zig uses its standard C entry point and printf, with the standard
`std.debug.no_panic` handler in both modes. This handler traps without formatting
a diagnostic. ReleaseSafe still checks arithmetic and indexing. Go runs with
GOMAXPROCS set to one except for the eight-worker test.

## What gets measured

Each cold build starts with a fresh program directory and no executable.
Toolchain caches, including standard library builds, are shared. The runner
touches the copied source file and repeats the same command with the output
still present. A compiler may reuse its work. No project source file is touched.

All builds finish before the first launch. The runner starts one program at a
time, warms up each once, and checks stdout across every selected mode. It checks
again on every timed run. Each result stores the warm-up duration, the raw
samples, their median wall time and the highest peak RSS. Wall time includes
process startup, input generation, output, cleanup and the time utility.
macOS uses /usr/bin/time -l and Linux uses /usr/bin/time -v.

Quick runs take three samples. Startup can dominate these small inputs.
Use quick results to check agreement and the local setup. First launches,
cold toolchain caches and other work on the machine can add considerable time.

## Inputs

All programs accept one positive integer from the harness. They generate their
own input in memory. The columns below give the quick and full arguments.

| Program | Quick | Full | Work and output |
| --- | ---: | ---: | --- |
| nbody | 20,000 | 5,000,000 | Advance five bodies by 0.01 years per step, round final energy to millionths |
| spectral-norm | 120 | 2,000 | Ten power iterations, round the norm to billionths |
| fannkuch-redux | 8 | 11 | Enumerate permutations, print alternating checksum and maximum flips |
| binary-trees | 10 | 18 | Stretch, temporary and long-lived trees, sum node counts |
| mandelbrot | 192 | 4,000 | Square grid, sum escape iterations capped at 50 |
| sort | 40,000 | 10,000,000 | Bottom-up merge sort of unsigned 64-bit values, order-sensitive checksum |
| words | 50,000 | 10,000,000 | Four-letter words and spaces, print top ten by count then alphabetical order |
| sieve | 500,000 | 100,000,000 | Count primes through the inclusive limit with a byte per entry |
| matmul | 80 | 300 | Three square matrix products on flat lists of doubles, truncate the final sum in millionths |
| json | 2,000 | 500,000 | Parse an array of generated records into a tagged tree, then sum all integers |
| threads | 500,000 | 50,000,000 | Eight independent sequences, argument gives steps per worker, print the combined sum |

Sort starts at 42 and takes the low 64 bits of
`6364136223846793005 * x + 1442695040888963407`. Its checksum starts at zero
and takes the low 64 bits of `31 * sum + value`. Words and threads use
`48271 * x % 2147483647`. Words starts at 42 and uses four groups of three
low bits to select letters a through h. Threads starts at seeds 1 through 8.

The JSON parsers handle the generated subset only. Records look like
`{"id":100000,"v":[-17,true,null,"abc"]}`. IDs increase by one. Strings are
unescaped ASCII, numbers are integers and there is no whitespace. Text nodes
hold byte offsets. Objects store keys and values as alternating children.
The full input is 20,000,001 bytes. These parsers assume trusted generated data.
