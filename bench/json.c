#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include <inttypes.h>
#include <string.h>

typedef enum { NUMBER, TEXT, FLAG, NIL, ARRAY, OBJECT } Kind;
typedef struct Value Value;
typedef struct { Value *items; size_t len, cap; } List;
struct Value {
    Kind kind;
    union {
        int64_t number;
        struct { size_t from, to; } text;
        int flag;
        List children;
    };
};

static void push(List *list, Value item) {
    if (list->len == list->cap) {
        list->cap = list->cap ? 2 * list->cap : 4;
        Value *more = realloc(list->items, list->cap * sizeof *more);
        if (!more) exit(1);
        list->items = more;
    }
    list->items[list->len++] = item;
}

static Value string(const char *s, size_t *i) {
    if (s[*i] != '"') exit(1);
    size_t from = ++*i;
    while (s[*i] != '"') {
        if (!s[*i]) exit(1);
        (*i)++;
    }
    size_t to = (*i)++;
    return (Value){TEXT, .text = {from, to}};
}

// Only the generated grammar. Object children alternate keys and values.
static Value parse(const char *s, size_t *i) {
    char ch = s[*i];
    if (ch == '"') return string(s, i);
    if (ch == '[' || ch == '{') {
        char end = ch == '[' ? ']' : '}';
        List children = {0};
        (*i)++;
        while (s[*i] != end) {
            if (children.len && s[(*i)++] != ',') exit(1);
            if (ch == '{') {
                push(&children, string(s, i));
                if (s[(*i)++] != ':') exit(1);
            }
            push(&children, parse(s, i));
        }
        (*i)++;
        return (Value){ch == '[' ? ARRAY : OBJECT, .children = children};
    }
    if (ch == 't' || ch == 'f' || ch == 'n') {
        const char *literal = ch == 't' ? "true" : ch == 'f' ? "false" : "null";
        size_t len = strlen(literal);
        if (strncmp(s + *i, literal, len)) exit(1);
        *i += len;
        return (Value){ch == 'n' ? NIL : FLAG, .flag = ch == 't'};
    }
    if (ch == '-') (*i)++;
    int64_t x = 0;
    size_t start = *i;
    while (s[*i] >= '0' && s[*i] <= '9') {
        x = x * 10 + (s[*i] - '0');
        (*i)++;
    }
    if (*i == start) exit(1);
    return (Value){NUMBER, .number = ch == '-' ? -x : x};
}

static int64_t sum(const Value *v) {
    if (v->kind == NUMBER) return v->number;
    int64_t total = 0;
    if (v->kind == ARRAY || v->kind == OBJECT)
        for (size_t i = 0; i < v->children.len; i++) total += sum(&v->children.items[i]);
    return total;
}

static void release(Value v) {
    if (v.kind != ARRAY && v.kind != OBJECT) return;
    for (size_t i = 0; i < v.children.len; i++) release(v.children.items[i]);
    free(v.children.items);
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    int n = atoi(argv[1]);
    if (n < 1 || n > 500000) return 1;
    char *text = malloc(40 * n + 2);
    if (!text) return 1;
    size_t len = 0;
    text[len++] = '[';
    for (int row = 0; row < n; row++) {
        if (row) text[len++] = ',';
        memcpy(text + len, "{\"id\":", 6);
        len += 6;
        for (int d = 100000; d; d /= 10) text[len++] = '0' + (100000 + row) / d % 10;
        const char tail[] = ",\"v\":[-17,true,null,\"abc\"]}";
        memcpy(text + len, tail, sizeof tail - 1);
        len += sizeof tail - 1;
    }
    text[len++] = ']';
    text[len] = 0;
    size_t i = 0;
    Value root = parse(text, &i);
    if (i != len) return 1;
    printf("%" PRId64 "\n", sum(&root));
    release(root);
    free(text);
}
