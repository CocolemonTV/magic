import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { compare, median, options, rss } from './run.js';

test('each program has a source for all five languages', () => {
  const { programs, languages } = options([]);
  assert.equal(programs.length, 11);
  assert.equal(languages.length, 7);
  for (const p of programs) {
    for (const ext of ['c', 'rs', 'go', 'zig', 'magic']) {
      const source = new URL(p + '.' + ext, import.meta.url);
      assert.ok(existsSync(source), source.pathname);
    }
  }
});

test('filters select individual variants and reject typos', () => {
  assert.deepEqual(options(['--lang=rust-checked,zig-safe', '--quick', '--program', 'json,sort']), {
    languages: ['rust-checked', 'zig-safe'], programs: ['json', 'sort'], quick: true,
  });
  assert.throws(() => options(['--program', 'missing']), /Choose programs/);
  assert.throws(() => options(['--languages', 'unknown']), /Choose languages/);
  assert.throws(() => options(['--wrong']), /Unknown option/);
});

test('compare rejects empty or different output, including a changed word order', () => {
  const row = { program: 'words', language: 'c' };
  const expected = '10 aa\n10 bb';
  compare(row, expected, expected);
  assert.throws(() => compare(row, ''), /words in c/);
  assert.throws(() => compare(row, '10 bb\n10 aa', expected), /words in c/);
});

test('peak RSS uses bytes on macOS and KiB on Linux', () => {
  assert.equal(rss(' 1234567  maximum resident set size\n  9876 peak memory footprint', 'darwin'), 1234567);
  assert.equal(rss('  Maximum resident set size (kbytes): 1234\n', 'linux'), 1234 * 1024);
  assert.throws(() => rss('time: permission denied', 'darwin'), /Cannot read peak memory/);
});

test('the numeric median preserves the original run order', () => {
  const runs = [12, 1, 3];
  assert.equal(median(runs), 3);
  assert.deepEqual(runs, [12, 1, 3]);
  assert.equal(median([100, 3, 6, 10, 5, 4, 2]), 5);
});
