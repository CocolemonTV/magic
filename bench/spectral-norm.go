package main

import (
	"fmt"
	"math"
	"os"
	"strconv"
)

func multiply(x, y []float64, transpose bool) {
	for i := range y {
		sum := 0.0
		for j, value := range x {
			k := i + j
			index := i
			if transpose {
				index = j
			}
			d := k*(k+1)/2 + index + 1
			sum += value / float64(d)
		}
		y[i] = sum
	}
}
func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	u, v, tmp := make([]float64, n), make([]float64, n), make([]float64, n)
	for i := range u {
		u[i] = 1
	}
	for step := 0; step < 10; step++ {
		multiply(u, tmp, false)
		multiply(tmp, v, true)
		multiply(v, tmp, false)
		multiply(tmp, u, true)
	}
	uv, vv := 0.0, 0.0
	for i := range u {
		uv += u[i] * v[i]
		vv += v[i] * v[i]
	}
	fmt.Println(int64(math.Round(math.Sqrt(uv/vv) * 1e9)))
}
