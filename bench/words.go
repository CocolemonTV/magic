package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

type entry struct {
	word  string
	count int
}

func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	var text strings.Builder
	text.Grow(5 * n)
	x := int64(42)
	for i := 0; i < n; i++ {
		x = x * 48271 % 2147483647
		for k := 0; k < 4; k++ {
			text.WriteByte('a' + byte((x>>(3*k))&7))
		}
		text.WriteByte(' ')
	}
	counts := make(map[string]int)
	s := text.String()
	start := 0
	for i := 0; i < len(s); i++ {
		if s[i] != ' ' {
			continue
		}
		counts[s[start:i]]++
		start = i + 1
	}
	var top [10]entry
	for word, count := range counts {
		next := entry{word, count}
		for k, slot := range top {
			if next.count > slot.count || (next.count == slot.count && next.word < slot.word) {
				top[k], next = next, slot
			}
		}
	}
	for _, v := range top {
		fmt.Println(v.count, v.word)
	}
}
