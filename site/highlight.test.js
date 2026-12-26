import test from 'node:test'
import assert from 'node:assert/strict'
import { highlight } from './highlight.js'

function plain(html) {
  return html.replace(/<span class="[ktsncfvw]">|<\/span>/g, '')
}

test('names, calls, variants, numbers and ranges', () => {
  const html = highlight('pub fn make[T]() { wild { Shape.Circle(0xff, 0b11, 1_000, 1.5e-2, 0..10) } }')
  for (const [kind, word] of Object.entries({ k: 'fn', f: 'make', t: 'Shape', v: 'Circle', w: 'wild' })) {
    assert.ok(html.includes(`<span class="${kind}">${word}</span>`))
  }
  assert.deepEqual([...html.matchAll(/class="n">([^<]+)/g)].map(m => m[1]),
    ['0xff', '0b11', '1_000', '1.5e-2', '0', '10'])
})

test('nested strings, escapes, bytes and blocks stay balanced', () => {
  const source = String.raw`"{{wild}} \" \u{1F34B} {if true { "inner {f('}', 42)}" } else { "ok" }} end" wild`
  const html = highlight(source)
  assert.equal(html.match(/class="w"/g).length, 1)
  assert.match(html, /class="f">f</)
  assert.match(html, /class="n">42</)
  assert.match(html, /class="s">} end&quot;<\/span> <span class="w">wild/)
  assert.equal(plain(html).replaceAll('&quot;', '"').replaceAll('&#39;', "'"), source)
})

test('hostile text cannot introduce tags or entities', () => {
  for (const prefix of ['', '/// ', '"', '"{', "'"]) {
    const html = highlight(prefix + '</span><script>&lt; " \' >')
    assert.doesNotMatch(plain(html), /[<>"']|&(?!(?:amp|lt|gt|quot|#39);)/)
    assert.ok(html.includes('&amp;lt;'))
  }
  assert.equal(highlight('/// <&>'), '<span class="c">/// &lt;&amp;&gt;</span>')
})

test('deep unfinished input is preserved without recursion', () => {
  const source = '"{'.repeat(12000) + '"unfinished\\'
  assert.equal(plain(highlight(source)).replaceAll('&quot;', '"'), source)
  assert.equal(highlight(''), '')
})

test('module names can qualify types before a variant', () => {
  assert.equal(highlight('shapes.Shape.Empty'),
    'shapes.<span class="t">Shape</span>.<span class="v">Empty</span>')
  assert.match(highlight('return .Empty'), /class="v">Empty/)
})
