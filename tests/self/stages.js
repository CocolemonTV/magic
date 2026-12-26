import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(root, '.cache/self/m1/stages');
const env = { ...process.env, MAGIC_HOME: '.', MAGIC_CACHE: dir, TMPDIR: dir };
const cc = env.CC || 'cc';

function run(program, ...args) {
  const result = spawnSync(program, args, { cwd: root, env, maxBuffer: 128 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${program} ${args.join(' ')}\n${result.stderr}`);
  return result.stdout;
}

function stage(number, compiler, ...args) {
  const path = join(dir, 'stage' + number);
  const source = run(compiler, ...args, 'c', 'src/magic.magic');
  writeFileSync(path + '.c', source);
  assert.ok(source.includes(readFileSync(join(root, 'rt/magic.h'))), 'Run ./make.sh --runtime to refresh the header.');
  // The fixed point depends on the generated C, not on optimization.
  run(cc, '-std=c11', '-fno-strict-aliasing', '-fwrapv', '-O0', '-pthread', path + '.c', '-lm', '-o', path);
  return { path, source };
}

test('the second and third stages emit identical C', () => {
  mkdirSync(dir, { recursive: true });
  const first = stage(1, process.execPath, 'boot/magic.js');
  const second = stage(2, first.path);
  const third = stage(3, second.path);
  if (!second.source.equals(third.source)) {
    let i = 0, line = 1;
    while (second.source[i] === third.source[i]) {
      if (second.source[i++] === 10) line++;
    }
    assert.fail(`stage2.c and stage3.c differ at byte ${i}, line ${line} in ${dir}`);
  }
  console.log(`Stages 2 and 3 match (${third.source.length} bytes).`);
  const sample = 'examples/calc.magic';
  const c = run(third.path, 'c', sample);
  const flags = ['-std=c11', '-fno-strict-aliasing', '-fwrapv', '-O1', '-pthread', '-lm'];
  const settings = JSON.stringify([flags, env.CC, process.platform, process.arch, null]);
  const key = createHash('sha256').update(c).update(settings).digest('hex');
  assert.equal(run(third.path, 'run', sample, '1+2').toString(), '3.0\n');
  const binary = join(dir, key);
  const before = statSync(binary).mtimeMs;
  assert.equal(run(third.path, 'run', sample, '--', '-3*4').toString(), '-12.0\n');
  assert.equal(statSync(binary).mtimeMs, before);
});
