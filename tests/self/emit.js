import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../../boot/check.js';
import { emit } from '../../boot/emit.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(root, '.cache/self/emit');
const env = { ...process.env, MAGIC_HOME: root, MAGIC_CACHE: dir, TMPDIR: dir };

function run(command, ...args) {
  const result = spawnSync(command, args, { cwd: root, env, timeout: 45000, maxBuffer: 128 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr || result.signal}`);
  return result.stdout;
}

function load(name, from) {
  const paths = from ? [dirname(from), join(root, 'std')].map(d => join(d, name + '.magic')) : [name];
  for (const file of paths) {
    if (existsSync(file)) return { file, text: readFileSync(file, 'utf8') };
  }
  return null;
}

test('both compilers emit identical C for every program', t => {
  mkdirSync(dir, { recursive: true });
  const binary = join(dir, 'magic');
  const source = binary + '.c';
  writeFileSync(source, run(process.execPath, 'boot/magic.js', 'c', '--leaks', 'src/magic.magic'));
  run(env.CC || 'cc', '-std=c11', '-fno-strict-aliasing', '-fwrapv', '-O0', '-pthread', source, '-lm', '-o', binary);
  let count = 0;
  for (const folder of ['tests/run', 'tests/trap', 'examples', 'bench']) {
    const base = join(root, folder);
    for (const name of readdirSync(base, { recursive: true }).sort()) {
      if (!name.endsWith('.magic')) continue;
      const file = join(base, name);
      const expected = Buffer.from(emit(check(file, load)));
      const actual = run(binary, 'c', file);
      if (!actual.equals(expected)) {
        let i = 0, line = 1;
        while (actual[i] === expected[i]) {
          if (expected[i++] === 10) line++;
        }
        writeFileSync(join(dir, 'boot.c'), expected);
        writeFileSync(join(dir, 'self.c'), actual);
        assert.fail(`${file} differs at byte ${i}, line ${line}. See boot.c and self.c in ${dir}.`);
      }
      count++;
    }
  }
  t.diagnostic(`${count} programs matched byte for byte`);
});
