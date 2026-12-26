package main

import (
	"fmt"
	"math"
	"os"
	"strconv"
)

type body struct{ x, y, z, vx, vy, vz, mass float64 }

func energy(b []body) float64 {
	e := 0.0
	for i, a := range b {
		e += 0.5 * a.mass * (a.vx*a.vx + a.vy*a.vy + a.vz*a.vz)
		for _, other := range b[i+1:] {
			x, y, z := a.x-other.x, a.y-other.y, a.z-other.z
			e -= a.mass * other.mass / math.Sqrt(x*x+y*y+z*z)
		}
	}
	return e
}
func advance(b []body) {
	for i := range b {
		for j := i + 1; j < len(b); j++ {
			x, y, z := b[i].x-b[j].x, b[i].y-b[j].y, b[i].z-b[j].z
			d := float64(x*x) + float64(y*y) + float64(z*z)
			scale := 0.01 / (d * math.Sqrt(d))
			left, right := b[j].mass*scale, b[i].mass*scale
			b[i].vx -= float64(x * left)
			b[i].vy -= float64(y * left)
			b[i].vz -= float64(z * left)
			b[j].vx += float64(x * right)
			b[j].vy += float64(y * right)
			b[j].vz += float64(z * right)
		}
	}
	for k := range b {
		b[k].x += float64(0.01 * b[k].vx)
		b[k].y += float64(0.01 * b[k].vy)
		b[k].z += float64(0.01 * b[k].vz)
	}
}
func main() {
	n, err := strconv.Atoi(os.Args[1])
	if err != nil {
		panic(err)
	}
	b := []body{
		{0.0, 0.0, 0.0,
			-0.00038766340719874267, -0.0032753590371765707, 0.000023935734080003,
			39.47841760435743},
		{4.841431442464721, -1.1603200440274284, -0.10362204447112311,
			0.606326392995832, 2.81198684491626, -0.02521836165988763,
			0.03769367487038949},
		{8.34336671824458, 4.124798564124305, -0.4035234171143214,
			-1.0107743461787924, 1.8256623712304119, 0.008415761376584154,
			0.011286326131968767},
		{12.894369562139131, -15.111151401698631, -0.22330757889265573,
			1.0827910064415354, 0.8687130181696082, -0.010832637401363636,
			0.0017237240570597112},
		{15.379697114850917, -25.919314609987964, 0.17925877295037118,
			0.979090732243898, 0.5946989986476762, -0.034755955504078104,
			0.0020336868699246304},
	}
	for step := 0; step < n; step++ {
		advance(b)
	}
	fmt.Println(int64(math.Round(energy(b) * 1e6)))
}
