import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = join(root, '.cache/cli');
const args = process.argv.slice(2);
const withIndex = args.indexOf('--with');
let command = process.execPath, prefix = [join(root, 'boot/magic.js')];
if (withIndex >= 0) {
  const [, binary] = args.splice(withIndex, 2);
  if (!binary || binary.startsWith('-')) {
    console.error('Give --with the path to a Magic binary.');
    process.exit(2);
  }
  command = resolve(binary);
  prefix = [];
}
const flags = args.includes('--asan') ? ['--asan', '--leaks'] : args.includes('--leaks') ? ['--leaks'] : [];
const filter = args.find(arg => !flags.includes(arg)) ?? '';
const cache = resolve(process.env.MAGIC_CACHE || join(scratch, 'cache'));
const env = { ...process.env, MAGIC_CACHE: cache, TMPDIR: scratch };
env.MAGIC_HOME ??= root;
env.NODE_COMPILE_CACHE ??= join(scratch, 'node');
mkdirSync(scratch, { recursive: true });

function collect(kind, dir = join(root, 'tests', kind)) {
  const cases = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) cases.push(...collect(kind, file));
    else if (file.endsWith('.magic')) {
      const base = file.slice(0, -6);
      const name = relative(join(root, 'tests'), file);
      if (kind === 'run' && name.startsWith('run/lib/') && !existsSync(base + '.out')) continue;
      if (kind === 'bad' && name.startsWith('bad/lib/') && !readFileSync(file, 'utf8').startsWith('// bad:')) continue;
      if (name.includes(filter)) cases.push({ kind, file, base, name });
    }
  }
  return cases;
}

function launch({ kind, file, base }, cwd) {
  const cmd = kind === 'bad' ? 'check' : 'run';
  return new Promise((done, reject) => {
    const child = spawn(command, [...prefix, cmd, ...flags, file], {
      cwd, detached: true, env
    });
    let out = '', err = '', problem;
    function stop(reason) {
      if (problem) return;
      problem = reason;
      // Include the C compiler or the program itself in the timeout.
      try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') reject(e); }
    }
    const timer = setTimeout(() => stop('timed out after 10 seconds'), 10000);
    child.on('error', reject);
    child.stdout.setEncoding('utf8').on('data', s => {
      out += s;
      if (out.length > 1024 * 1024) stop('too much output');
    });
    child.stderr.setEncoding('utf8').on('data', s => {
      err += s;
      if (err.length > 1024 * 1024) stop('too much error output');
    });
    child.stdin.on('error', e => { if (e.code !== 'EPIPE') reject(e); });
    child.stdin.end(existsSync(base + '.in') ? readFileSync(base + '.in') : '');
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      done({ code: code ?? signal, out, err, problem });
    });
  });
}

function compare({ kind, base, file }, { code, out, err, problem }) {
  if (problem) return problem;
  const expected = { run: 0, trap: 70, bad: 2 }[kind];
  if (code !== expected) return `expected exit ${expected}, got ${code}\n${err || out}`;
  if (kind === 'run') {
    const want = readFileSync(base + '.out', 'utf8');
    const errors = existsSync(base + '.err') ? readFileSync(base + '.err', 'utf8') : '';
    if (err !== errors) return `expected stderr ${JSON.stringify(errors)}, got ${JSON.stringify(err)}`;
    if (out !== want) return `expected ${JSON.stringify(want)}, got ${JSON.stringify(out)}`;
    return;
  }
  const line = readFileSync(file, 'utf8').split(/\r?\n/, 1)[0];
  if (kind === 'trap') {
    const text = line.match(/^\/\/ trap: (.+)$/)?.[1];
    if (!text) return 'missing // trap: text';
    if (!err.includes(text)) return `expected "${text}" in stderr\n${err}`;
    return;
  }
  const match = line.match(/^\/\/ bad: (\d+) (.+)$/);
  if (!match) return 'missing // bad: line words';
  const [, number, words] = match;
  const [at, , , ...message] = err.split('\n');
  const reported = at.match(/:(\d+):\d+$/)?.[1];
  const why = message.join(' ').toLowerCase();
  if (reported !== number || !words.toLowerCase().split(/\s+/).every(w => why.includes(w))) {
    return `expected line ${number} and "${words}"\n${err}`;
  }
}

const cases = ['run', 'trap', 'bad'].flatMap(kind => collect(kind));
let next = 0, failed = 0;
async function worker() {
  while (next < cases.length) {
    const item = cases[next++];
    const cwd = mkdtempSync(join(scratch, 'case-'));
    try {
      const reason = compare(item, await launch(item, cwd));
      if (reason) {
        failed++;
        console.error(`${item.name}: ${reason.trim().slice(0, 1500)}`);
      }
    } catch (e) {
      failed++;
      console.error(`${item.name}: ${e.message}`);
    } finally {
      rmSync(cwd, { recursive: true });
    }
  }
}

const start = Date.now();
await Promise.all(Array.from({ length: Math.min(availableParallelism(), cases.length) }, worker));
if (!cases.length) console.error(`No tests matched "${filter}".`);
console.log(`${cases.length - failed} passed, ${failed} failed in ${((Date.now() - start) / 1000).toFixed(1)}s`);
if (failed || !cases.length) process.exitCode = 1;
