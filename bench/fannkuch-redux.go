package main

import (
	"fmt"
	"os"
	"slices"
	"strconv"
)

func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	p, q, count := make([]int, n), make([]int, n), make([]int, n)
	for i := range p {
		p[i] = i
	}
	sign, sum, best := 1, 0, 0
	for {
		copy(q, p)
		flips := 0
		for q[0] != 0 {
			slices.Reverse(q[:q[0]+1])
			flips++
		}
		sum += sign * flips
		sign = -sign
		best = max(best, flips)
		r := 1
		for r < n {
			first := p[0]
			copy(p[:r], p[1:r+1])
			p[r] = first
			count[r]++
			if count[r] <= r {
				break
			}
			count[r] = 0
			r++
		}
		if r == n {
			break
		}
	}
	fmt.Println(sum, best)
}
