// Is the hunter any good? Switches off one rule of the compiler at a time, in a copy, and checks that run.js notices.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)), base = join(root, '.cache/fuzz/planted'), only = process.argv[2];
const rule = (file, text) => [file, s => { const at = s.indexOf(text), from = s.lastIndexOf('throw oops(', at); if (at < 0 || from < 0) throw new Error(`no longer there: ${text}`); return s.slice(0, from) + 'if (0) ' + s.slice(from); }];
const flow = t => rule('boot/check-flow.js', t);
const plants = {
  'shared by two threads': flow('share ${quote(l.name)}'), 'changed by its own loop': flow('is being changed by this loop'), 'used after a move': flow('was moved on line'), 'overlapping arguments': flow('These arguments overlap'),
  'changed under a view': flow('while a view of it is in use'), 'taken out of a view': flow('Can\'t take ${name'), 'two owners': flow('owns memory, so it'), 'a stored view': flow('so it can\'t be kept as a new value'), 'moved twice by a loop': flow('on the next trip through this loop'),
  'a drop type taken apart': flow('so it can\'t be taken apart'),
};
async function plant(name) {
  const [file, change] = plants[name], dir = join(base, name.replace(/\W+/g, '-')); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); for (const d of ['boot', 'rt', 'std', 'tests/fuzz', 'package.json']) cpSync(join(root, d), join(dir, d), { recursive: true });
  writeFileSync(join(dir, file), change(readFileSync(join(dir, file), 'utf8'))); const t = Date.now();
  const out = await new Promise(done => { let s = ''; const p = spawn(process.execPath, [join(dir, 'tests/fuzz/run.js'), '--seconds', '40', '--jobs', '1', '--raw', '--real', join(root, 'boot/check.js')], { stdio: ['ignore', 'pipe', 'pipe'] }); p.stdout.on('data', d => { s += d; }); p.stderr.on('data', d => { s += d; }); p.on('close', () => done(s)); });
  const seen = out.split('\n').filter(l => /^ +\d+ /.test(l)).map(l => l.trim()); console.log(`${seen.length ? 'caught ' : 'MISSED '} ${name}  (${Math.round((Date.now() - t) / 1000)}s)\n    ${seen.slice(0, 4).join('\n    ') || out.trim().split('\n').at(-1).slice(0, 200)}`); return seen.length;
}
const names = Object.keys(plants).filter(n => !only || n.includes(only)); let missed = 0; await Promise.all([0, 1, 2, 3].map(async () => { while (names.length) if (!await plant(names.shift())) missed++; })); process.exitCode = missed ? 1 : 0;
