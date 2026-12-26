#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <inttypes.h>

static int smaller(int x, int y) { return x < y ? x : y; }

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 1 || n > 10000000) return 1;
    uint64_t *a = malloc(n * sizeof *a);
    uint64_t *b = malloc(n * sizeof *b);
    if (!a || !b) return 1;
    uint64_t x = 42;
    for (int i = 0; i < n; i++) {
        x = x * UINT64_C(6364136223846793005) + UINT64_C(1442695040888963407);
        a[i] = x;
    }
    for (int w = 1; w < n; w *= 2) {
        for (int lo = 0; lo < n; lo += 2*w) {
            int mid = smaller(lo + w, n), hi = smaller(lo + 2*w, n);
            int i = lo, j = mid;
            for (int k = lo; k < hi; k++) {
                if (j == hi || (i < mid && a[i] <= a[j])) b[k] = a[i++];
                else b[k] = a[j++];
            }
        }
        uint64_t *tmp = a;
        a = b;
        b = tmp;
    }
    uint64_t sum = 0;
    for (int i = 0; i < n; i++) sum = sum * 31 + a[i];
    printf("%" PRIu64 "\n", sum);
    free(a);
    free(b);
}
