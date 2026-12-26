package main

import (
	"fmt"
	"os"
	"strconv"
)

func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	var checksum int64
	for y := 0; y < n; y++ {
		ci := 2*float64(y)/float64(n) - 1
		for x := 0; x < n; x++ {
			cr := 2*float64(x)/float64(n) - 1.5
			a, b := 0.0, 0.0
			var k int64
			for k < 50 && float64(a*a)+float64(b*b) <= 4 {
				a, b = float64(a*a)-float64(b*b)+cr, float64(2*a*b)+ci
				k++
			}
			checksum += k
		}
	}
	fmt.Println(checksum)
}
