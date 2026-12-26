#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 2 || n > 100000000) return 1;
    uint8_t *marked = calloc(n + 1, 1);
    if (!marked) return 1;
    int count = 0;
    for (int i = 2; i <= n; i++) {
        if (marked[i]) continue;
        count++;
        if (i <= n / i)
            for (int j = i * i; j <= n; j += i) marked[j] = 1;
    }
    printf("%d\n", count);
    free(marked);
}
