#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <string.h>

typedef struct {
    char word[5];
    int count;
} Entry;

// At most 4096 distinct words, so probing always reaches an empty slot.
static void add(Entry *table, const char *word) {
    uint32_t hash = 2166136261u;
    for (int k = 0; k < 4; k++) hash = (hash ^ word[k]) * 16777619u;
    unsigned i = hash % 8192;
    while (table[i].count && memcmp(table[i].word, word, 4))
        i = (i + 1) % 8192;
    if (!table[i].count) memcpy(table[i].word, word, 4);
    table[i].count++;
}

static int before(Entry a, Entry b) {
    return a.count > b.count || (a.count == b.count && strcmp(a.word, b.word) < 0);
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 10 || n > 10000000) return 1;
    char *text = malloc(5 * n);
    Entry *table = calloc(8192, sizeof *table);
    if (!text || !table) return 1;
    int64_t x = 42;
    for (int i = 0; i < n; i++) {
        x = x * 48271 % 2147483647;
        for (int k = 0; k < 4; k++) text[5*i + k] = 'a' + ((x >> (3*k)) & 7);
        text[5*i + 4] = ' ';
    }
    int start = 0;
    for (int i = 0; i < 5*n; i++) {
        if (text[i] != ' ') continue;
        add(table, text + start);
        start = i + 1;
    }
    Entry top[10] = {0};
    for (int i = 0; i < 8192; i++) {
        Entry next = table[i];
        if (!next.count) continue;
        for (int k = 0; k < 10; k++) {
            if (!before(next, top[k])) continue;
            Entry tmp = top[k];
            top[k] = next;
            next = tmp;
        }
    }
    for (int k = 0; k < 10; k++) printf("%d %s\n", top[k].count, top[k].word);
    free(table);
    free(text);
}
