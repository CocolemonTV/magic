import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { cpus, arch, platform, release, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const bench = dirname(fileURLToPath(import.meta.url));
const root = dirname(bench);
const cache = join(root, '.cache', 'bench');
const magic = join(root, 'boot', 'magic.js');
const go = process.env.GO || 'go';
const zig = process.env.ZIG || 'zig';
const env = {
  ...process.env, LC_ALL: 'C', TMPDIR: cache, GOPROXY: 'off', GOTOOLCHAIN: 'local',
  GOCACHE: join(cache, 'go'), GOPATH: join(cache, 'path'),
  ZIG_GLOBAL_CACHE_DIR: join(cache, 'global'), ZIG_LOCAL_CACHE_DIR: join(cache, 'local'),
};

// Each pair is the quick and full input passed at runtime.
const sizes = {
  nbody: [20000, 5000000], 'spectral-norm': [120, 2000], 'fannkuch-redux': [8, 11],
  'binary-trees': [10, 18], mandelbrot: [192, 4000], sort: [40000, 10000000],
  words: [50000, 10000000], sieve: [500000, 100000000], matmul: [80, 300],
  json: [2000, 500000], threads: [500000, 50000000],
};

const languages = {
  c: { ext: 'c', version: ['clang', '--version'],
    build: (s, o) => ['clang', '-std=c11', '-O3', s, '-o', o, '-lm', '-pthread'] },
  rust: rust(false), 'rust-checked': rust(true),
  go: { ext: 'go', version: [go, 'version'], build: (s, o) => [go, 'build', '-o', o, s] },
  zig: zigMode('ReleaseFast'), 'zig-safe': zigMode('ReleaseSafe'),
  magic: { ext: 'magic', version: [process.execPath, '--version'],
    build: (s, o) => [process.execPath, magic, 'build', s, '--fast', '-o', o] },
};

function rust(checked) {
  return { ext: 'rs', version: ['rustc', '-V'], label: checked ? 'rust, checked' : 'rust',
    build: (s, o) => ['rustc', '-C', 'opt-level=3', '-C', 'overflow-checks=' + (checked ? 'on' : 'off'), s, '-o', o] };
}

function zigMode(mode) {
  return { ext: 'zig', version: [zig, 'version'], label: 'zig ' + mode,
    build: (s, o) => [zig, 'build-exe', s, '-lc', '-O', mode, '-femit-bin=' + o] };
}

export function options(args) {
  const opts = { quick: false, programs: Object.keys(sizes), languages: Object.keys(languages) };
  while (args.length) {
    const [flag, value] = args.shift().split('=');
    if (flag === '--quick') { opts.quick = true; continue; }
    const key = { '--program': 'programs', '--programs': 'programs', '--lang': 'languages',
      '--language': 'languages', '--languages': 'languages' }[flag];
    if (!key) throw Error('Unknown option ' + flag);
    const names = new Set((value ?? args.shift() ?? '').split(','));
    const valid = Object.keys(key === 'programs' ? sizes : languages);
    for (const name of names) {
      if (!valid.includes(name)) throw Error('Choose ' + key + ' from ' + valid.join(', '));
    }
    opts[key] = [...names];
  }
  return opts;
}

function run([cmd, ...args], extra = {}) {
  const start = performance.now();
  const result = spawnSync(cmd, args, { encoding: 'utf8', env: { ...env, ...extra } });
  const ms = performance.now() - start;
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error([cmd, ...args].join(' ') + ' failed (' +
    (result.signal || result.status) + ')\n' + result.stderr);
  return { ms, output: result.stdout.trimEnd(), stderr: result.stderr };
}

function versions(ids, skipped) {
  const found = {};
  for (const id of ids) {
    if (id === 'magic' && ['boot/magic.js', 'boot/parse.js', 'boot/check.js', 'boot/emit.js', 'rt/magic.h'].some(
      file => !existsSync(join(root, file)))) {
      skipped.push('Skipping Magic because the boot compiler is incomplete.');
      continue;
    }
    try {
      const version = run(languages[id].version).output.split('\n')[0];
      found[id] = id === 'magic' ? 'Magic 0.1 boot, Node ' + version : version;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      skipped.push('Skipping ' + id + ' because ' + languages[id].version[0] + ' was not found.');
    }
  }
  return found;
}

function build(dir, program, id, n) {
  const { ext, build, label } = languages[id];
  const folder = join(dir, program, id);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, program + '.' + ext);
  const binary = join(folder, program);
  copyFileSync(join(bench, program + '.' + ext), file);
  const lines = readFileSync(file, 'utf8').split('\n').filter(line => !/^\s*(\/\/|$)/.test(line)).length;
  const command = build(file, binary);
  const coldMs = run(command).ms;
  const now = new Date();
  utimesSync(file, now, now);
  const rebuildMs = run(command).ms;
  const bytes = statSync(binary).size;
  const data = { program, language: label || id, input: n, coldMs, rebuildMs, bytes, lines };
  return { binary, data };
}

export function rss(stderr, os) {
  const value = os === 'darwin' ? stderr.match(/(\d+)\s+maximum resident set size/)?.[1]
    : stderr.match(/Maximum resident set size \(kbytes\):\s*(\d+)/)?.[1];
  if (value == null) throw Error('Cannot read peak memory from /usr/bin/time.\n' + stderr);
  return Number(value) * (os === 'darwin' ? 1 : 1024);
}

export function compare(row, output, expected) {
  if (!output || (expected !== undefined && output !== expected)) {
    throw Error(row.program + ' in ' + row.language + ' printed ' + JSON.stringify(output) +
      ', expected ' + JSON.stringify(expected ?? 'a result'));
  }
}

function execute({ binary, data }, timed) {
  const args = [binary, String(data.input)];
  if (timed) args.unshift('/usr/bin/time', platform() === 'darwin' ? '-l' : '-v');
  return run(args, { GOMAXPROCS: data.program === 'threads' ? '8' : '1' });
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function measure(job, count) {
  const row = job.data;
  row.samples = [];
  for (let i = 0; i < count; i++) {
    const { ms, output, stderr } = execute(job, true);
    compare(row, output, row.output);
    row.samples.push({ ms, rssBytes: rss(stderr, platform()) });
  }
  row.medianMs = median(row.samples.map(s => s.ms));
  row.peakBytes = Math.max(...row.samples.map(s => s.rssBytes));
  return row;
}

function table(rows) {
  console.table(rows.map(r => ({
    program: r.program, language: r.language, 'run ms': r.medianMs.toFixed(2),
    'peak MiB': (r.peakBytes / 1048576).toFixed(2), 'cold ms': Math.round(r.coldMs),
    'touch ms': Math.round(r.rebuildMs), bytes: r.bytes, lines: r.lines,
  })));
}

function main(opts) {
  mkdirSync(cache, { recursive: true });
  const report = {
    date: new Date().toISOString(), quick: opts.quick, runs: opts.quick ? 3 : 7,
    machine: { os: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model,
      logicalCpus: cpus().length, ramBytes: totalmem() },
    node: process.version, skipped: [],
  };
  report.versions = versions(opts.languages, report.skipped);
  for (const note of report.skipped) console.warn(note);
  const ids = Object.keys(report.versions);
  if (!ids.length) throw Error('No selected compiler is available.');
  const dir = mkdtempSync(join(cache, 'build-'));
  const jobs = [];
  for (const program of opts.programs) {
    const n = sizes[program][opts.quick ? 0 : 1];
    for (const id of ids) jobs.push(build(dir, program, id, n));
  }
  // The correctness pass doubles as the one untimed warm-up.
  const expected = new Map();
  for (const job of jobs) {
    const row = job.data;
    const warmup = execute(job, false);
    row.warmupMs = warmup.ms;
    row.output = warmup.output;
    compare(row, row.output, expected.get(row.program));
    expected.set(row.program, row.output);
  }
  report.results = jobs.map(job => measure(job, report.runs));
  writeFileSync(join(bench, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  table(report.results);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(options(process.argv.slice(2))); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
