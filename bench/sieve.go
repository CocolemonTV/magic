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
	marked := make([]bool, n+1)
	count := 0
	for i := 2; i <= n; i++ {
		if marked[i] {
			continue
		}
		count++
		if i <= n/i {
			for j := i * i; j <= n; j += i {
				marked[j] = true
			}
		}
	}
	fmt.Println(count)
}
