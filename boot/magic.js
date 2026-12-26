#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { oops, render } from './errors.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const sources = new Map();
const usage = `Try magic run file.magic [args]
    magic build file.magic [-o out] [--fast] [--link name]
    magic check|test|fmt|c file.magic
    magic new name`;

function options(args) {
  const opts = { args: [], links: [] };
  while (args.length) {
    const arg = args.shift();
    if (arg === '--asan' || arg === '--leaks') opts[arg.slice(2)] = true;
    else if (!opts.cmd) opts.cmd = arg;
    else if (opts.cmd === 'run' && opts.file) {
      opts.args = arg === '--' ? args : [arg, ...args];
      break;
    } else if (opts.cmd === 'build' && arg === '--fast') opts.fast = true;
    else if (opts.cmd === 'build' && arg === '-o' && args.length) opts.out = args.shift();
    else if (opts.cmd === 'build' && arg === '--link' && args.length) opts.links.push('-l' + args.shift());
    else if (!opts.file && !arg.startsWith('-')) opts.file = arg;
    else return null;
  }
  return opts;
}

function read(file) {
  if (!sources.has(file)) {
    try {
      sources.set(file, readFileSync(file, 'utf8'));
    } catch (e) {
      throw oops({ file, line: 1 }, `I could not read ${file}.`,
        e.code === 'ENOENT' ? 'Check the file name and folder.' : 'Check that it is a file you can read.');
    }
  }
  return { file, text: sources.get(file) };
}

function load(name, from) {
  if (!from) return read(name);
  for (const dir of [dirname(from), join(root, 'std')]) {
    const file = join(dir, name + '.magic');
    if (existsSync(file)) return read(file);
  }
  return null;
}

function cacheDir() {
  if (process.env.MAGIC_CACHE) return resolve(process.env.MAGIC_CACHE);
  const base = process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches') : join(homedir(), '.cache');
  return join(process.env.XDG_CACHE_HOME || base, 'magic');
}

function prune(dir) {
  const names = readdirSync(dir).filter(name => /^[a-f0-9]{64}$/.test(name));
  if (names.length <= 200) return;
  const files = [];
  for (const name of names) {
    const file = join(dir, name);
    const stat = statSync(file, { throwIfNoEntry: false });
    if (stat?.isFile()) files.push({ file, time: stat.mtimeMs });
  }
  files.sort((a, b) => b.time - a.time || a.file.localeCompare(b.file));
  for (const { file } of files.slice(200)) {
    try { unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}

function compile(c, flags, path, at) {
  // Stage beside the destination so a single rename publishes the complete binary.
  const dir = mkdtempSync(join(dirname(path), '.magic-'));
  const source = join(dir, 'program.c');
  const binary = join(dir, 'program');
  writeFileSync(source, c);
  const compilers = process.env.CC ? [process.env.CC] : ['clang', 'gcc', 'cc'];
  let result;
  for (const cc of compilers) {
    result = spawnSync(cc, [source, ...flags, '-o', binary], { encoding: 'utf8' });
    if (result.error?.code !== 'ENOENT') break;
  }
  if (result.error?.code === 'ENOENT') {
    rmSync(dir, { recursive: true });
    throw oops(at, 'I could not find a C compiler.', 'Install clang or gcc, or set CC to the compiler path.');
  }
  if (result.status !== 0) {
    const why = result.error?.message || result.stderr || result.stdout || result.signal;
    throw oops(at, 'The C compiler refused the program. This is a bug in Magic.',
      `Please include this C file in a bug report: ${source}\n${why.trim()}`);
  }
  try {
    renameSync(binary, path);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

function executable(c, opts) {
  const at = { file: opts.file, line: 1 };
  const flags = ['-std=c11', '-fno-strict-aliasing', '-fwrapv', opts.fast ? '-O3' : '-O1',
    '-pthread', ...opts.links.filter(link => link !== '-lm'), '-lm'];
  if (opts.asan) flags.push('-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-fno-omit-frame-pointer');
  if (opts.cmd === 'build') {
    const out = resolve(opts.out || basename(opts.file, '.magic'));
    if ([...sources.keys()].some(file => resolve(file) === out)) {
      throw oops(at, 'The output would replace a source file.', 'Choose another name with -o.');
    }
    compile(c, flags, out, at);
    return;
  }
  const dir = cacheDir();
  const key = createHash('sha256').update(c).update(JSON.stringify([flags, process.env.CC,
    process.platform, process.arch, opts.leaks])).digest('hex');
  const path = join(dir, key);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    compile(c, flags, path, at);
    prune(dir);
  }
  const child = spawnSync(path, opts.args, { stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.signal) process.kill(process.pid, child.signal);
  return child.status;
}

async function main(opts) {
  if (opts && (!opts.cmd || ['-h', '--help', 'help'].includes(opts.cmd))) {
    console.log(usage);
    return 0;
  }
  if (!opts?.file || !['new', 'fmt', 'check', 'c', 'build', 'run', 'test'].includes(opts.cmd)) {
    console.error(usage);
    return 2;
  }
  const { cmd } = opts;
  const file = normalize(opts.file);
  if (cmd === 'new') {
    if (existsSync(file)) {
      throw oops({ file, line: 1 }, `${file} already exists.`, 'Choose a new folder for the project.');
    }
    mkdirSync(file);
    writeFileSync(join(file, 'main.magic'), 'fn main() {\n    print("Hello, Magic!")\n}\n', { flag: 'wx' });
    console.log(`Try magic run ${join(file, 'main.magic')}`);
    return 0;
  }
  const entry = read(file);
  if (cmd === 'fmt') {
    const { fmt } = await import('./fmt.js');
    const formatted = fmt(entry.text, file);
    if (formatted !== entry.text) writeFileSync(file, formatted);
    return 0;
  }
  const { check } = await import('./check.js');
  const test = cmd === 'test';
  const core = check(file, load, { test });
  if (cmd === 'check') return 0;
  const { emit } = await import('./emit.js');
  const c = emit(core, { test, leaks: !!opts.leaks })
    .replace(/^#include "magic\.h"/m, () => readFileSync(join(root, 'rt/magic.h'), 'utf8'));
  if (cmd === 'c') {
    process.stdout.write(c);
    return 0;
  }
  return executable(c, opts);
}

try {
  process.exitCode = await main(options(process.argv.slice(2)));
} catch (e) {
  if (e.ours) console.error(render(e, sources));
  else if (e.syscall) {
    const file = e.dest || e.path || 'magic';
    console.error(render(oops({ file, line: 1 }, `Could not use ${file}.`,
      'Check that the folder exists and you have permission to use it.'), sources));
  }
  else console.error('This is a bug in Magic.', e);
  process.exitCode = 2;
}
