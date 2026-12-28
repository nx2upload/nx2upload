// See include/libc.h.
#include "libc.h"

#define HOST(name) __attribute__((import_module("sd"), import_name(#name)))
HOST(stat) int host_stat(const char *path, long long *size);
HOST(list) int host_list(const char *path, char *out, int cap);
HOST(open) int host_open(const char *path, int mode);
HOST(read) int host_read(int fd, void *p, int n);
HOST(write) int host_write(int fd, const void *p, int n);
HOST(close) int host_close(int fd);
HOST(remove) int host_remove(const char *path);
HOST(rename) int host_rename(const char *from, const char *to);
HOST(mkdir) int host_mkdir(const char *path);
HOST(rmdir) int host_rmdir(const char *path);
HOST(now) double host_now(void);

int errno;
static int result(int r) { if (r < 0) { errno = -r; return -1; } return r; }

// ---- memory: free lists by power of two, on top of a growing heap
extern unsigned char __heap_base;
static uintptr_t g_top;
typedef struct Block { size_t cls; struct Block *next; } Block; // 8 bytes, then the data
static Block *g_free[32];
void *malloc(size_t n) {
    size_t cls = 4;
    if (n > (1u << 30)) return NULL;
    while (((size_t)1 << cls) < n) cls++;
    if (g_free[cls]) { Block *b = g_free[cls]; g_free[cls] = b->next; return b + 1; }
    if (!g_top) g_top = ((uintptr_t)&__heap_base + 15) & ~(uintptr_t)15;
    uintptr_t at = g_top, end = at + 16 + ((uintptr_t)1 << cls);
    size_t have = (size_t)__builtin_wasm_memory_size(0) << 16;
    if (end > have && __builtin_wasm_memory_grow(0, (end - have + 65535) >> 16) == (size_t)-1) return NULL;
    g_top = end;
    Block *b = (Block *)(at + 8);
    b->cls = cls;
    return b + 1;
}
void free(void *p) { if (!p) return; Block *b = (Block *)p - 1; b->next = g_free[b->cls]; g_free[b->cls] = b; }
void *calloc(size_t n, size_t m) { if (m && n > (size_t)-1 / m) return NULL; void *p = malloc(n * m); if (p) memset(p, 0, n * m); return p; }
void *realloc(void *p, size_t n) {
    if (!p) return malloc(n);
    size_t have = (size_t)1 << ((Block *)p - 1)->cls;
    if (n <= have) return p;
    void *q = malloc(n);
    if (q) { memcpy(q, p, have); free(p); }
    return q;
}

// ---- text. No builtins here, or the compiler turns these loops into calls to themselves.
void *memcpy(void *d, const void *s, size_t n) { __builtin_memcpy(d, s, n); return d; } // -mbulk-memory: one instruction
void *memmove(void *d, const void *s, size_t n) { __builtin_memmove(d, s, n); return d; }
void *memset(void *d, int c, size_t n) { __builtin_memset(d, c, n); return d; }
int memcmp(const void *a, const void *b, size_t n) { const unsigned char *x = a, *y = b; for (; n; n--, x++, y++) if (*x != *y) return *x - *y; return 0; }
void *memchr(const void *s, int c, size_t n) { const unsigned char *p = s; for (; n; n--, p++) if (*p == (unsigned char)c) return (void *)p; return NULL; }
size_t strlen(const char *s) { const char *p = s; while (*p) p++; return (size_t)(p - s); }
int strcmp(const char *a, const char *b) { while (*a && *a == *b) { a++; b++; } return (unsigned char)*a - (unsigned char)*b; }
int strncmp(const char *a, const char *b, size_t n) { for (; n; n--, a++, b++) { if (*a != *b) return (unsigned char)*a - (unsigned char)*b; if (!*a) return 0; } return 0; }
int isdigit(int c) { return c >= '0' && c <= '9'; }
int isupper(int c) { return c >= 'A' && c <= 'Z'; }
int islower(int c) { return c >= 'a' && c <= 'z'; }
int isalpha(int c) { return isupper(c) || islower(c); }
int isalnum(int c) { return isalpha(c) || isdigit(c); }
int isspace(int c) { return c == ' ' || (c >= '\t' && c <= '\r'); }
int isxdigit(int c) { return isdigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }
int isprint(int c) { return c >= 32 && c < 127; }
int ispunct(int c) { return isprint(c) && c != ' ' && !isalnum(c); }
int tolower(int c) { return isupper(c) ? c + 32 : c; }
int toupper(int c) { return islower(c) ? c - 32 : c; }
int strncasecmp(const char *a, const char *b, size_t n) { for (; n; n--, a++, b++) { int x = tolower((unsigned char)*a), y = tolower((unsigned char)*b); if (x != y) return x - y; if (!x) return 0; } return 0; }
int strcasecmp(const char *a, const char *b) { return strncasecmp(a, b, (size_t)-1); }
char *strchr(const char *s, int c) { for (;; s++) { if (*s == (char)c) return (char *)s; if (!*s) return NULL; } }
char *strrchr(const char *s, int c) { const char *hit = NULL; for (;; s++) { if (*s == (char)c) hit = s; if (!*s) return (char *)hit; } }
char *strstr(const char *a, const char *b) { size_t n = strlen(b); for (;; a++) { if (!strncmp(a, b, n)) return (char *)a; if (!*a) return NULL; } }
char *strdup(const char *s) { size_t n = strlen(s) + 1; char *p = malloc(n); if (p) memcpy(p, s, n); return p; }
char *strtok(char *s, const char *sep) {
    static char *at;
    if (s) at = s;
    if (!at) return NULL;
    while (*at && strchr(sep, *at)) at++;
    if (!*at) { at = NULL; return NULL; }
    char *start = at;
    while (*at && !strchr(sep, *at)) at++;
    if (*at) *at++ = '\0'; else at = NULL;
    return start;
}
char *strerror(int e) { return e == ENOENT ? "not found" : e == EEXIST ? "already there" : "refused"; }
unsigned long long strtoull(const char *s, char **end, int base) {
    const char *p = s;
    while (isspace((unsigned char)*p)) p++;
    bool neg = *p == '-';
    if (*p == '-' || *p == '+') p++;
    if ((base == 0 || base == 16) && p[0] == '0' && (p[1] | 32) == 'x' && isxdigit((unsigned char)p[2])) { p += 2; base = 16; } else if (base == 0) base = *p == '0' ? 8 : 10;
    unsigned long long v = 0;
    const char *first = p;
    for (;; p++) { int c = tolower((unsigned char)*p), d = isdigit(c) ? c - '0' : islower(c) ? c - 'a' + 10 : 99; if (d >= base) break; v = v * (unsigned)base + (unsigned)d; }
    if (end) *end = (char *)(p == first ? s : p);
    return neg ? -v : v;
}
long long strtoll(const char *s, char **end, int base) { return (long long)strtoull(s, end, base); }
int abs(int v) { return v < 0 ? -v : v; }
int atoi(const char *s) { return (int)strtoll(s, NULL, 10); }
// A stable merge sort, so that equal entries keep their order on every computer.
void qsort(void *base, size_t n, size_t size, int (*cmp)(const void *, const void *)) {
    if (n < 2) return;
    char *a = base, *tmp = malloc(n * size);
    if (!tmp) __builtin_trap();
    for (size_t w = 1; w < n; w *= 2) {
        for (size_t lo = 0; lo < n; lo += 2 * w) {
            size_t mid = lo + w < n ? lo + w : n, hi = lo + 2 * w < n ? lo + 2 * w : n, i = lo, k = mid, o = lo;
            while (i < mid || k < hi) { bool left = k >= hi || (i < mid && cmp(a + i * size, a + k * size) <= 0); memcpy(tmp + o++ * size, a + (left ? i++ : k++) * size, size); }
        }
        memcpy(a, tmp, n * size);
    }
    free(tmp);
}
void *bsearch(const void *key, const void *base, size_t n, size_t size, int (*cmp)(const void *, const void *)) {
    size_t lo = 0, hi = n;
    while (lo < hi) { size_t mid = (lo + hi) / 2; const char *p = (const char *)base + mid * size; int c = cmp(key, p); if (!c) return (void *)p; if (c < 0) hi = mid; else lo = mid + 1; }
    return NULL;
}

// ---- printf: flags 0 and -, width, precision, * and the conversions d i u x X c s f %
typedef struct { char *out; size_t cap, n; } Out;
static void put(Out *o, char c) { if (o->n + 1 < o->cap) o->out[o->n] = c; o->n++; }
static void putField(Out *o, const char *s, size_t n, int width, bool left, char pad) {
    if (pad == '0' && n && *s == '-') { put(o, '-'); s++; n--; width--; }
    for (int i = (int)n; !left && i < width; i++) put(o, pad);
    for (size_t i = 0; i < n; i++) put(o, s[i]);
    for (int i = (int)n; left && i < width; i++) put(o, ' ');
}
static size_t number(char *buf, unsigned long long v, unsigned base, bool upper, int min) {
    char rev[72]; size_t n = 0, w = 0;
    do { rev[n++] = (upper ? "0123456789ABCDEF" : "0123456789abcdef")[v % base]; v /= base; } while (v);
    while ((int)n < min && n < 70) rev[n++] = '0';
    while (n) buf[w++] = rev[--n];
    return w;
}
int vsnprintf(char *out, size_t cap, const char *f, va_list ap) {
    Out o = {out, cap, 0};
    for (; *f; f++) {
        if (*f != '%') { put(&o, *f); continue; }
        bool left = false; char pad = ' '; int width = 0, prec = -1, size = 0;
        for (f++; *f == '0' || *f == '-'; f++) { if (*f == '-') left = true; else pad = '0'; }
        if (*f == '*') { width = va_arg(ap, int); f++; } else while (isdigit(*f)) width = width * 10 + *f++ - '0';
        if (*f == '.') { f++; prec = 0; if (*f == '*') { prec = va_arg(ap, int); f++; } else while (isdigit(*f)) prec = prec * 10 + *f++ - '0'; }
        for (; *f == 'l' || *f == 'z' || *f == 'h'; f++) if (*f == 'l') size++;
        char buf[96]; size_t n = 0;
        if (*f == '%') put(&o, '%');
        else if (*f == 'c') { buf[0] = (char)va_arg(ap, int); putField(&o, buf, 1, width, left, ' '); }
        else if (*f == 's') { const char *s = va_arg(ap, const char *); if (!s) s = "(null)"; while ((prec < 0 || (int)n < prec) && s[n]) n++; putField(&o, s, n, width, left, ' '); }
        else if (*f == 'd' || *f == 'i') { long long v = size > 1 ? va_arg(ap, long long) : va_arg(ap, int); if (v < 0) buf[n++] = '-'; n += number(buf + n, v < 0 ? -(unsigned long long)v : (unsigned long long)v, 10, false, prec); putField(&o, buf, n, width, left, pad); }
        else if (*f == 'u' || *f == 'x' || *f == 'X') { unsigned long long v = size > 1 ? va_arg(ap, unsigned long long) : va_arg(ap, unsigned); n = number(buf, v, *f == 'u' ? 10 : 16, *f == 'X', prec); putField(&o, buf, n, width, left, pad); }
        else if (*f == 'f') {
            double v = va_arg(ap, double); unsigned long long scale = 1; if (prec < 0) prec = 6; if (prec > 9) prec = 9;
            for (int i = 0; i < prec; i++) scale *= 10;
            if (v < 0) { buf[n++] = '-'; v = -v; }
            unsigned long long all = (unsigned long long)(v * (double)scale + 0.5);
            n += number(buf + n, all / scale, 10, false, 0);
            if (prec) { buf[n++] = '.'; n += number(buf + n, all % scale, 10, false, prec); }
            putField(&o, buf, n, width, left, pad);
        } else __builtin_trap(); // a conversion that new upstream code uses and this lacks
    }
    if (cap) out[o.n < cap ? o.n : cap - 1] = '\0';
    return (int)o.n;
}
int snprintf(char *out, size_t cap, const char *f, ...) { va_list ap; va_start(ap, f); int n = vsnprintf(out, cap, f, ap); va_end(ap); return n; }

// ---- files
struct File { int fd; bool bad; };
FILE *fopen(const char *path, const char *mode) {
    int fd = result(host_open(path, mode[0]));
    if (fd < 0) return NULL;
    FILE *f = malloc(sizeof(*f));
    if (!f) __builtin_trap();
    f->fd = fd; f->bad = false;
    return f;
}
int fclose(FILE *f) { int r = result(host_close(f->fd)); bool bad = f->bad; free(f); return r < 0 || bad ? -1 : 0; }
size_t fread(void *p, size_t size, size_t n, FILE *f) { if (!size || !n) return 0; int r = result(host_read(f->fd, p, (int)(size * n))); if (r < 0) { f->bad = true; return 0; } return (size_t)r / size; }
size_t fwrite(const void *p, size_t size, size_t n, FILE *f) { if (!size || !n) return 0; int r = result(host_write(f->fd, p, (int)(size * n))); if (r < 0) { f->bad = true; return 0; } return (size_t)r / size; }
int ferror(FILE *f) { return f->bad; }
int fflush(FILE *f) { (void)f; return 0; }
int fprintf(FILE *f, const char *fmt, ...) {
    va_list ap, again;
    va_start(ap, fmt); va_copy(again, ap);
    int n = vsnprintf(NULL, 0, fmt, ap);
    char *s = malloc((size_t)n + 1);
    if (!s) __builtin_trap();
    vsnprintf(s, (size_t)n + 1, fmt, again);
    va_end(ap); va_end(again);
    size_t w = fwrite(s, 1, (size_t)n, f);
    free(s);
    return w == (size_t)n ? n : -1;
}
int remove(const char *path) { return result(host_remove(path)); }
int unlink(const char *path) { return remove(path); }
int rename(const char *a, const char *b) { return result(host_rename(a, b)); }
int mkdir(const char *path, int mode) { (void)mode; return result(host_mkdir(path)); }
int rmdir(const char *path) { return result(host_rmdir(path)); }
int stat(const char *path, struct stat *st) { int t = result(host_stat(path, &st->st_size)); if (t <= 0) { errno = ENOENT; return -1; } st->st_mode = t; return 0; }
struct Dir { char *names, *at; struct dirent e; };
DIR *opendir(const char *path) {
    int n = result(host_list(path, NULL, 0)); // names, each ended by a zero, and one more zero
    if (n < 0) return NULL;
    DIR *d = malloc(sizeof(*d));
    if (!d || !(d->names = malloc((size_t)n))) __builtin_trap();
    host_list(path, d->names, n);
    d->at = d->names;
    return d;
}
struct dirent *readdir(DIR *d) {
    while (*d->at) { size_t n = strlen(d->at); const char *s = d->at; d->at += n + 1; if (n < sizeof(d->e.d_name)) { memcpy(d->e.d_name, s, n + 1); return &d->e; } }
    return NULL;
}
int closedir(DIR *d) { free(d->names); free(d); return 0; }
time_t time(time_t *t) { time_t v = (time_t)host_now(); if (t) *t = v; return v; }
