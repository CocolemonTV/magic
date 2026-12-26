package main

import (
	"fmt"
	"os"
	"strconv"
)

type node struct{ left, right *node }

func tree(depth int) *node {
	if depth == 0 {
		return &node{}
	}
	return &node{tree(depth - 1), tree(depth - 1)}
}
func check(p *node) int {
	if p.left == nil {
		return 1
	}
	return 1 + check(p.left) + check(p.right)
}
func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	sum := check(tree(n + 1))
	longLived := tree(n)
	for depth := 4; depth <= n; depth += 2 {
		iterations := 1 << (n - depth + 4)
		for i := 0; i < iterations; i++ {
			sum += check(tree(depth))
		}
	}
	fmt.Println(sum + check(longLived))
}
