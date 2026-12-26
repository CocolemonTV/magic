#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <pthread.h>
#include <inttypes.h>

typedef struct {
    int rounds;
    int64_t seed;
    int64_t sum;
} Job;

static void *work(void *arg) {
    Job *job = arg;
    int64_t x = job->seed, sum = 0;
    for (int i = 0; i < job->rounds; i++) {
        x = x * 48271 % 2147483647;
        sum += x;
    }
    job->sum = sum;
    return NULL;
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    Job jobs[8];
    pthread_t threads[8];
    for (int i = 0; i < 8; i++) {
        jobs[i] = (Job){n, i + 1, 0};
        if (pthread_create(&threads[i], NULL, work, &jobs[i])) return 1;
    }
    int64_t total = 0;
    for (int i = 0; i < 8; i++) {
        if (pthread_join(threads[i], NULL)) return 1;
        total += jobs[i].sum;
    }
    printf("%" PRId64 "\n", total);
}
