#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <inttypes.h>

typedef struct Node {
    struct Node *left, *right;
} Node;

static Node *tree(int depth) {
    Node *p = malloc(sizeof *p);
    if (!p) exit(1);
    p->left = depth ? tree(depth - 1) : NULL;
    p->right = depth ? tree(depth - 1) : NULL;
    return p;
}

static int check(const Node *p) {
    if (!p->left) return 1;
    return 1 + check(p->left) + check(p->right);
}

static void release(Node *p) {
    if (p->left) {
        release(p->left);
        release(p->right);
    }
    free(p);
}

static int temporary(int depth) {
    Node *p = tree(depth);
    int count = check(p);
    release(p);
    return count;
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 4 || n > 18) return 1;
    int64_t sum = temporary(n + 1);
    Node *long_lived = tree(n);
    for (int depth = 4; depth <= n; depth += 2) {
        int iterations = 1 << (n - depth + 4);
        for (int i = 0; i < iterations; i++) sum += temporary(depth);
    }
    printf("%" PRId64 "\n", sum + check(long_lived));
    release(long_lived);
}
