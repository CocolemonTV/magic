#ifndef MAGIC_RUNTIME_H
#define MAGIC_RUNTIME_H
#define _POSIX_C_SOURCE 200809L
#define _DEFAULT_SOURCE 1
#define _DARWIN_C_SOURCE 1
#define _XOPEN_SOURCE 700
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <float.h>
#include <inttypes.h>
#include <math.h>
#include <pthread.h>
#include <signal.h>
#include <spawn.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#if defined(__GNUC__)
#pragma GCC diagnostic ignored "-Wunused-function"
#pragma GCC diagnostic ignored "-Wunused-parameter"
#pragma GCC diagnostic ignored "-Wunused-variable"
#pragma GCC diagnostic ignored "-Wunused-but-set-variable"
#endif
#define M_RARE(x) __builtin_expect(!!(x), 0)
#define M_COLD __attribute__((cold)) _Noreturn
#define M_STR(s) ((MStr){(uint8_t *)(s), (int64_t)(sizeof(s)-1), 0})

typedef struct { uint8_t *ptr; int64_t len, cap; } MStr;
typedef struct { MStr *ptr; int64_t len, cap; } MStrings;
typedef struct { const char *file; int line; } MAt;
static const MAt m_runtime = {"<runtime>", 1};
static int m_argc;
static char **m_argv;
static uint64_t m_seed;

// The compiler uses these through extern. No C strings escape to Magic.
static int32_t m_program_byte(int64_t i) {
    if (!m_argc || i < 0 || (uint64_t)i >= strlen(m_argv[0])) return -1;
    return (unsigned char)m_argv[0][i];
}

static bool m_new_folder(const char *path) { return !mkdir(path, 0700); }

// Save the compiler's output so Magic can print the source location first.
static int32_t m_capture(int32_t fd, const char *path) {
    int output = open(path, O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (output < 0) return -1;
    int saved = fcntl(fd, F_DUPFD_CLOEXEC, 3);
    if (saved >= 0 && dup2(output, fd) < 0) {
        close(saved);
        saved = -1;
    }
    close(output);
    return saved;
}

static bool m_same_file(const char *a, const char *b) {
    struct stat x, y;
    return !stat(a, &x) && !stat(b, &y) && x.st_dev == y.st_dev && x.st_ino == y.st_ino;
}

static double m_modified(const char *path) {
    struct stat info;
    if (stat(path, &info) || !S_ISREG(info.st_mode)) return -1;
#ifdef __APPLE__
    struct timespec t = info.st_mtimespec;
#else
    struct timespec t = info.st_mtim;
#endif
    return (double)t.tv_sec + 1e-9*t.tv_nsec;
}

static bool m_darwin(void) {
#ifdef __APPLE__
    return true;
#else
    return false;
#endif
}

static bool m_arm64(void) {
#ifdef __aarch64__
    return true;
#else
    return false;
#endif
}

static void m_out(FILE *out, MStr s, bool newline) {
    flockfile(out);
    if (s.len) fwrite(s.ptr, 1, (size_t)s.len, out);
    if (newline) putc('\n', out);
    funlockfile(out);
}

static M_COLD void m_trap(MStr why, MAt at) {
    fflush(stdout);
    flockfile(stderr);
    fputs("trapped: ", stderr);
    m_out(stderr, why, false);
    fprintf(stderr, "\n  at %s:%d\n", at.file, at.line);
    funlockfile(stderr);
    fflush(NULL);
    _exit(70);   // not exit: a stopped program has not given its memory back, and Linux would call that a leak
}

#define M_TRAP(s, at) m_trap(M_STR(s), at)
static M_COLD void m_oom(MAt at) { M_TRAP("out of memory", at); }
static M_COLD void m_overflow(MAt at) { M_TRAP("integer overflow", at); }
static M_COLD void m_bad_index(int64_t i, int64_t len, const char *kind, MAt at) {
    char msg[160];
    snprintf(msg, sizeof msg, "index %" PRId64 " is past the end of %s of %" PRId64, i, kind, len);
    m_trap((MStr){(uint8_t *)msg, (int64_t)strlen(msg), 0}, at);
}

static inline int64_t m_index(int64_t i, int64_t len, const char *kind, MAt at) {
    if (M_RARE((uint64_t)i >= (uint64_t)len)) m_bad_index(i, len, kind, at);
    return i;
}

static inline void m_slice(int64_t lo, int64_t hi, int64_t len, MAt at) {
    if (M_RARE(lo < 0 || hi < lo || hi > len)) M_TRAP("slice out of bounds", at);
}

#ifdef MAGIC_LEAKS
static _Atomic int64_t m_live;
#define M_COUNT(n) atomic_fetch_add_explicit(&m_live, (n), memory_order_relaxed)
#else
#define M_COUNT(n) ((void)0)
#endif

static int m_finish(int code) {
    fflush(stdout);
#ifdef MAGIC_LEAKS
    int64_t n = atomic_load(&m_live);
    if (n) {
        fprintf(stderr, "leaked %" PRId64 "\n", n);
        return 71;
    }
#endif
    return code;
}

static inline int64_t m_add_len(int64_t a, int64_t b, MAt at) {
    int64_t n;
    if (M_RARE(b < 0 || __builtin_add_overflow(a, b, &n))) m_oom(at);
    return n;
}

static inline void *m_alloc(void *old, int64_t n, size_t size, MAt at) {
    if (M_RARE((uint64_t)n > PTRDIFF_MAX / size)) m_oom(at);
    if (!old) M_COUNT(1);
    void *p = realloc(old, n ? (size_t)n * size : 1);
    if (M_RARE(!p)) m_oom(at);
    return p;
}

static inline void m_free(void *p) {
    if (p) {
        M_COUNT(-1);
        free(p);
    }
}

static inline int64_t m_capacity(int64_t cap, int64_t n, MAt at) {
    if (M_RARE(n < 0)) M_TRAP("negative size", at);
    int64_t c = cap ? cap : 8;
    while (c < n) c = m_add_len(c, c, at);
    return c;
}

// The index is twice as large as the dense entry array. Zero is an empty slot.
static inline uint64_t m_mix(uint64_t x) {
    x ^= x >> 30;
    x *= UINT64_C(0xbf58476d1ce4e5b9);
    x ^= x >> 27;
    x *= UINT64_C(0x94d049bb133111eb);
    return x ^ (x >> 31);
}

static inline uint64_t m_hash_str(MStr s) {
    uint64_t h = m_seed ^ (uint64_t)s.len, word;
    while (s.len >= 8) {
        memcpy(&word, s.ptr, 8);
        h = m_mix(h ^ word);
        s.ptr += 8;
        s.len -= 8;
    }
    // Fixed-size loads keep short keys out of the general memcpy path.
    word = 0;
    if (s.len >= 4) {
        uint32_t first, last;
        memcpy(&first, s.ptr, 4);
        memcpy(&last, s.ptr + (s.len-4), 4);
        word = ((uint64_t)first << 32) | last;
    } else if (s.len) {
        word = ((uint64_t)s.ptr[0] << 16) | ((uint64_t)s.ptr[s.len/2] << 8) | s.ptr[s.len-1];
    }
    return m_mix(h ^ word);
}

static inline int64_t m_probe(const int64_t *table, int64_t cap, uint64_t h) {
    uint64_t mask = (uint64_t)cap * 2 - 1;
    while (table[h & mask]) ++h;
    return (int64_t)(h & mask);
}

// Deferred heap edges keep destruction of recursive values off the C stack.
typedef struct MStack MStack;
typedef void (*MStep)(MStack *, void *);
typedef struct { MStep step; void *value; } MJob;
struct MStack { MJob *ptr; int64_t len, cap; };

static void m_grow_stack(MStack *s) {
    s->cap = m_capacity(s->cap, s->len + 1, m_runtime);
    s->ptr = m_alloc(s->ptr, s->cap, sizeof(MJob), m_runtime);
}

static inline void m_defer(MStack *s, MStep fn, void *value) {
    if (M_RARE(s->len == s->cap)) m_grow_stack(s);
    s->ptr[s->len++] = (MJob){fn, value};
}

static void m_release(MStack *s, void *value) { m_free(value); }
static inline void m_drain(MStack *s) {
    while (s->len) {
        MJob job = s->ptr[--s->len];
        job.step(s, job.value);
    }
    m_free(s->ptr);
}

static inline MStr m_bytes(const char *p) {
    return (MStr){(uint8_t *)p, (int64_t)strlen(p), 0};
}

static inline void m_str_free(MStr *s) {
    if (s->cap) m_free(s->ptr);
}

static inline MStr m_sub(MStr s, int64_t a, int64_t b) {
    return (MStr){a ? s.ptr + a : s.ptr, b-a, 0};
}

static inline void m_reserve(MStr *s, int64_t n, MAt at) {
    if (M_RARE(n < 0)) M_TRAP("negative size", at);
    if (n <= s->cap || (!s->cap && n <= s->len)) return;
    int64_t cap = m_capacity(s->cap, n, at);
    uint8_t *p = m_alloc(s->cap ? s->ptr : NULL, cap, 1, at);
    if (!s->cap && s->len) memcpy(p, s->ptr, (size_t)s->len);
    s->ptr = p;
    s->cap = cap;
}

static inline void m_byte(MStr *s, uint8_t b, MAt at) {
    if (M_RARE(s->len >= s->cap)) m_reserve(s, m_add_len(s->len, 1, at), at);
    s->ptr[s->len++] = b;
}

static inline void m_append(MStr *restrict s, MStr a, MAt at) {
    if (!a.len) return;
    int64_t n = m_add_len(s->len, a.len, at);
    if (n > s->cap) m_reserve(s, n, at);
    memcpy(s->ptr + s->len, a.ptr, (size_t)a.len);
    s->len = n;
}

static void m_push_char(MStr *s, int64_t code, MAt at) {
    if ((uint64_t)code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
        M_TRAP("invalid Unicode code point", at);
    if (code < 0x80) {
        m_byte(s, (uint8_t)code, at);
        return;
    }
    uint8_t bytes[4];
    int n = code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    for (int i = n - 1; i > 0; --i) {
        bytes[i] = 0x80 | (code & 63);
        code >>= 6;
    }
    bytes[0] = (n == 2 ? 0xc0 : n == 3 ? 0xe0 : 0xf0) | code;
    m_append(s, (MStr){bytes, n, 0}, at);
}

static inline MStr m_cat(MStr a, MStr b, MAt at) {
    MStr s = {0};
    m_reserve(&s, m_add_len(a.len, b.len, at), at);
    m_append(&s, a, at);
    m_append(&s, b, at);
    return s;
}

static inline MStr m_copy(MStr s, MAt at) {
    return m_cat(s, (MStr){0}, at);
}

// A slice on the right of += can point into the buffer about to grow.
static inline void m_extend(MStr *s, MStr a, MAt at) {
    uintptr_t offset = (uintptr_t)a.ptr - (uintptr_t)s->ptr;
    if (a.len && offset < (uintptr_t)s->len) {
        int64_t n = m_add_len(s->len, a.len, at);
        m_reserve(s, n, at);
        memcpy(s->ptr+s->len, s->ptr+offset, (size_t)a.len);
        s->len = n;
    } else m_append(s, a, at);
}

static inline int m_cmp(MStr a, MStr b) {
    int64_t n = a.len < b.len ? a.len : b.len;
    int c = n ? memcmp(a.ptr, b.ptr, (size_t)n) : 0;
    return c ? c : (a.len > b.len) - (a.len < b.len);
}

static inline bool m_same(MStr a, MStr b) {
    return a.len == b.len && (!a.len || !memcmp(a.ptr, b.ptr, (size_t)a.len));
}

static inline int64_t m_find(MStr s, MStr needle) {
    if (!needle.len) return 0;
    for (int64_t i = 0; i <= s.len - needle.len; i++) {
        const uint8_t *p = memchr(s.ptr+i, *needle.ptr, (size_t)(s.len-needle.len-i+1));
        if (!p) return -1;
        i = p - s.ptr;
        if (needle.len == 1 || !memcmp(p, needle.ptr, (size_t)needle.len)) return i;
    }
    return -1;
}

static inline bool m_space(uint8_t c) { return c == ' ' || (c >= 9 && c <= 13); }
static MStr m_trim(MStr s) {
    int64_t i = 0;
    while (i < s.len && m_space(s.ptr[i])) i++;
    while (i < s.len && m_space(s.ptr[s.len-1])) s.len--;
    return m_sub(s, i, s.len);
}

static MStr m_case(MStr s, bool upper, MAt at) {
    MStr r = m_copy(s, at);
    int lo = upper ? 'a' : 'A';
    for (int64_t i = 0; i < r.len; i++)
        if (r.ptr[i] >= lo && r.ptr[i] < lo + 26) r.ptr[i] ^= 32;
    return r;
}

static MStr m_repeat(MStr s, int64_t n, MAt at) {
    int64_t len;
    if (n < 0) M_TRAP("negative repeat count", at);
    if (__builtin_mul_overflow(s.len, n, &len)) m_oom(at);
    MStr r = {0};
    if (!len) return r;
    m_reserve(&r, len, at);
    for (int64_t i = 0; i < n; i++) m_append(&r, s, at);
    return r;
}

static MStr m_replace(MStr s, MStr a, MStr b, MAt at) {
    MStr r = {0};
    if (!a.len) {
        m_append(&r, b, at);
        for (int64_t i = 0; i < s.len; i++) {
            m_byte(&r, s.ptr[i], at);
            m_append(&r, b, at);
        }
        return r;
    }
    int64_t i;
    while ((i = m_find(s, a)) >= 0) {
        m_append(&r, m_sub(s, 0, i), at);
        m_append(&r, b, at);
        s = m_sub(s, i+a.len, s.len);
    }
    m_append(&r, s, at);
    return r;
}

static void m_push_string(MStrings *r, MStr value, MAt at) {
    if (r->len == r->cap) {
        r->cap = m_capacity(r->cap, r->len+1, at);
        r->ptr = m_alloc(r->ptr, r->cap, sizeof(MStr), at);
    }
    r->ptr[r->len++] = value;
}

static MStrings m_split(MStr s, MStr sep, bool lines, MAt at) {
    MStrings r = {0};
    if (!sep.len) {
        for (int64_t i = 0; i < s.len; i++) m_push_string(&r, m_copy(m_sub(s,i,i+1), at), at);
        return r;
    }
    int64_t i;
    while ((i = m_find(s, sep)) >= 0) {
        int64_t n = i - (lines && i && s.ptr[i-1]=='\r');
        m_push_string(&r, m_copy(m_sub(s,0,n), at), at);
        s = m_sub(s, i+sep.len, s.len);
    }
    if (s.len || !lines) m_push_string(&r, m_copy(s, at), at);
    return r;
}

static MStr m_join(MStrings xs, MStr sep, MAt at) {
    MStr s = {0};
    for (int64_t i = 0; i < xs.len; i++) {
        if (i) m_append(&s, sep, at);
        m_append(&s, xs.ptr[i], at);
    }
    return s;
}

static inline char *m_cstr(MStr s, MAt at) {
    char *p = m_alloc(NULL, m_add_len(s.len, 1, at), 1, at);
    if (s.len) memcpy(p, s.ptr, (size_t)s.len);
    p[s.len] = 0;
    return p;
}

static bool m_number(MStr s, int64_t *i, double *f, MAt at) {
    // C would also take spaces in front, hex, inf and nan.
    for (int64_t k = 0; k < s.len; k++)
        if (!memchr("+-.0123456789eE", s.ptr[k], 15)) return false;
    char *p = m_cstr(s, at), *end;
    errno = 0;
    if (i) *i = strtoll(p, &end, 10);
    else *f = strtod(p, &end);
    // Underflow may set ERANGE even when the result rounds to zero.
    bool ok = end != p && end == p+s.len &&
              (i ? !errno : isfinite(*f) && (!errno || errno == ERANGE));
    m_free(p);
    return ok;
}

static inline MStr m_digits(char buf[32], uint64_t n, bool negative) {
    char *p = buf + 32;
    if (negative) n = 0 - n;
    do {
        *--p = (char)('0' + n % 10);
        n /= 10;
    } while (n);
    if (negative) *--p = '-';
    return (MStr){(uint8_t *)p, buf+32-p, 0};
}

static MStr m_float(char buf[64], double x, bool narrow) {
    if (isnan(x)) return M_STR("nan");
    if (isinf(x)) return x < 0 ? M_STR("-inf") : M_STR("inf");
    for (int n = narrow ? 6 : 15; n <= (narrow ? 9 : 17); n++) {
        snprintf(buf, 64, "%.*g", n, x);
        if ((narrow ? (double)strtof(buf, NULL) : strtod(buf, NULL)) == x) break;
    }
    if (!strpbrk(buf, ".eE")) strcat(buf, ".0");
    return m_bytes(buf);
}

static void m_quote(MStr *out, MStr s, MAt at) {
    static const char hex[] = "0123456789abcdef";
    m_byte(out, '"', at);
    for (int64_t i = 0; i < s.len; i++) {
        uint8_t b = s.ptr[i];
        switch (b) {
        case '\n': m_append(out, M_STR("\\n"), at); break;
        case '\t': m_append(out, M_STR("\\t"), at); break;
        case '\r': m_append(out, M_STR("\\r"), at); break;
        case '\0': m_append(out, M_STR("\\0"), at); break;
        case '"': case '\\': m_byte(out, '\\', at); m_byte(out, b, at); break;
        default:
            if (b < 32 || b == 127) {
                m_append(out, M_STR("\\x"), at);
                m_byte(out, hex[b >> 4], at);
                m_byte(out, hex[b & 15], at);
            } else m_byte(out, b, at);
        }
    }
    m_byte(out, '"', at);
}

static MStrings m_args(MAt at) {
    MStrings r = {0};
    for (int i = 1; i < m_argc; i++) m_push_string(&r, m_copy(m_bytes(m_argv[i]), at), at);
    return r;
}

static double m_clock(void) {
    struct timespec t = {0};
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec + t.tv_nsec * 1e-9;
}

static bool m_read_line(MStr *s, MAt at) {
    if (isatty(STDIN_FILENO)) fflush(stdout);
    flockfile(stdin);
    int c;
    while ((c = getc_unlocked(stdin)) != EOF && c != '\n') m_byte(s, (uint8_t)c, at);
    funlockfile(stdin);
    if (c == EOF && !s->len) return false;
    if (c == '\n' && s->len && s->ptr[s->len-1] == '\r') s->len--;
    return true;
}

static MStr m_read_all(FILE *in, MAt at) {
    if (in == stdin && isatty(STDIN_FILENO)) fflush(stdout);
    MStr s = {0};
    uint8_t buf[16384];
    size_t n;
    while ((n = fread(buf, 1, sizeof buf, in)))
        m_append(&s, (MStr){buf, (int64_t)n, 0}, at);
    return s;
}

static bool m_has_zero(MStr s) {
    return s.len && memchr(s.ptr, 0, (size_t)s.len);
}

static int m_file(MStr path, const char *mode, MStr *read_into, const MStr *write_from, MAt at) {
    if (m_has_zero(path)) return EINVAL;
    char *p = m_cstr(path, at);
    FILE *f = fopen(p, mode);
    int err = f ? 0 : errno;
    m_free(p);
    if (!f) return err;
    if (read_into) *read_into = m_read_all(f, at);
    else if (write_from->len) fwrite(write_from->ptr, 1, (size_t)write_from->len, f);
    if (ferror(f)) err = errno ? errno : EIO;
    if (fclose(f) && !err) err = errno;
    if (err && read_into) m_str_free(read_into);
    return err;
}

static bool m_is_file(MStr path, MAt at) {
    if (m_has_zero(path)) return false;
    char *p = m_cstr(path, at);
    struct stat info;
    bool ok = !stat(p, &info) && S_ISREG(info.st_mode);
    m_free(p);
    return ok;
}

static int m_make_folder(MStr path, MAt at) {
    if (m_has_zero(path)) return EINVAL;
    char *p = m_cstr(path, at);
    int err = mkdir(p, 0777) ? errno : 0;
    struct stat info;
    if (err == EEXIST && !stat(p, &info) && S_ISDIR(info.st_mode)) err = 0;
    m_free(p);
    return err;
}

static int m_remove_file(MStr path, MAt at) {
    if (m_has_zero(path)) return EINVAL;
    char *p = m_cstr(path, at);
    int err = unlink(p) ? errno : 0;
    m_free(p);
    return err;
}

static int m_by_name(const void *a, const void *b) {
    return m_cmp(*(const MStr *)a, *(const MStr *)b);
}

static int m_list_folder(MStr path, MStrings *out, MAt at) {
    if (m_has_zero(path)) return EINVAL;
    char *p = m_cstr(path, at);
    DIR *dir = opendir(p);
    int err = dir ? 0 : errno;
    m_free(p);
    if (!dir) return err;
    for (;;) {
        errno = 0;
        struct dirent *entry = readdir(dir);
        if (!entry) { err = errno; break; }
        const char *name = entry->d_name;
        if (strcmp(name, ".") && strcmp(name, ".."))
            m_push_string(out, m_copy(m_bytes(name), at), at);
    }
    if (closedir(dir) && !err) err = errno;
    if (err) {
        for (int64_t i = 0; i < out->len; ++i) m_str_free(&out->ptr[i]);
        m_free(out->ptr);
    } else if (out->len > 1) qsort(out->ptr, (size_t)out->len, sizeof(MStr), m_by_name);
    return err;
}

static bool m_env(MStr name, MStr *out, MAt at) {
    if (!name.len || m_has_zero(name) || memchr(name.ptr, '=', (size_t)name.len)) return false;
    char *p = m_cstr(name, at);
    const char *value = getenv(p);
    if (value) *out = m_copy(m_bytes(value), at);
    m_free(p);
    return value != NULL;
}

// Search PATH explicitly so a file without an executable header never goes to a shell.
static int m_spawn(pid_t *pid, char **argv, MAt at) {
    extern char **environ;
    if (strchr(argv[0], '/')) return posix_spawn(pid, argv[0], NULL, NULL, argv, environ);
    const char *path = getenv("PATH");
    if (!path) path = "/usr/bin:/bin";
    MStr file = {0};
    int err = ENOENT;
    for (;;) {
        const char *end = strchr(path, ':');
        int64_t n = end ? end-path : (int64_t)strlen(path);
        file.len = 0;
        if (n) {
            m_append(&file, (MStr){(uint8_t *)path, n, 0}, at);
            m_byte(&file, '/', at);
        }
        m_append(&file, m_bytes(argv[0]), at);
        m_byte(&file, 0, at);
        int rc = posix_spawn(pid, (char *)file.ptr, NULL, NULL, argv, environ);
        if (rc == EACCES) err = rc;
        else if (rc != ENOENT && rc != ENOTDIR) { err = rc; break; }
        if (!end) break;
        path = end+1;
    }
    m_str_free(&file);
    return err;
}

static int m_run(MStr program, MStrings args, int64_t *code, MAt at) {
    if (m_has_zero(program)) return EINVAL;
    if (!program.len) return ENOENT;
    for (int64_t i = 0; i < args.len; ++i) if (m_has_zero(args.ptr[i])) return EINVAL;
    char **argv = m_alloc(NULL, m_add_len(args.len, 2, at), sizeof *argv, at);
    argv[0] = m_cstr(program, at);
    for (int64_t i = 0; i < args.len; ++i) argv[i+1] = m_cstr(args.ptr[i], at);
    argv[args.len+1] = NULL;
    fflush(stdout);
    pid_t pid;
    int err = m_spawn(&pid, argv, at);
    for (int64_t i = 0; i <= args.len; ++i) m_free(argv[i]);
    m_free(argv);
    if (err) return err;
    int status;
    while (waitpid(pid, &status, 0) < 0) if (errno != EINTR) return errno;
    if (WIFEXITED(status)) *code = WEXITSTATUS(status);
    else if (WIFSIGNALED(status)) *code = 128 + WTERMSIG(status);
    else return EIO;
    return 0;
}

static MStr m_reason(int err, MAt at) {
    char buf[256];
    if (strerror_r(err, buf, sizeof buf)) return M_STR("I/O error");
    return m_copy(m_bytes(buf), at);
}

#if defined(__has_feature)
#if __has_feature(address_sanitizer)
#define M_ASAN
#endif
#endif
#if defined(SA_ONSTACK) && !defined(M_ASAN) && !defined(__SANITIZE_ADDRESS__)
static void m_stack_signal(int sig) {
    static const char msg[] = "trapped: stack overflow\n  at <runtime>:1\n";
    ssize_t sent = write(STDERR_FILENO, msg, sizeof msg - 1);
    (void)sent;
    _Exit(70);
}
static void m_stack_init(bool first) {
    static _Thread_local unsigned char memory[65536];
    stack_t stack = {.ss_sp = memory, .ss_size = sizeof memory};
    if (sigaltstack(&stack, NULL) || !first) return;
    struct sigaction action = {0};
    sigemptyset(&action.sa_mask);
    action.sa_handler = m_stack_signal;
    action.sa_flags = SA_ONSTACK;
    sigaction(SIGSEGV, &action, NULL);
    sigaction(SIGBUS, &action, NULL);
}
#else
static void m_stack_init(bool first) {}
#endif

static void m_start(int argc, char **argv) {
    static char output[65536];
    setvbuf(stdout, output, _IOFBF, sizeof output);
    m_argc = argc;
    m_argv = argv;
    m_stack_init(true);
    const char *fixed = getenv("MAGIC_SEED");
    if (fixed) m_seed = strtoull(fixed, NULL, 0);
    else {
#if defined(__APPLE__) || defined(__FreeBSD__) || defined(__OpenBSD__)
        arc4random_buf(&m_seed, sizeof m_seed);
#elif defined(__linux__)
        if (getentropy(&m_seed, sizeof m_seed)) M_TRAP("no random seed", m_runtime);
#else
        m_seed = m_mix((uint64_t)time(NULL) ^ (uint64_t)getpid() ^ (uintptr_t)&m_seed);
#endif
    }
}

#endif
