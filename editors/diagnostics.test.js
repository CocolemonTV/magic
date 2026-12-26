import test from 'node:test'
import assert from 'node:assert/strict'
import { oops, render } from '../boot/errors.js'
import { parseErrors } from './vscode/magic.mjs'

test('diagnostics keep paths, caret lengths and optional fixes', () => {
  const file = 'my folder/a:b.magic'
  const sources = new Map([[file, '\n\tlet b = abc']])
  const at = { file, line: 2, col: 10, len: 9 }
  const first = render(oops(at, 'Unknown name.', 'Check the spelling.'), sources)
  const second = render(oops({ file, line: 1 }, 'Missing item.'), sources)
  assert.deepEqual(parseErrors([first, second].join('\n\n').replaceAll('\n', '\r\n')), [
    { file, line: 1, column: 9, length: 3, message: 'Unknown name.\nCheck the spelling.' },
    { file, line: 0, column: 0, length: 1, message: 'Missing item.' }
  ])
  assert.deepEqual(parseErrors(''), [])
})
