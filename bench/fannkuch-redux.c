#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <string.h>

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 1 || n > 12) return 1;
    int64_t *p = malloc(n * sizeof *p);
    int64_t *q = malloc(n * sizeof *q);
    int64_t *count = calloc(n, sizeof *count);
    if (!p || !q || !count) return 1;
    for (int i = 0; i < n; i++) p[i] = i;
    int sign = 1, sum = 0, best = 0;
    for (;;) {
        memcpy(q, p, n * sizeof *q);
        int flips = 0;
        while (q[0]) {
            for (int i = 0, j = q[0]; i < j; i++, j--) {
                int64_t tmp = q[i];
                q[i] = q[j];
                q[j] = tmp;
            }
            flips++;
        }
        sum += sign * flips;
        sign = -sign;
        if (flips > best) best = flips;
        int r = 1;
        while (r < n) {
            int64_t first = p[0];
            for (int i = 0; i < r; i++) p[i] = p[i + 1];
            p[r] = first;
            if (++count[r] <= r) break;
            count[r++] = 0;
        }
        if (r == n) break;
    }
    printf("%d %d\n", sum, best);
    free(p);
    free(q);
    free(count);
}
