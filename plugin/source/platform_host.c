// SPDX-License-Identifier: GPL-3.0-or-later
// POSIX platform for tests: a folder stands in for the SD card.
#ifndef __SWITCH__
#include "platform.h"
#include "platform_host.h"
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <time.h>
#include <unistd.h>

static char g_root[1024];
void plat_host_root(const char *r) { snprintf(g_root, sizeof g_root, "%s", r); }
#define FULL(v, p) char v[2048]; snprintf(v, sizeof v, "%s%s", g_root, p)

struct plat_thread { pthread_t t; void (*fn)(void *); void *arg; };
struct plat_mutex { pthread_mutex_t m; };
struct plat_sem { pthread_mutex_t m; pthread_cond_t c; unsigned n; };
static void *tramp(void *a) { plat_thread *t = a; t->fn(t->arg); return NULL; }
uint32_t plat_stay_awake(void) { return getenv("NX2D_NO_IDLE") ? 0x1234 : 0; }
plat_thread *plat_thread_start(void (*fn)(void *), void *arg) { return plat_thread_start_stack(fn, arg, 0); }
plat_thread *plat_thread_start_stack(void (*fn)(void *), void *arg, size_t stack) {
    plat_thread *t = malloc(sizeof *t);
    if (!t) return NULL;
    t->fn = fn; t->arg = arg;
    pthread_attr_t a;
    pthread_attr_init(&a);
    if (stack && getenv("NX2D_REAL_STACKS")) pthread_attr_setstacksize(&a, stack); // the sanitizers need more
    int e = pthread_create(&t->t, &a, tramp, t);
    pthread_attr_destroy(&a);
    if (e) { free(t); return NULL; }
    return t;
}
void plat_thread_join(plat_thread *t) { pthread_join(t->t, NULL); free(t); }
plat_mutex *plat_mutex_new(void) { plat_mutex *m = malloc(sizeof *m); if (m) pthread_mutex_init(&m->m, NULL); return m; }
void plat_mutex_lock(plat_mutex *m) { pthread_mutex_lock(&m->m); }
bool plat_mutex_try(plat_mutex *m) { return pthread_mutex_trylock(&m->m) == 0; }
void plat_mutex_unlock(plat_mutex *m) { pthread_mutex_unlock(&m->m); }
plat_sem *plat_sem_new(unsigned n) {
    plat_sem *s = malloc(sizeof *s);
    if (s) { pthread_mutex_init(&s->m, NULL); pthread_cond_init(&s->c, NULL); s->n = n; }
    return s;
}
void plat_sem_wait(plat_sem *s) { pthread_mutex_lock(&s->m); while (!s->n) pthread_cond_wait(&s->c, &s->m); s->n--; pthread_mutex_unlock(&s->m); }
void plat_sem_post(plat_sem *s) { pthread_mutex_lock(&s->m); s->n++; pthread_cond_signal(&s->c); pthread_mutex_unlock(&s->m); }
void plat_sem_free(plat_sem *s) { pthread_cond_destroy(&s->c); pthread_mutex_destroy(&s->m); free(s); }
uint64_t plat_now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000; }
bool plat_local_time(int64_t *o) { time_t t = time(NULL); struct tm m; localtime_r(&t, &m); *o = (int64_t)t + m.tm_gmtoff; return !getenv("NO_CLOCK"); }
void plat_sleep_ms(unsigned ms) { usleep(ms * 1000); }
void plat_random(void *o, size_t n) { int f = open("/dev/urandom", O_RDONLY); if (f < 0 || read(f, o, n) != (ssize_t)n) abort(); close(f); }
bool plat_grow(void) { return !getenv("NO_GROW"); }
const char *plat_stdio_open(void) { return g_root; }
void plat_stdio_close(void) {}
void *plat_xfer_alloc(size_t n) { return malloc(n); }
void plat_xfer_free(void *p, size_t n) { (void)n; free(p); }

struct plat_file { int fd; };
struct plat_dir { DIR *d; char path[1024]; };
int plat_stat(const char *p, int *type, uint64_t *size) {
    struct stat st; FULL(f, p);
    if (stat(f, &st)) { *type = PLAT_MISSING; if (size) *size = 0; return errno == ENOENT || errno == ENOTDIR ? 0 : errno; }
    *type = S_ISDIR(st.st_mode) ? PLAT_DIR : PLAT_FILE;
    if (size) *size = (uint64_t)st.st_size;
    return 0;
}
static int wrap(int fd, plat_file **out) {
    if (fd < 0) return errno;
    if (!(*out = malloc(sizeof **out))) { close(fd); return ENOMEM; }
    (*out)->fd = fd;
    return 0;
}
int plat_open_read(const char *p, plat_file **out, uint64_t *size) {
    int t, e = plat_stat(p, &t, size);
    if (e) return e;
    if (t != PLAT_FILE) return t == PLAT_DIR ? EISDIR : ENOENT;
    FULL(f, p);
    return wrap(open(f, O_RDONLY), out);
}
int plat_open_write(const char *p, uint64_t keep, plat_file **out) {
    FULL(f, p);
    int fd = open(f, O_WRONLY | O_CREAT, 0644);
    if (fd >= 0 && ftruncate(fd, (off_t)keep)) { int e = errno; close(fd); return e; }
    return wrap(fd, out);
}
int plat_read(plat_file *f, uint64_t off, void *b, size_t n) {
    while (n) { ssize_t r = pread(f->fd, b, n, (off_t)off); if (r <= 0) return r ? errno : EIO; b = (char *)b + r; off += (uint64_t)r; n -= (size_t)r; }
    return 0;
}
int plat_write(plat_file *f, uint64_t off, const void *b, size_t n) {
    while (n) { ssize_t r = pwrite(f->fd, b, n, (off_t)off); if (r <= 0) return r ? errno : EIO; b = (const char *)b + r; off += (uint64_t)r; n -= (size_t)r; }
    return 0;
}
int plat_close(plat_file *f, bool flush) { int e = flush && fsync(f->fd) ? errno : 0; if (close(f->fd) && !e) e = errno; free(f); return e; }
int plat_mkdir(const char *p) { int t; FULL(f, p); if (!mkdir(f, 0755)) return 0; int e = errno; return e == EEXIST && !plat_stat(p, &t, NULL) && t == PLAT_DIR ? 0 : e; }
int plat_unlink(const char *p) { FULL(f, p); return unlink(f) ? errno : 0; }
int plat_rmdir(const char *p) { FULL(f, p); return rmdir(f) ? errno : 0; }
int plat_rename(const char *a, const char *b) { FULL(x, a); FULL(y, b); return rename(x, y) ? errno : 0; }
int plat_opendir(const char *p, plat_dir **out) {
    FULL(f, p);
    DIR *d = opendir(f);
    if (!d) return errno;
    if (!(*out = malloc(sizeof **out))) { closedir(d); return ENOMEM; }
    (*out)->d = d;
    snprintf((*out)->path, sizeof (*out)->path, "%s", strcmp(p, "/") ? p : "");
    return 0;
}
int plat_readdir(plat_dir *d, plat_dirent *e) {
    struct dirent *x;
    for (;;) {
        errno = 0;
        if (!(x = readdir(d->d))) return errno ? -1 : 0;
        if (strcmp(x->d_name, ".") && strcmp(x->d_name, "..")) break;
    }
    char p[2048];
    snprintf(e->name, sizeof e->name, "%s", x->d_name);
    snprintf(p, sizeof p, "%s/%s", d->path, x->d_name);
    return plat_stat(p, &e->type, &e->size) ? -1 : 1;
}
void plat_closedir(plat_dir *d) { closedir(d->d); free(d); }
int plat_space(uint64_t *f, uint64_t *t) { struct statvfs s; if (statvfs(g_root, &s)) return errno; *f = (uint64_t)s.f_bavail * s.f_frsize; *t = (uint64_t)s.f_blocks * s.f_frsize; return 0; }
uint64_t plat_running_app(void) { return 0; }
void plat_times(const char *p, int64_t *made, int64_t *saved) { struct stat st; FULL(f, p); *made = *saved = stat(f, &st) ? 0 : (int64_t)st.st_mtime; }
int64_t plat_created(const char *p) { struct stat st; FULL(f, p); return stat(f, &st) ? 0 : (int64_t)st.st_mtime; }

// Stands in for HEN: a plugin whose folder holds its .nso can be started. "stubborn" closes
// only when it is forced, and "broken" does not start.
static char g_plugins[64][PLUGIN_NAME_CAP];
static bool g_closing[64];
static int find_plugin(const char *n) { for (int i = 0; i < 64; i++) if (g_plugins[i][0] && !strcasecmp(g_plugins[i], n)) return i; return -1; }
int plat_plugins_running(void (*fn)(void *, const char *, bool), void *ctx) {
    if (getenv("NX2D_NO_HEN")) return ENOSYS;
    for (int i = 0; i < 64; i++) if (g_plugins[i][0]) fn(ctx, g_plugins[i], g_closing[i]);
    return 0;
}
int plat_plugin_action(const char *name, int action, bool wait, plat_plugin_result *out) {
    (void)wait;
    memset(out, 0, sizeof *out);
    if (getenv("NX2D_NO_HEN")) return ENOSYS;
    int at = find_plugin(name);
    bool stops = action != PLUGIN_START, starts = action == PLUGIN_START || action == PLUGIN_RESTART || action == PLUGIN_FORCE_RESTART;
    if (action == PLUGIN_START && at >= 0) return EALREADY;
    if (!starts && at < 0) return ESRCH;
    plat_sleep_ms(300);
    if (stops && at >= 0) {
        if (!strcmp(name, "stubborn") && action < PLUGIN_FORCE_STOP) { g_closing[at] = true; out->result = 0xd5c; return 0; }
        g_plugins[at][0] = '\0';
        g_closing[at] = false;
    }
    if (!starts) { out->outcome = 1; return 0; }
    char p[256];
    int type;
    snprintf(p, sizeof p, "/kaihen/plugins/%s/%s.nso", name, name);
    if (plat_stat(p, &type, NULL) || type != PLAT_FILE) { out->result = 0x55c; return 0; }
    if (!strcmp(name, "broken")) { out->result = 0x75c; return 0; }
    for (int i = 0; i < 64; i++) if (!g_plugins[i][0]) { snprintf(g_plugins[i], PLUGIN_NAME_CAP, "%s", name); out->outcome = 3; return 0; }
    return ENOMEM;
}
#endif
