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
	size := n * n
	a, b, out := make([]float64, size), make([]float64, size), make([]float64, size)
	for i := range a {
		a[i] = float64(i%17) / 16
		b[i] = float64(i%13) / 2048
	}
	for round := 0; round < 3; round++ {
		for row := 0; row < size; row += n {
			for j := 0; j < n; j++ {
				dot := 0.0
				for k := 0; k < n; k++ {
					dot += a[row+k] * b[k*n+j]
				}
				out[row+j] = dot
			}
		}
		a, out = out, a
	}
	sum := 0.0
	for _, v := range a {
		sum += v
	}
	fmt.Println(int64(sum * 1000000))
}
