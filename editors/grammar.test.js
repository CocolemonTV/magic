import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = path => readFileSync(path, 'utf8')
const grammar = JSON.parse(read(new URL('./vscode/syntaxes/magic.tmLanguage.json', import.meta.url)))

function* files(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory() && !['.git', '.cache'].includes(entry.name)) yield* files(path)
    if (entry.isFile() && path.endsWith('.magic')) yield path
  }
}

test('grammar expressions cover the spec and project sources', t => {
  const patterns = []
  function collect(rule) {
    for (const field of ['match', 'begin', 'end']) {
      if (rule[field]) patterns.push(new RegExp(rule[field], 'g'))
    }
    for (const child of rule.patterns ?? []) collect(child)
  }
  collect(grammar)
  for (const rule of Object.values(grammar.repository)) collect(rule)
  const spec = read(join(root, 'SPEC.md'))
  const examples = [...spec.matchAll(/```magic\n([\s\S]*?)```/g)].map(m => m[1])
  const paths = [...files(root)]
  const hits = new Set()
  function scan(text) {
    for (const line of text.split('\n')) {
      for (const pattern of patterns) {
        pattern.lastIndex = 0
        if (pattern.test(line)) hits.add(pattern)
      }
    }
  }
  examples.forEach(scan)
  for (const path of paths) scan(read(path))
  scan(String.raw`/// doc
fn main() { print("{{ok}} {f('\n')}") } // text
wild { let b = true }
enum State { Empty }
let s: Str = "☀"
shapes.Shape.Circle(1)`)
  t.diagnostic(`${patterns.length} expressions, ${examples.length} examples, ${paths.length} .magic files`)
  assert.ok(examples.length)
  assert.deepEqual(patterns.filter(pattern => !hits.has(pattern)), [])
})
