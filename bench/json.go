package main

import (
	"bytes"
	"fmt"
	"os"
	"strconv"
)

type kind int

const (
	number kind = iota
	textValue
	flag
	null
	array
	object
)

type value struct {
	tag      kind
	number   int64
	from, to int
	flag     bool
	children []value
}
type parser struct {
	s []byte
	i int
}

func (p *parser) expect(ch byte) {
	if p.s[p.i] != ch {
		panic("Invalid JSON")
	}
	p.i++
}
func (p *parser) str() value {
	p.expect('"')
	start := p.i
	for p.s[p.i] != '"' {
		p.i++
	}
	p.i++
	return value{tag: textValue, from: start, to: p.i - 1}
}

// Only the generated grammar. Object children alternate keys and values.
func (p *parser) parse() value {
	ch := p.s[p.i]
	switch ch {
	case '"':
		return p.str()
	case '[', '{':
		p.i++
		tag, end := array, byte(']')
		if ch == '{' {
			tag, end = object, '}'
		}
		var children []value
		for p.s[p.i] != end {
			if len(children) > 0 {
				p.expect(',')
			}
			if tag == object {
				children = append(children, p.str())
				p.expect(':')
			}
			children = append(children, p.parse())
		}
		p.i++
		return value{tag: tag, children: children}
	case 't', 'f', 'n':
		literal := "true"
		if ch == 'f' {
			literal = "false"
		} else if ch == 'n' {
			literal = "null"
		}
		if !bytes.HasPrefix(p.s[p.i:], []byte(literal)) {
			panic("Invalid literal")
		}
		p.i += len(literal)
		if ch == 'n' {
			return value{tag: null}
		}
		return value{tag: flag, flag: ch == 't'}
	default:
		if ch == '-' {
			p.i++
		}
		start := p.i
		var x int64
		for p.i < len(p.s) && p.s[p.i] >= '0' && p.s[p.i] <= '9' {
			x = x*10 + int64(p.s[p.i]-'0')
			p.i++
		}
		if p.i == start {
			panic("Invalid number")
		}
		if ch == '-' {
			x = -x
		}
		return value{tag: number, number: x}
	}
}
func sum(v *value) int64 {
	if v.tag == number {
		return v.number
	}
	var total int64
	for i := range v.children {
		total += sum(&v.children[i])
	}
	return total
}
func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	text := make([]byte, 0, 40*n+1)
	text = append(text, '[')
	for row := 0; row < n; row++ {
		if row > 0 {
			text = append(text, ',')
		}
		text = append(text, "{\"id\":"...)
		for d := 100000; d > 0; d /= 10 {
			text = append(text, '0'+byte((100000+row)/d%10))
		}
		text = append(text, ",\"v\":[-17,true,null,\"abc\"]}"...)
	}
	text = append(text, ']')
	p := parser{s: text}
	root := p.parse()
	if p.i != len(text) {
		panic("Trailing input")
	}
	fmt.Println(sum(&root))
}
