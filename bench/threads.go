package main

import (
	"fmt"
	"os"
	"runtime"
	"strconv"
)

func work(rounds int, x int64) int64 {
	var sum int64
	for i := 0; i < rounds; i++ {
		x = x * 48271 % 2147483647
		sum += x
	}
	return sum
}
func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	results := make(chan int64, 8)
	for i := 1; i <= 8; i++ {
		go func(seed int64) {
			runtime.LockOSThread()
			defer runtime.UnlockOSThread()
			results <- work(n, seed)
		}(int64(i))
	}
	var total int64
	for i := 0; i < 8; i++ {
		total += <-results
	}
	fmt.Println(total)
}
