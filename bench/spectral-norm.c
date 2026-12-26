#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <math.h>

static void multiply(int n, const double *x, double *y, int transpose) {
    for (int i = 0; i < n; i++) {
        double sum = 0;
        for (int j = 0; j < n; j++) {
            int k = i + j;
            int d = k * (k + 1) / 2 + (transpose ? j : i) + 1;
            sum += x[j] / d;
        }
        y[i] = sum;
    }
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 1 || n > 2000) return 1;
    double *u = malloc(n * sizeof *u);
    double *v = malloc(n * sizeof *v);
    double *tmp = malloc(n * sizeof *tmp);
    if (!u || !v || !tmp) return 1;
    for (int i = 0; i < n; i++) u[i] = 1;
    for (int step = 0; step < 10; step++) {
        multiply(n, u, tmp, 0);
        multiply(n, tmp, v, 1);
        multiply(n, v, tmp, 0);
        multiply(n, tmp, u, 1);
    }
    double uv = 0, vv = 0;
    for (int i = 0; i < n; i++) {
        uv += u[i] * v[i];
        vv += v[i] * v[i];
    }
    printf("%lld\n", (long long)round(sqrt(uv / vv) * 1e9));
    free(u);
    free(v);
    free(tmp);
}
