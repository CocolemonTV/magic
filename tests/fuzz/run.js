// node tests/fuzz/run.js [--seconds 60] [--jobs 4] [--from 0]     hunts for programs where the compiler and the oracle disagree
// node tests/fuzz/run.js --one file.magic                         judges one program
// Finds are shrunk (not with --raw) and kept in .cache/fuzz/finds/.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { make } from './make.js';
import { mutate } from './mutate.js';
import { expected } from './oracle.js';
import { check } from '../../boot/check.js';
import { emit } from '../../boot/emit.js';

const root = fileURLToPath(new URL('../../', import.meta.url)), work = join(root, '.cache/fuzz'), finds = join(work, 'finds'), argv = process.argv.slice(2);
const flag = (n, or) => argv.includes(n) ? argv[argv.indexOf(n) + 1] : or, header = readFileSync(join(root, 'rt/magic.h'), 'utf8'); mkdirSync(finds, { recursive: true });
const SAFE = ['-O1', '-g', '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-fno-omit-frame-pointer'], FAST = ['-O3'];

/** What check.js says: null, { refused } or { crash } */
function checked(src) { try { check('p.magic', (n, from) => from ? null : { file: n, text: src }); return null; } catch (e) { return e.ours ? { refused: e.what ?? e.message ?? String(e) } : { crash: String(e.stack ?? e).split('\n').slice(0, 3).join(' ') }; } }
/** What should happen: { out, end } or { odd } when the oracle can't say, or { hole } when it saw a program use something it gave away. */
function wanted(src) { try { return expected(src); } catch (e) { const m = e.message ?? JSON.stringify(e); return /given away/.test(m) ? { hole: m } : /got lost|call stack|string length/.test(m) ? { odd: m } : { hole: `the oracle broke: ${m}` }; } }

function build(srcs, flags, name) {
  const files = new Map(srcs.map((s, i) => [`p${i}`, s.replace('\nfn main() {', '\npub fn go() {')]));
  const text = `${srcs.map((_, i) => `use p${i}`).join('\n')}\n\nfn main() {\n    let which = args()[0].copy()\n${srcs.map((_, i) => `    if which == "${i}" { p${i}.go() }`).join('\n')}\n}\n`;
  const core = check('all.magic', (n, from) => from ? { file: `${n}.magic`, text: files.get(n) } : { file: n, text }); const c = join(work, `${name}-${process.pid}.c`), bin = join(work, `${name}-${process.pid}`);   // the process id, so that two hunts never share files
  writeFileSync(c, emit(core, { test: false, leaks: true }).replace(/^#include "magic\.h"/m, () => header));
  const cc = spawnSync('clang', [c, '-std=c11', '-fno-strict-aliasing', '-fwrapv', '-pthread', '-w', ...flags, '-lm', '-o', bin], { encoding: 'utf8', timeout: 300_000 }); if (cc.status !== 0) throw new Error(`clang: ${(cc.stderr ?? '').split('\n').find(l => l.includes('error')) ?? cc.signal}`); rmSync(c); return bin;
}
process.on('exit', () => { for (const f of readdirSync(work)) if (f.includes(`-${process.pid}`)) rmSync(join(work, f), { recursive: true }); });
function outcome(bin, i, want) {
  const p = spawnSync(bin, [String(i)], { encoding: 'utf8', timeout: 20_000, maxBuffer: 1 << 26, env: { ...process.env, ASAN_OPTIONS: 'abort_on_error=0:exitcode=99' } }), all = p.stdout.split('\n').slice(0, -1), err = p.stderr ?? '';
  const san = /(?:AddressSanitizer: |runtime error: )([^\n(]*)/.exec(err); if (san) return { kind: `memory: ${san[1].replace(/0x\w+|\d+/g, '#').trim().slice(0, 60)}`, more: err.slice(0, 1500) };
  if (p.error || p.signal) return { kind: `died: ${p.signal ?? p.error.code}`, more: err.slice(0, 500) }; if (p.status === 71) return { kind: 'leak', more: err };
  const code = want.end === 'trap' ? 70 : 0; if (p.status !== code) return { kind: `exit ${p.status}, not ${code}`, more: `${err}\nwanted ${want.why ?? ''}` };
  // The oracle has no types, so it can't know that a Str? prints in quotes.
  const bare = l => l?.replace(/["\\]/g, ''), out = all.filter(l => !l.startsWith('~')).map(bare); want = { ...want, out: want.out.map(bare) }; const at = want.out.findIndex((l, i) => l !== out[i]); if (at >= 0 || out.length !== want.out.length) { const a = want.out.join('\n'), b = out.join('\n'); if (a !== b) return { kind: 'wrong output', more: `line ${at}\nwanted ${want.out[at]}\ngot    ${out[at]}` }; }
  if (!code) { const born = all.filter(l => l[0] === '+').map(l => l.slice(1)).sort().join(), dead = all.filter(l => l[0] === '~').map(l => l.slice(1)).sort().join(); if (born !== dead) return { kind: 'drop ran the wrong number of times', more: `made ${born}\ndropped ${dead}` }; } return null;
}
/** Judges one program from start to end. strict: being refused is a find too. */
function judge(src, name, strict, flags = SAFE) {
  const c = checked(src); if (c?.crash) return { kind: 'check.js crashed', more: c.crash }; if (c) return strict ? { kind: `refused: ${c.refused.replace(/`[^`]*`/g, '·')}`, more: c.refused } : null;
  const want = wanted(src); if (want.odd) return null; if (want.hole) return { kind: want.hole.startsWith('the oracle') ? want.hole : 'used after it was given away', more: want.hole };
  try { return outcome(build([src], flags, name), 0, want); } catch (e) { return { kind: `build: ${String(e.message ?? e.what ?? e).replace(/\d+/g, '#').slice(0, 90)}`, more: String(e.stack ?? e).slice(0, 600) }; }
}
/** Drops lines and whole blocks for as long as the same thing still goes wrong. */
function shrink(src, kind, name, strict, flags) {
  if (argv.includes('--raw')) return src;
  let lines = src.split('\n'), until = Date.now() + 120_000; const same = l => judge(l.join('\n'), name, strict, flags)?.kind === kind;
  for (let again = true; again;) { again = false;
    for (let i = lines.length - 1; i >= 0 && Date.now() < until; i--) { let n = 1; if (/[{]$/.test(lines[i])) { const pad = /^ */.exec(lines[i])[0]; while (i + n < lines.length && !(lines[i + n].startsWith(pad + '}') && !/[{]$/.test(lines[i + n]))) n++; n++; } else if (/^ *}/.test(lines[i])) continue; const less = [...lines.slice(0, i), ...lines.slice(i + n)]; if (same(less)) { lines = less; again = true; } } if (Date.now() >= until) break; }
  return lines.filter((l, i) => l || lines[i - 1]).join('\n');
}

// --real: another check.js. Only programs that one refuses are worth running (see plant.js).
const real = flag('--real') && (await import(flag('--real'))).check, refused = src => { try { real('p.magic', (n, from) => from ? null : { file: n, text: src }); return false; } catch { return true; } };
function worker(id, step, until) {
  const seen = {}, count = { made: 0, naughty: 0, ran: 0, traps: 0 }; let seed = +flag('--from', 0) + id;
  const found = (src, bad, strict, flags) => { const key = bad.kind; seen[key] = (seen[key] ?? 0) + 1; if (seen[key] > 2) return; const small = shrink(src, bad.kind, `s${id}`, strict, flags), file = join(finds, `${key.replace(/\W+/g, '-').slice(0, 50)}-${seed}.magic`); if (!existsSync(file)) writeFileSync(file, `// ${key}\n${(judge(small, `s${id}`, strict, flags) ?? bad).more.trim().split('\n').map(l => `// ${l}`).join('\n')}\n${small}`); console.log(JSON.stringify({ find: key, file })); };
  const parent = process.ppid; while (Date.now() < until && process.ppid === parent) {
    const batch = [], flags = seed % 3 ? SAFE : FAST;
    while (batch.length < 24 && Date.now() < until) {
      const src = make(seed); count.made++; const c = checked(src); if (c) found(src, c.crash ? { kind: 'check.js crashed', more: c.crash } : { kind: `refused: ${c.refused.replace(/`[^`]*`/g, '·')}`, more: c.refused }, true, flags);
      const add = (s, own) => { const want = wanted(s); if (want.odd) return; if (want.hole) return own && c ? 0 : found(s, { kind: want.hole.startsWith('the oracle') ? want.hole : 'used after it was given away', more: want.hole }, false, flags); if (want.out.length < 4000) batch.push({ src: s, want }); };
      if (!c && !real) add(src, true); let kept = 0; for (let k = 0; k < 150 && kept < 8; k++) { const m = k % 5 ? make(seed, k + 1) : mutate(src, seed * 100 + k); if (m === src) continue; count.naughty++; const c = checked(m); if (c?.crash) found(m, { kind: 'check.js crashed', more: c.crash }, false, flags); if (!c && (!real || refused(m))) { kept++; add(m); } } seed += step;
    }
    let bin; try { bin = build(batch.map(b => b.src), flags, `b${id}`); } catch (e) { let one = 0; for (const b of batch) { const bad = judge(b.src, `s${id}`, false, flags); if (bad) { found(b.src, bad, false, flags); one++; } } if (!one) console.log(JSON.stringify({ find: `only together: ${String(e.message ?? e.what ?? e).slice(0, 200)}`, file: `seeds up to ${seed}` })); continue; }
    batch.forEach((b, i) => { count.ran++; if (b.want.end === 'trap') count.traps++; const bad = outcome(bin, i, b.want); if (bad) found(b.src, bad, false, flags); });
  } console.log(JSON.stringify({ count, seen, next: seed }));
}

if (flag('--one')) { const src = readFileSync(flag('--one'), 'utf8'); for (const f of [SAFE, FAST]) console.log(f[0], judge(src, 'one', true, f) ?? 'fine'); }
else if (flag('--worker')) worker(+flag('--worker'), +flag('--step'), +flag('--until'));
else {
  const jobs = +flag('--jobs', 4), until = Date.now() + 1000 * +flag('--seconds', 60), total = {}, seen = {}; let left = jobs, next = 0;
  for (let i = 0; i < jobs; i++) { const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', String(i), '--step', String(jobs), '--until', String(until), '--from', flag('--from', '0'), ...argv.includes('--raw') ? ['--raw'] : [], ...real ? ['--real', flag('--real')] : []], { stdio: ['ignore', 'pipe', 'inherit'] }); let buf = '';
    p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { const m = JSON.parse(x); if (m.find) console.log(`${m.find}\n    ${m.file}`); else { for (const k in m.count) total[k] = (total[k] ?? 0) + m.count[k]; for (const k in m.seen) seen[k] = (seen[k] ?? 0) + m.seen[k]; next = Math.max(next, m.next); } } });
    p.on('close', code => { if (code !== 0) { seen['a hunter died, so its programs were never judged'] = (seen['a hunter died, so its programs were never judged'] ?? 0) + 1; } if (!--left) { console.log(total, `next --from ${next}`); for (const [k, n] of Object.entries(seen).sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(6), k); process.exitCode = Object.keys(seen).length ? 1 : 0; } }); }
}
