if exists('b:current_syntax')
  finish
endif

syntax case match
syntax keyword magicKeyword use pub fn struct enum const test extern let var mut take self if else while for in break continue return match fail try and or not assert together
syntax keyword magicLiteral true false none
syntax keyword magicWild wild
syntax match magicType /\<[A-Z]\w*/
syntax match magicVariant /\.\@<=[A-Z]\w*/
syntax match magicFunction /\<[a-z]\w*\ze\s*\%(\[[[:alnum:]_,? \t]\+\]\s*\)\?(/
syntax match magicNumber /\<\d[0-9_]*\%(\.\d[0-9_]*\)\?\%([eE][+-]\?\d[0-9_]*\)\?\>/
syntax match magicNumber /\<0\%([xX][0-9a-fA-F_]\+\|[bB][01_]\+\)\>/
syntax match magicComment +//.*+
syntax match magicDoc +///.*+
syntax match magicEscape +\\\%([ntr0\\"']\|x\x\{2}\|u{\x\+}\)+ contained
syntax match magicBrace /{{\|}}/ contained
syntax region magicByte start=+'+ skip=+\\.+ end=+'+ oneline contains=magicEscape
syntax region magicString start=+"+ skip=+\\.+ end=+"+ contains=magicEscape,magicBrace,magicInterpolation
syntax region magicInterpolation matchgroup=Delimiter start=/{\%({\)\@!/ end=/}/ contained contains=@magicCode,magicBlock
syntax region magicBlock start=/{/ end=/}/ contained contains=@magicCode,magicBlock
syntax cluster magicCode contains=magicKeyword,magicLiteral,magicWild,magicType,magicVariant,magicFunction,magicNumber,magicComment,magicDoc,magicByte,magicString

highlight default link magicKeyword Keyword
highlight default link magicLiteral Constant
highlight default link magicWild Error
highlight default link magicType Type
highlight default link magicVariant Constant
highlight default link magicFunction Function
highlight default link magicNumber Number
highlight default link magicComment Comment
highlight default link magicDoc SpecialComment
highlight default link magicEscape SpecialChar
highlight default link magicBrace SpecialChar
highlight default link magicByte Character
highlight default link magicString String
let b:current_syntax = 'magic'
