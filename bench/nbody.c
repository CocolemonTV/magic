#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <math.h>
#pragma STDC FP_CONTRACT OFF

typedef struct { double x, y, z, vx, vy, vz, mass; } Body;

static double energy(const Body *b) {
    double e = 0;
    for (int i = 0; i < 5; i++) {
        Body a = b[i];
        e += 0.5 * a.mass * (a.vx*a.vx + a.vy*a.vy + a.vz*a.vz);
        for (int j = i + 1; j < 5; j++) {
            double x = a.x - b[j].x, y = a.y - b[j].y, z = a.z - b[j].z;
            e -= a.mass * b[j].mass / sqrt(x*x + y*y + z*z);
        }
    }
    return e;
}

static void advance(Body *b) {
    for (int i = 0; i < 5; i++) {
        for (int j = i + 1; j < 5; j++) {
            double x = b[i].x - b[j].x, y = b[i].y - b[j].y, z = b[i].z - b[j].z;
            double d = x*x + y*y + z*z;
            double scale = 0.01 / (d * sqrt(d));
            double left = b[j].mass * scale, right = b[i].mass * scale;
            b[i].vx -= x * left;
            b[i].vy -= y * left;
            b[i].vz -= z * left;
            b[j].vx += x * right;
            b[j].vy += y * right;
            b[j].vz += z * right;
        }
    }
    for (int k = 0; k < 5; k++) {
        b[k].x += 0.01 * b[k].vx;
        b[k].y += 0.01 * b[k].vy;
        b[k].z += 0.01 * b[k].vz;
    }
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    // Positions, velocities and masses in AU, years and solar units, with zero net momentum.
    Body b[] = {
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
             0.0020336868699246304}
    };
    for (int step = 0; step < n; step++) advance(b);
    printf("%lld\n", (long long)round(energy(b) * 1e6));
}
