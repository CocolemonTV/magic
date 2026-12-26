#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 1 || n > 300) return 1;
    int len = n * n;
    double *a = malloc(len * sizeof *a);
    double *b = malloc(len * sizeof *b);
    double *out = malloc(len * sizeof *out);
    if (!a || !b || !out) return 1;
    for (int i = 0; i < len; i++) {
        a[i] = (i % 17) / 16.0;
        b[i] = (i % 13) / 2048.0;
    }
    for (int round = 0; round < 3; round++) {
        for (int row = 0; row < len; row += n) {
            for (int j = 0; j < n; j++) {
                double dot = 0;
                for (int k = 0; k < n; k++)
                    dot += a[row + k] * b[k * n + j];
                out[row + j] = dot;
            }
        }
        double *tmp = a;
        a = out;
        out = tmp;
    }
    double sum = 0;
    for (int i = 0; i < len; i++) sum += a[i];
    printf("%lld\n", (long long)(sum * 1000000));
    free(a);
    free(b);
    free(out);
}
