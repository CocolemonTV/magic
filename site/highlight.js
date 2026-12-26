const keywords = new Set(('use pub fn struct enum const test extern let var mut take self if else ' +
  'while for in break continue return match fail try and or not assert together true false none').split(' '))

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = text => text.replace(/[&<>"']/g, ch => entities[ch])

const code = /\/\/[^\r\n]*|[A-Za-z_]\w*|0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?|\s+|./sy
const string = /\\u\{[\da-fA-F]+\}|\\.|\{\{|\}\}|[^"\\{]+|./sy
const byte = /'(?:\\[^\r\n]|[^'\\\r\n])*'?/y
const call = /[ \t]*(?:\[[\w,? \t]+\][ \t]*)?\(/y

export function highlight(source) {
  const out = []
  // Each interpolation remembers its own block depth, even inside another string.
  const depths = []
  let quoted = false, previous = '', start = 0, afterModule = false

  function paint(end, kind) {
    const text = escape(source.slice(start, end))
    out.push(kind ? `<span class="${kind}">${text}</span>` : text)
    start = end
  }

  for (let i = 0; i < source.length;) {
    const pattern = quoted ? string : source[i] === "'" ? byte : code
    pattern.lastIndex = i
    const token = pattern.exec(source)[0]
    const end = pattern.lastIndex
    if (quoted) {
      if (token === '{') depths.push(0)
      if (token === '{' || token === '"') {
        paint(end, 's')
        quoted = false
        previous = token
      }
    } else if (token === '"') {
      quoted = true
    } else if (token === '}' && depths.length && depths.at(-1) === 0) {
      depths.pop()
      quoted = true
    } else {
      if (depths.length && (token === '{' || token === '}')) {
        depths[depths.length - 1] += token === '{' ? 1 : -1
      }
      call.lastIndex = end
      let kind
      if (token.startsWith('//')) kind = 'c'
      else if (token.startsWith("'")) kind = 's'
      else if (/^\d/.test(token)) kind = 'n'
      else if (token === 'wild') kind = 'w'
      else if (keywords.has(token)) kind = 'k'
      else if (/^[A-Z]/.test(token)) kind = previous === '.' && !afterModule ? 'v' : 't'
      else if (/^[a-z]/.test(token) && (previous === 'fn' || call.test(source))) kind = 'f'
      paint(end, kind)
      if (kind !== 'c' && !/^\s/.test(token)) {
        // shapes.Shape.Circle names a module, a type and then a variant.
        afterModule = token === '.' && /^[a-z]/.test(previous) && !keywords.has(previous)
        previous = token
      }
    }
    i = end
  }
  if (start < source.length) paint(source.length, 's')
  return out.join('')
}
