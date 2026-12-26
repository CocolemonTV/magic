#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <inttypes.h>
#pragma STDC FP_CONTRACT OFF

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    int64_t checksum = 0;
    for (int y = 0; y < n; y++) {
        double ci = 2.0 * y / n - 1.0;
        for (int x = 0; x < n; x++) {
            double cr = 2.0 * x / n - 1.5;
            double a = 0, b = 0;
            int k = 0;
            while (k < 50 && a*a + b*b <= 4.0) {
                double next = a*a - b*b + cr;
                b = 2.0*a*b + ci;
                a = next;
                k++;
            }
            checksum += k;
        }
    }
    printf("%" PRId64 "\n", checksum);
}
