// SPDX-License-Identifier: GPL-3.0-or-later
// nx2d: the resident nx2upload server. Protocol: ../../docs/PROTOCOL.md.
//
// Rules this file must keep (../../docs/SAFETY.md):
//  - every path goes through sd_path() in paths.c; storage is reached only through platform.h, which
//    can name nothing but the SD card;
//  - nothing under /Nintendo is changed, and the folders that kaiHEN starts from cannot be
//    deleted or moved as a whole;
//  - no command but HELLO and the two AUTH ones works before the client has proved that it
//    knows the token; without a token file, nothing does.
#include "fast.h"
#include "server.h"
#include "playtime.h"
#include "titles.h"
#include "saves.h"
#include "crypto.h"
#include "paths.h"
#include "platform.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#define MAX_CLIENTS 8
#define LANES_MAX 4
#define LANE_CHUNK (256 * 1024)
#define LANE_BUFS 8
#define REQ_PATH_MAX (2 * PATH_CAP)
#define PART_SUFFIX ".s2xpart"
#define CHUNK (512 * 1024)
#define XFER_SIZE (2 * CHUNK)
#define LIST_MAX (4 * 1024 * 1024)
#define LIST_FLUSH 0x4000
#define MAX_DEPTH 32
#define IDLE_CMD_MS (15 * 60 * 1000)
#define IDLE_AUTH_MS (20 * 1000)
#define IDLE_DATA_MS (60 * 1000)
#define LOG_SIZE 8192
#define LOG_FILE_MAX (256 * 1024)
#define LOG_FILE NX2D_CONFIG_DIR "/helper.log"
#define LOG_OLD NX2D_CONFIG_DIR "/helper.old.log"
#define GUARD_FILE NX2D_CONFIG_DIR "/starting"
#define SKIPPED_FILE NX2D_CONFIG_DIR "/skipped"
#define DISABLE_FILE NX2D_CONFIG_DIR "/disable"

enum {
    CMD_HELLO = 1, CMD_STAT, CMD_LIST, CMD_MKDIR, CMD_PUT, CMD_GET, CMD_DEL, CMD_HASH, CMD_RENAME, CMD_QUIT,
    CMD_AUTH_BEGIN = 32, CMD_AUTH_PROVE, CMD_SYSINFO, CMD_LOG, CMD_COPY,
    CMD_PLUGINS, CMD_PLUGIN, CMD_CREATED, CMD_AWAKE, CMD_LANE, CMD_TITLE, CMD_SAVE, CMD_ALBUM, CMD_GAME, CMD_ROOM,
};
_Static_assert(CMD_AUTH_PROVE == 33 && CMD_SAVE == 43, "app/saves.c uses these numbers");
#define FLAG_RECURSIVE 1
enum { SAVE_LIST = 1, SAVE_BACKUP, SAVE_RESTORE, SAVE_APP, SAVE_CLEAR, SAVE_FOLDER, SAVE_CARD }; // flags of CMD_SAVE
enum { ALBUM_LIST = 1, ALBUM_READ, ALBUM_DELETE }; // flags of CMD_ALBUM
enum { GAME_LIST = 1, GAME_DELETE }; // flags of CMD_GAME
enum { TITLE_BEGIN = 1, TITLE_CONTENT, TITLE_TICKET, TITLE_COMMIT, TITLE_ABORT, TITLE_LIST, TITLE_REMOVE }; // flags of CMD_TITLE

typedef struct {
    int fd;
    bool authed, have_nonce;
    char nonce[65];
    char req[REQ_PATH_MAX + 2];
    char a[PATH_CAP], b[PATH_CAP], part[PATH_CAP + 16];
} client;

typedef struct {
    plat_thread *thread;
    client *c;
    volatile int state; // 0 free, 1 running, 2 finished
} slot;

static volatile bool *g_quit;
static volatile bool g_healthy;
static int g_ssh_port;
static int g_port;
static uint64_t g_start;
static char g_token[65];
static slot g_slots[MAX_CLIENTS];
static plat_mutex *g_log_lock, *g_xfer_lock, *g_meta_lock;
static char g_log[LOG_SIZE];
static size_t g_log_len;

static bool g_log_file;
static uint64_t g_log_at;

static void log_to_card(const char *line, size_t len) {
    plat_file *f;
    if (!g_log_file) return;
    if (g_log_at + len > LOG_FILE_MAX) {
        plat_unlink(LOG_OLD);
        if (plat_rename(LOG_FILE, LOG_OLD)) { g_log_file = false; return; }
        g_log_at = 0;
    }
    // Closed after each line, so that nothing is lost when the console stops. The first error
    // ends it: a full or failing card must not be written to again and again.
    int e = plat_open_write(LOG_FILE, g_log_at, &f);
    if (!e) {
        e = plat_write(f, g_log_at, line, len);
        int e2 = plat_close(f, true);
        if (!e) e = e2;
    }
    if (e) g_log_file = false; else g_log_at += len;
}

static void nx2d_log_start(void) {
    int type;
    if (!g_start) g_start = plat_now_ms();
    if (!g_log_lock) g_log_lock = plat_mutex_new();
    if (make_dirs(NX2D_CONFIG_DIR, false) || plat_stat(LOG_FILE, &type, &g_log_at) || type == PLAT_DIR) return;
    g_log_file = g_log_lock != NULL;
}

// Date and time come first on every line. The console is asked again every ten minutes, because its
// clock can be changed and it sleeps in between.
static int log_time(char *o, size_t cap) {
    static int64_t wall;
    static uint64_t asked;
    static bool known;
    uint64_t now = plat_now_ms();
    struct tm m;
    plat_mutex_lock(g_log_lock);
    if (!asked || now - asked > 600000) { known = plat_local_time(&wall); asked = now ? now : 1; }
    time_t t = (time_t)(wall + (int64_t)((now - asked) / 1000));
    bool ok = known && gmtime_r(&t, &m);
    plat_mutex_unlock(g_log_lock);
    return ok ? (int)strftime(o, cap, "%Y-%m-%d %H:%M:%S", &m) : snprintf(o, cap, "0000-00-00 00:00:00");
}
void nx2d_log(const char *fmt, ...) {
    char line[416];
    if (!g_log_lock) return;
    uint64_t up = plat_now_ms() - g_start;
    int n = log_time(line, sizeof line);
    n += snprintf(line + n, sizeof line - (size_t)n, " [%llu.%03u] ", (unsigned long long)(up / 1000), (unsigned)(up % 1000));
    va_list ap;
    va_start(ap, fmt);
    int m = vsnprintf(line + n, sizeof line - (size_t)n - 1, fmt, ap);
    va_end(ap);
    size_t len = strlen(line);
    (void)m;
    for (size_t i = 0; i < len; i++) if ((unsigned char)line[i] < 0x20) line[i] = '?';
    line[len++] = '\n';
    plat_mutex_lock(g_log_lock);
    if (g_log_len + len > LOG_SIZE) { // drop the oldest half
        size_t cut = LOG_SIZE / 2;
        while (cut < g_log_len && g_log[cut - 1] != '\n') cut++;
        memmove(g_log, g_log + cut, g_log_len - cut);
        g_log_len -= cut;
    }
    memcpy(g_log + g_log_len, line, len);
    g_log_len += len;
    log_to_card(line, len);
    plat_mutex_unlock(g_log_lock);
}
#define logf_ nx2d_log

// ---------------------------------------------------------------- socket I/O

static bool wait_fd(int fd, short ev, unsigned idle_ms) {
    uint64_t t0 = plat_now_ms();
    while (!*g_quit) {
        struct pollfd p = {.fd = fd, .events = ev};
        int r = poll(&p, 1, 500);
        if (r > 0) return (p.revents & (ev | POLLHUP)) != 0;
        if (r < 0 && errno != EINTR) return false;
        if (plat_now_ms() - t0 > idle_ms) return false;
    }
    return false;
}

static bool recv_all(int fd, void *buf, size_t n, unsigned idle_ms) {
    uint8_t *p = buf;
    while (n) {
        if (!wait_fd(fd, POLLIN, idle_ms)) return false;
        ssize_t r = recv(fd, p, n, 0);
        if (r < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (r <= 0) return false;
        p += r;
        n -= (size_t)r;
    }
    return true;
}

static bool send_all(int fd, const void *buf, size_t n) {
    const uint8_t *p = buf;
    while (n) {
        ssize_t r = send(fd, p, n, 0); // SO_SNDTIMEO bounds each call
        if (r < 0 && errno == EINTR && !*g_quit) continue;
        if (r <= 0) return false;
        p += r;
        n -= (size_t)r;
    }
    return true;
}

static void be32(uint8_t *p, uint32_t v) { for (int i = 0; i < 4; i++) p[i] = (uint8_t)(v >> (24 - 8 * i)); }
static void be64(uint8_t *p, uint64_t v) { for (int i = 0; i < 8; i++) p[i] = (uint8_t)(v >> (56 - 8 * i)); }
static uint64_t rd64(const uint8_t *p) { uint64_t v = 0; for (int i = 0; i < 8; i++) v = v << 8 | p[i]; return v; }

static bool respond(client *c, uint32_t status, uint64_t v1, uint64_t v2, const void *payload, size_t n) {
    uint8_t h[24];
    be32(h, status);
    be32(h + 4, (uint32_t)n);
    be64(h + 8, v1);
    be64(h + 16, v2);
    return send_all(c->fd, h, sizeof h) && (!n || send_all(c->fd, payload, n));
}

static bool fail(client *c, int err, const char *what) {
    logf_("error %d: %s", err, what);
    return respond(c, (uint32_t)(err ? err : EIO), 0, 0, what, strlen(what));
}

// ---------------------------------------------------------------- listing and deleting

typedef struct { uint8_t *d; size_t len, cap; } buf_t;

static int buf_add(buf_t *b, const void *p, size_t n) {
    if (b->len + n > LIST_MAX) return E2BIG;
    if (b->len + n > b->cap) {
        size_t cap = b->cap ? b->cap : LIST_FLUSH;
        while (cap < b->len + n) cap *= 2;
        uint8_t *d = realloc(b->d, cap);
        if (!d) return ENOMEM;
        b->d = d;
        b->cap = cap;
    }
    memcpy(b->d + b->len, p, n);
    b->len += n;
    return 0;
}

// Appends the folder at path (a PATH_CAP buffer, restored on return). Entry names are
// relative to the listed folder, which ends at base.
static int list_dir(char *path, size_t base, bool rec, buf_t *out, int depth) {
    plat_dir *d;
    int e = plat_opendir(path, &d);
    if (e) return e;
    plat_dirent *ent = malloc(sizeof *ent);
    if (!ent) { plat_closedir(d); return ENOMEM; }
    size_t len = strlen(path), root = len == 1 ? 0 : len;
    int r;
    while (!e && (r = plat_readdir(d, ent)) != 0) {
        if (r < 0) { e = EIO; break; }
        size_t nl = strlen(ent->name);
        if (root + 1 + nl >= PATH_CAP) { e = ENAMETOOLONG; break; }
        path[root] = '/';
        memcpy(path + root + 1, ent->name, nl + 1);
        const char *rel = path + base + 1;
        size_t rl = strlen(rel);
        uint8_t h[11];
        h[0] = (uint8_t)ent->type;
        be64(h + 1, ent->type == PLAT_FILE ? ent->size : 0);
        h[9] = (uint8_t)(rl >> 8);
        h[10] = (uint8_t)rl;
        if (!(e = buf_add(out, h, sizeof h))) e = buf_add(out, rel, rl);
        if (!e && rec && ent->type == PLAT_DIR) e = depth < MAX_DEPTH ? list_dir(path, base, rec, out, depth + 1) : ELOOP;
        path[len] = '\0';
        if (!root) path[0] = '/', path[1] = '\0';
    }
    free(ent);
    plat_closedir(d);
    return e;
}

static int delete_tree(char *path, uint64_t *count, int depth) {
    if (depth > MAX_DEPTH) return ELOOP;
    if (*g_quit) return EINTR;
    size_t len = strlen(path);
    plat_dirent *ent = malloc(sizeof *ent);
    if (!ent) return ENOMEM;
    int e = 0;
    for (;;) { // reopen after each removal: changing a folder while reading it is undefined
        plat_dir *d;
        if ((e = plat_opendir(path, &d))) break;
        int r = plat_readdir(d, ent);
        plat_closedir(d);
        if (r < 0) { e = EIO; break; }
        if (r == 0) { if (!(e = plat_rmdir(path))) ++*count; break; }
        size_t nl = strlen(ent->name);
        if (len + 1 + nl >= PATH_CAP) { e = ENAMETOOLONG; break; }
        path[len] = '/';
        memcpy(path + len + 1, ent->name, nl + 1);
        if (ent->type == PLAT_DIR) e = delete_tree(path, count, depth + 1);
        else if (!(e = plat_unlink(path))) ++*count;
        path[len] = '\0';
        if (e) break;
    }
    free(ent);
    return e;
}

// ---------------------------------------------------------------- what runs now

static struct { uint32_t kind, serial, failed; uint64_t total; char name[PATH_CAP]; } g_act; // under g_meta_lock
static uint64_t g_act_done;                                                                 // atomic

static void act_begin(int kind, const char *name) {
    plat_mutex_lock(g_meta_lock);
    g_act.kind = (uint32_t)kind;
    g_act.serial++;
    g_act.total = 0;
    snprintf(g_act.name, sizeof g_act.name, "%s", name);
    __atomic_store_n(&g_act_done, 0, __ATOMIC_RELAXED);
    plat_mutex_unlock(g_meta_lock);
}
static void act_size(uint64_t done, uint64_t total) {
    plat_mutex_lock(g_meta_lock);
    g_act.total = total;
    __atomic_store_n(&g_act_done, done, __ATOMIC_RELAXED);
    plat_mutex_unlock(g_meta_lock);
}
static void act_add(size_t n) { __atomic_add_fetch(&g_act_done, n, __ATOMIC_RELAXED); }
static void act_end(void) {
    plat_mutex_lock(g_meta_lock);
    if (__atomic_load_n(&g_act_done, __ATOMIC_RELAXED) < g_act.total) g_act.failed++;
    g_act.kind = NX2D_IDLE;
    plat_mutex_unlock(g_meta_lock);
}

void nx2d_status_get(nx2d_status *o) {
    unsigned a = 0, b = 0, c = 0;
    memset(o, 0, sizeof *o);
    if (sscanf(NX2D_VERSION, "%u.%u.%u", &a, &b, &c) == 3) o->version = a << 16 | b << 8 | c;
    o->magic = NX2D_STATUS_MAGIC;
    if (!g_meta_lock) return;
    o->uptime_ms = plat_now_ms() - g_start;
    o->port = (uint32_t)g_port;
    o->ssh_port = nx2d_ssh_fingerprint()[0] ? (uint32_t)g_ssh_port : 0;
    o->paired = g_token[0] != 0;
    for (int i = 0; i < MAX_CLIENTS; i++) o->clients += __atomic_load_n(&g_slots[i].state, __ATOMIC_ACQUIRE) == 1;
    plat_mutex_lock(g_meta_lock);
    o->activity = g_act.kind; o->serial = g_act.serial; o->failed = g_act.failed; o->total = g_act.total;
    o->done = __atomic_load_n(&g_act_done, __ATOMIC_RELAXED);
    plat_mutex_unlock(g_meta_lock);
}
void nx2d_status_name(char *out, size_t cap) {
    out[0] = '\0';
    if (!g_meta_lock) return;
    plat_mutex_lock(g_meta_lock);
    if (g_act.kind) snprintf(out, cap, "%s", g_act.name);
    plat_mutex_unlock(g_meta_lock);
}

// ---------------------------------------------------------------- transfers

// Two buffers go round between the session thread and an SD thread, so that the network
// and the card work at the same time.
typedef struct {
    uint8_t *buf[2];
    size_t len[2];
    plat_sem *empty, *full;
    plat_file *f;
    uint64_t off, end;
    uint32_t crc;
    volatile int err;
    volatile bool stop;
} pipe_t_;

static void sd_writer(void *arg) {
    pipe_t_ *p = arg;
    for (int i = 0;; i ^= 1) {
        plat_sem_wait(p->full);
        size_t n = p->len[i];
        if (!n) return;
        if (!p->err) {
            int e = plat_write(p->f, p->off, p->buf[i], n);
            if (e) p->err = e;
            else { p->crc = crc32_update(p->crc, p->buf[i], n); p->off += n; act_add(n); }
        }
        plat_sem_post(p->empty);
    }
}

static void sd_reader(void *arg) {
    pipe_t_ *p = arg;
    for (int i = 0;; i ^= 1) {
        plat_sem_wait(p->empty);
        size_t n = 0;
        if (!p->stop && !p->err && p->off < p->end) {
            n = p->end - p->off < CHUNK ? (size_t)(p->end - p->off) : CHUNK;
            int e = plat_read(p->f, p->off, p->buf[i], n);
            if (e) { p->err = e; n = 0; }
            p->off += n;
            act_add(n);
        }
        p->len[i] = n;
        plat_sem_post(p->full);
        if (!n) return;
    }
}

static bool pipe_open(pipe_t_ *p, uint8_t *mem, plat_file *f, uint64_t off, uint64_t end) {
    memset(p, 0, sizeof *p);
    p->buf[0] = mem;
    p->buf[1] = mem + CHUNK;
    p->f = f;
    p->off = off;
    p->end = end;
    p->empty = plat_sem_new(2);
    p->full = plat_sem_new(0);
    return p->empty && p->full;
}
static void pipe_close(pipe_t_ *p) {
    if (p->empty) plat_sem_free(p->empty);
    if (p->full) plat_sem_free(p->full);
}

// One file over several connections. Chunk k travels on connection k % n and goes through buffer
// k % LANE_BUFS. The session that got PUT or GET does all SD work, in file order, so a partial
// file never has holes and can be continued. g_xfer_lock allows one such transfer at a time.
static struct {
    uint64_t id, off, end; // id 0: no connection may join. Changed under g_meta_lock.
    int n, joined, fd[LANES_MAX];
    bool put;
    volatile bool broken;
    uint8_t *mem;
    plat_sem *empty[LANE_BUFS], *full[LANE_BUFS], *left;
} g_lane;

static size_t lane_len(uint64_t k) {
    uint64_t at = g_lane.off + k * LANE_CHUNK;
    return at >= g_lane.end ? 0 : g_lane.end - at < LANE_CHUNK ? (size_t)(g_lane.end - at) : LANE_CHUNK;
}
static void lane_break(void) { // wakes everyone; each one then sees broken and leaves
    g_lane.broken = true;
    for (int i = 0; i < LANE_BUFS; i++) { plat_sem_post(g_lane.empty[i]); plat_sem_post(g_lane.full[i]); }
}
static bool lanes_open(uint8_t *mem, uint64_t off, uint64_t end, int n, bool put, uint64_t *id) {
    memset(&g_lane, 0, sizeof g_lane);
    g_lane.mem = mem; g_lane.off = off; g_lane.end = end; g_lane.n = n; g_lane.put = put;
    bool ok = (g_lane.left = plat_sem_new(0)) != NULL;
    for (int i = 0; i < LANE_BUFS; i++) {
        g_lane.empty[i] = plat_sem_new(1);
        g_lane.full[i] = plat_sem_new(0);
        ok = ok && g_lane.empty[i] && g_lane.full[i];
    }
    uint8_t r[8];
    plat_random(r, sizeof r);
    *id = rd64(r) >> 12 | 1; // fits a JavaScript number
    return ok;
}
static void lanes_allow(uint64_t id) { plat_mutex_lock(g_meta_lock); g_lane.id = id; plat_mutex_unlock(g_meta_lock); }
static bool lanes_wait(void) {
    for (uint64_t t0 = plat_now_ms(); plat_now_ms() - t0 < IDLE_AUTH_MS && !*g_quit; ) {
        plat_mutex_lock(g_meta_lock);
        int j = g_lane.joined;
        plat_mutex_unlock(g_meta_lock);
        if (j == g_lane.n) return true;
        plat_sleep_ms(10);
    }
    return false;
}
// Returns when no other thread uses the buffers any more.
static void lanes_close(void) {
    plat_mutex_lock(g_meta_lock);
    g_lane.id = 0;
    if (g_lane.broken) for (int i = 0; i < g_lane.n; i++) if (g_lane.fd[i]) shutdown(g_lane.fd[i] - 1, SHUT_RDWR);
    int j = g_lane.joined;
    plat_mutex_unlock(g_meta_lock);
    while (j--) plat_sem_wait(g_lane.left);
}
static void lanes_free(void) {
    if (g_lane.left) plat_sem_free(g_lane.left);
    for (int i = 0; i < LANE_BUFS; i++) {
        if (g_lane.empty[i]) plat_sem_free(g_lane.empty[i]);
        if (g_lane.full[i]) plat_sem_free(g_lane.full[i]);
    }
    memset(&g_lane, 0, sizeof g_lane);
}
static bool cmd_lane(client *c, uint64_t id, uint64_t lane) {
    plat_mutex_lock(g_meta_lock);
    bool ok = id && id == g_lane.id && lane < (uint64_t)g_lane.n && !g_lane.fd[lane];
    if (ok) { g_lane.fd[lane] = c->fd + 1; g_lane.joined++; }
    plat_mutex_unlock(g_meta_lock);
    if (!ok) return fail(c, ENOENT, "no such transfer");
    ok = respond(c, 0, 0, 0, NULL, 0);
    for (uint64_t k = lane; ok && !g_lane.broken; k += (uint64_t)g_lane.n) {
        size_t n = lane_len(k);
        int b = (int)(k % LANE_BUFS);
        if (!n) break;
        plat_sem_wait(g_lane.put ? g_lane.empty[b] : g_lane.full[b]);
        if (g_lane.broken) break;
        uint8_t *p = g_lane.mem + (size_t)b * LANE_CHUNK;
        ok = g_lane.put ? recv_all(c->fd, p, n, IDLE_DATA_MS) : send_all(c->fd, p, n);
        if (ok) plat_sem_post(g_lane.put ? g_lane.full[b] : g_lane.empty[b]);
    }
    if (!ok) lane_break();
    ok = ok && !g_lane.broken;
    // The descriptor must not be shut down once this session may close it.
    plat_mutex_lock(g_meta_lock);
    g_lane.fd[lane] = 0;
    plat_mutex_unlock(g_meta_lock);
    plat_sem_post(g_lane.left);
    return ok;
}
// The SD side of both directions. *done counts only what reached the card or was handed over.
static int lanes_run(plat_file *f, uint32_t *crc, uint64_t *done) {
    int e = 0;
    if (!lanes_wait()) { lane_break(); return 0; }
    for (uint64_t k = 0; !e; k++) {
        size_t n = lane_len(k);
        int b = (int)(k % LANE_BUFS);
        if (!n) break;
        plat_sem_wait(g_lane.put ? g_lane.full[b] : g_lane.empty[b]);
        if (g_lane.broken) break;
        uint8_t *p = g_lane.mem + (size_t)b * LANE_CHUNK;
        uint64_t at = g_lane.off + k * LANE_CHUNK;
        e = g_lane.put ? plat_write(f, at, p, n) : plat_read(f, at, p, n);
        if (e) { lane_break(); break; }
        *crc = crc32_update(*crc, p, n);
        *done += n;
        act_add(n);
        plat_sem_post(g_lane.put ? g_lane.empty[b] : g_lane.full[b]);
    }
    return e;
}

static bool cmd_put(client *c, uint64_t total, uint64_t offset, int lanes, uint8_t *mem) {
    int type;
    uint64_t have = 0;
    if (offset > total) return fail(c, EINVAL, "resume offset is beyond the file size");
    snprintf(c->part, sizeof c->part, "%s%s", c->a, PART_SUFFIX);
    if (strlen(c->part) >= PATH_CAP) return fail(c, ENAMETOOLONG, "path too long");
    int e = plat_stat(c->a, &type, NULL);
    if (e) return fail(c, e, "cannot read the target");
    if (type == PLAT_DIR) return fail(c, EISDIR, "a folder has that name");
    if (type == PLAT_FILE && offset == 0 && total == 0) { /* replaced below */ }
    if ((e = make_dirs(c->a, true))) return fail(c, e, "cannot create the parent folders");
    if ((e = plat_stat(c->part, &type, &have))) return fail(c, e, "cannot read the partial file");
    if (type == PLAT_DIR) return fail(c, EISDIR, "a folder has the partial file's name");
    if (offset && (type != PLAT_FILE || have < offset)) return fail(c, ESPIPE, "the partial file is shorter than the resume offset");
    uint64_t freeb = 0, all = 0;
    if (!plat_space(&freeb, &all) && total - offset > freeb + (have > offset ? have - offset : 0))
        return fail(c, ENOSPC, "not enough free space on the SD card");

    plat_file *f;
    if ((e = plat_open_write(c->part, offset, &f))) return fail(c, e, "cannot open the partial file");
    uint64_t t0 = plat_now_ms(), left = total - offset, id;
    act_size(offset, total);
    uint32_t crc = 0;
    if (lanes) {
        if (!lanes_open(mem, offset, total, lanes, true, &id)) { lanes_free(); plat_close(f, false); return fail(c, ENOMEM, "no memory for a transfer now"); }
        logf_("PUT %s starts at %llu of %llu over %d connections", c->a, (unsigned long long)offset, (unsigned long long)total, lanes);
        uint64_t done = 0;
        lanes_allow(id);
        bool sent = respond(c, 0, offset, id, NULL, 0);
        if (sent) e = lanes_run(f, &crc, &done); else lane_break();
        lanes_close();
        lanes_free();
        int e2 = plat_close(f, true);
        if (!e) e = e2;
        if (!e && done != left) { logf_("PUT interrupted, partial file kept: %s", c->a); return sent && fail(c, ECONNRESET, "a connection of the transfer was lost"); }
        goto received;
    }
    pipe_t_ p;
    plat_thread *t = pipe_open(&p, mem, f, offset, total) ? plat_thread_start(sd_writer, &p) : NULL;
    if (!t) {
        pipe_close(&p);
        plat_close(f, false);
        return fail(c, ENOMEM, "cannot start the SD thread");
    }
    logf_("PUT %s starts at %llu of %llu", c->a, (unsigned long long)offset, (unsigned long long)total);
    bool ok = respond(c, 0, offset, 0, NULL, 0);
    int i = 0;
    while (ok && left) {
        plat_sem_wait(p.empty);
        size_t n = left < CHUNK ? (size_t)left : CHUNK;
        ok = recv_all(c->fd, p.buf[i], n, IDLE_DATA_MS); // after an SD error too: keeps the stream in step
        if (!ok) { plat_sem_post(p.empty); break; }
        p.len[i] = n;
        plat_sem_post(p.full);
        i ^= 1;
        left -= n;
    }
    plat_sem_wait(p.empty);
    p.len[i] = 0;
    plat_sem_post(p.full);
    plat_thread_join(t);
    pipe_close(&p);
    e = plat_close(f, true);
    if (p.err) e = p.err;
    crc = p.crc;
    if (!ok) { logf_("PUT interrupted, partial file kept: %s", c->a); return false; }
received:
    if (e) return fail(c, e, e == EFBIG ? "file too large for this SD card's format" : e == ENOSPC ? "the SD card is full" : "writing to the SD card failed");
    if ((e = plat_stat(c->a, &type, NULL))) return fail(c, e, "cannot read the target");
    if (type == PLAT_FILE && (e = plat_unlink(c->a))) return fail(c, e, "cannot replace the old file");
    if ((e = plat_rename(c->part, c->a))) return fail(c, e, "cannot rename the partial file");
    logf_("PUT %s, %llu bytes in %llu ms", c->a, (unsigned long long)(total - offset), (unsigned long long)(plat_now_ms() - t0));
    return respond(c, 0, total - offset, crc, NULL, 0);
}

static bool cmd_get(client *c, uint64_t offset, uint64_t length, int lanes, uint8_t *mem) {
    plat_file *f;
    uint64_t size;
    int e = plat_open_read(c->a, &f, &size);
    if (e) return fail(c, e, "cannot open the file");
    if (offset > size) { plat_close(f, false); return fail(c, EINVAL, "offset is beyond the end of the file"); }
    uint64_t end = length && length < size - offset ? offset + length : size;
    act_size(offset, end);
    if (lanes) { // the size and the id come first, the count and the checksum at the end
        uint64_t id, done = 0;
        uint32_t crc = 0;
        if (!lanes_open(mem, offset, end, lanes, false, &id)) { lanes_free(); plat_close(f, false); return fail(c, ENOMEM, "no memory for a transfer now"); }
        lanes_allow(id);
        bool sent = respond(c, 0, end, id, NULL, 0);
        if (sent) e = lanes_run(f, &crc, &done); else lane_break();
        lanes_close();
        bool whole = !g_lane.broken && done == end - offset;
        lanes_free();
        plat_close(f, false);
        if (!sent) return false;
        return whole ? respond(c, 0, done, crc, NULL, 0) : fail(c, e ? e : ECONNRESET, e ? "reading the file failed" : "a connection of the transfer was lost");
    }
    pipe_t_ p;
    plat_thread *t = pipe_open(&p, mem, f, offset, end) ? plat_thread_start(sd_reader, &p) : NULL;
    if (!t) {
        pipe_close(&p);
        plat_close(f, false);
        return fail(c, ENOMEM, "cannot start the SD thread");
    }
    // As s2xfer does, v1 - v2 is the number of bytes that follow: for a range, v1 is its end.
    bool ok = respond(c, 0, end, offset, NULL, 0);
    for (int i = 0;; i ^= 1) {
        plat_sem_wait(p.full);
        size_t n = p.len[i];
        if (!n) break;
        if (ok && !send_all(c->fd, p.buf[i], n)) ok = false;
        if (!ok) p.stop = true;
        plat_sem_post(p.empty);
    }
    plat_thread_join(t);
    pipe_close(&p);
    plat_close(f, false);
    if (p.err) logf_("GET failed at the SD card (%d): %s", p.err, c->a);
    else if (!ok) logf_("GET stopped by the other side: %s", c->a);
    return ok && !p.err; // a short body cannot be reported in band: drop the connection
}

static bool cmd_hash(client *c, uint8_t *mem) {
    plat_file *f;
    uint64_t size;
    int e = plat_open_read(c->a, &f, &size);
    if (e) return fail(c, e, "cannot open the file");
    uint32_t crc = 0;
    act_size(0, size);
    for (uint64_t off = 0; off < size && !e; ) {
        size_t n = size - off < XFER_SIZE ? (size_t)(size - off) : XFER_SIZE;
        if (*g_quit) e = EINTR;
        else if (!(e = plat_read(f, off, mem, n))) crc = crc32_update(crc, mem, n);
        off += n;
        if (!e) act_add(n);
    }
    plat_close(f, false);
    return e ? fail(c, e, "reading the file failed") : respond(c, 0, crc, size, NULL, 0);
}

static bool cmd_copy(client *c, uint8_t *mem) {
    plat_file *in, *out;
    uint64_t size, freeb = 0, all = 0;
    int type, e;
    if ((e = plat_stat(c->b, &type, NULL))) return fail(c, e, "cannot read the target");
    if (type != PLAT_MISSING) return fail(c, EEXIST, "the target already exists");
    snprintf(c->part, sizeof c->part, "%s%s", c->b, PART_SUFFIX);
    if (strlen(c->part) >= PATH_CAP) return fail(c, ENAMETOOLONG, "path too long");
    if ((e = plat_open_read(c->a, &in, &size))) return fail(c, e, "cannot open the file");
    if (!plat_space(&freeb, &all) && size > freeb) e = ENOSPC;
    if (!e) e = make_dirs(c->b, true);
    if (!e) e = plat_open_write(c->part, 0, &out);
    if (e) { plat_close(in, false); return fail(c, e, "cannot create the copy"); }
    uint32_t crc = 0;
    act_size(0, size);
    for (uint64_t off = 0; off < size && !e; ) {
        size_t n = size - off < XFER_SIZE ? (size_t)(size - off) : XFER_SIZE;
        if (*g_quit) e = EINTR;
        else if (!(e = plat_read(in, off, mem, n))) e = plat_write(out, off, mem, n);
        if (!e) { crc = crc32_update(crc, mem, n); act_add(n); }
        off += n;
    }
    plat_close(in, false);
    int e2 = plat_close(out, true);
    if (!e) e = e2;
    if (!e) e = plat_rename(c->part, c->b);
    if (e) { plat_unlink(c->part); return fail(c, e, "copying failed"); }
    return respond(c, 0, size, crc, NULL, 0);
}

// ---------------------------------------------------------------- dispatch

static bool with_memory(client *c, int cmd, int flags, uint64_t a1, uint64_t a2) {
    // One transfer at a time keeps the memory use fixed. Others wait their turn.
    plat_mutex_lock(g_xfer_lock);
    bool ok;
    int lanes = (cmd == CMD_PUT || cmd == CMD_GET) && flags >= 2 && flags <= LANES_MAX ? flags : 0;
    size_t size = lanes ? LANE_BUFS * LANE_CHUNK : XFER_SIZE; // the system gives 2 MiB in either case
    uint8_t *mem = plat_xfer_alloc(size);
    act_begin(cmd == CMD_PUT ? NX2D_RECEIVING : cmd == CMD_GET ? NX2D_SENDING : cmd == CMD_HASH ? NX2D_CHECKING : NX2D_COPYING, c->a);
    if (!mem) ok = fail(c, ENOMEM, "no memory for a transfer now; close a game and retry");
    else ok = cmd == CMD_PUT ? cmd_put(c, a1, a2, lanes, mem) : cmd == CMD_GET ? cmd_get(c, a1, a2, lanes, mem)
            : cmd == CMD_HASH ? cmd_hash(c, mem) : cmd_copy(c, mem);
    if (mem) plat_xfer_free(mem, size);
    act_end();
    plat_mutex_unlock(g_xfer_lock);
    return ok;
}

static bool cmd_prove(client *c) {
    uint8_t mac[32];
    char hex[65];
    if (!g_token[0]) return fail(c, EACCES, "no access token on the SD card: install the helper from the app");
    if (!c->have_nonce) return fail(c, EACCES, "ask for a challenge first");
    c->have_nonce = false; // one attempt for each challenge
    char msg[80];
    int n = snprintf(msg, sizeof msg, "nx2d-auth-1:%s", c->nonce);
    hmac_sha256((const uint8_t *)g_token, strlen(g_token), msg, (size_t)n, mac);
    hex_encode(mac, 32, hex);
    if (strlen(c->req) != 64 || !ct_equal(hex, c->req, 64)) {
        plat_sleep_ms(1000);
        fail(c, EACCES, "wrong access token");
        return false;
    }
    c->authed = true;
    return respond(c, 0, 0, 0, NULL, 0);
}

static bool cmd_sysinfo(client *c) {
    uint64_t f = 0, t = 0;
    plat_space(&f, &t);
    char s[400];
    int n = snprintf(s, sizeof s,
                     "{\"version\":\"%s\",\"uptimeMs\":%llu,\"freeBytes\":%llu,\"totalBytes\":%llu,\"runningApp\":\"%016llx\",\"sshPort\":%d,\"sshKey\":\"%s\",\"awake\":true,\"lanes\":%d,\"titles\":1,\"saves\":1,\"album\":1,\"games\":1,\"fast\":\"%s\",\"fastPort\":%d}",
                     NX2D_VERSION, (unsigned long long)(plat_now_ms() - g_start), (unsigned long long)f,
                     (unsigned long long)t, (unsigned long long)plat_running_app(), g_ssh_port, nx2d_ssh_fingerprint(), LANES_MAX, nx2d_fast_state(), nx2d_fast_port());
    return respond(c, 0, 0, 0, s, (size_t)n);
}

static bool cmd_list(client *c, bool rec) {
    int type;
    uint64_t size;
    int e = plat_stat(c->a, &type, &size);
    if (e || type == PLAT_MISSING) return fail(c, e ? e : ENOENT, "not found");
    if (type == PLAT_FILE) return fail(c, ENOTDIR, "not a folder");
    buf_t out = {0};
    size_t base = strlen(c->a) == 1 ? 0 : strlen(c->a);
    plat_mutex_lock(g_meta_lock); // one listing's buffer at a time
    e = list_dir(c->a, base, rec, &out, 0);
    bool ok = e ? fail(c, e, e == E2BIG || e == ENOMEM ? "folder too large to list at once" : "cannot list the folder")
                : respond(c, 0, PLAT_DIR, 0, out.d, out.len);
    free(out.d);
    plat_mutex_unlock(g_meta_lock);
    return ok;
}

static void add_plugin(void *ctx, const char *name, bool closing) {
    buf_add(ctx, closing ? "closing " : "running ", 8);
    buf_add(ctx, name, strlen(name));
    buf_add(ctx, "\n", 1);
}
static bool cmd_plugins(client *c) {
    buf_t out = {0};
    int e = plat_plugins_running(add_plugin, &out);
    bool ok = e ? fail(c, e, e == ENOSYS ? "this kaiHEN version cannot list its plugins" : "kaiHEN did not answer")
                : respond(c, 0, 0, 0, out.d, out.len);
    free(out.d);
    return ok;
}
// Starts, stops or restarts a plugin. The helper may only restart itself: stopping would leave
// nothing to answer, and a forced end would look like a crash at the next start.
static bool cmd_plugin(client *c, size_t plen, int action) {
    const char *name = c->req;
    size_t n = strlen(name);
    if (!n || n != plen || n >= PLUGIN_NAME_CAP || name[0] == '.' || strpbrk(name, "/\\:") || action < PLUGIN_START || action > PLUGIN_FORCE_RESTART)
        return fail(c, EINVAL, "bad plugin name or action");
    bool self = strcasecmp(name, "nx2upload") == 0;
    if (self && action != PLUGIN_RESTART) return fail(c, EPERM, "the helper cannot stop itself");
    if (self && plat_mutex_try(g_xfer_lock)) plat_mutex_unlock(g_xfer_lock);
    else if (self) return fail(c, EBUSY, "a transfer is running");
    if (self && nx2d_fast_moving()) return fail(c, EBUSY, "a transfer is running");
    if (self && titles_busy()) return fail(c, EBUSY, "a game is being installed");
    plat_plugin_result r;
    int e = plat_plugin_action(name, action, !self, &r);
    logf_("plugin %s: action %d, error %d, result 0x%x, stage %u", name, action, e, r.result, r.stage);
    if (e) return fail(c, e, e == EALREADY ? "the plugin is running already" : e == ESRCH ? "the plugin is not running"
                           : e == EBUSY ? "kaiHEN is busy with another plugin or a game start"
                           : e == ENOTSUP ? "kaiHEN cannot tell which process is this plugin until the console restarts"
                           : e == ENOSYS ? "this kaiHEN version cannot control plugins" : "kaiHEN did not answer");
    return respond(c, 0, r.result, (uint64_t)r.stage << 32 | r.outcome, NULL, 0);
}

// ---------------------------------------------------------------- installed games (titles.h)

static bool title_reply(client *c, title_error e, const char *text) {
    if (!e.err) return respond(c, 0, 0, 0, text, text ? strlen(text) : 0);
    char s[256];
    if (e.rc) snprintf(s, sizeof s, "%s (code 0x%x)", e.what, (unsigned)e.rc); else snprintf(s, sizeof s, "%s", e.what);
    return fail(c, e.err, s);
}
typedef struct { uint8_t *buf[2]; size_t len[2]; title_error err; plat_sem *empty, *full; } title_pipe;
static void title_writer(void *arg) {
    title_pipe *p = arg;
    for (int i = 0;; i ^= 1) {
        plat_sem_wait(p->full);
        size_t n = p->len[i];
        if (!n) return;
        if (!p->err.err) { p->err = titles_content_write(p->buf[i], n); act_add(n); }
        plat_sem_post(p->empty);
    }
}
// Answers twice: whether the console wants the data (v1 = 1), and after the data the result.
static bool title_content(client *c, const uint8_t id[16], uint64_t size) {
    bool have, ok;
    title_error e = titles_content_open(c, id, size, &have);
    if (e.err) return title_reply(c, e, NULL);
    if (have) return respond(c, 0, 0, 0, NULL, 0);
    uint8_t *mem = plat_xfer_alloc(XFER_SIZE);
    title_pipe p = {{mem, mem ? mem + CHUNK : NULL}, {0, 0}, {0, 0, NULL}, plat_sem_new(2), plat_sem_new(0)};
    plat_thread *t = mem && p.empty && p.full ? plat_thread_start(title_writer, &p) : NULL;
    act_begin(NX2D_RECEIVING, "a game");
    act_size(0, size);
    if (!t) { titles_content_close(false); ok = fail(c, ENOMEM, "no memory for a transfer now; close a game and retry"); }
    else {
        ok = respond(c, 0, 1, 0, NULL, 0);
        int i = 0;
        for (uint64_t left = size; ok && left; i ^= 1) {
            size_t n = left < CHUNK ? (size_t)left : CHUNK;
            plat_sem_wait(p.empty);
            if (!(ok = recv_all(c->fd, p.buf[i], n, IDLE_DATA_MS))) { plat_sem_post(p.empty); break; }
            p.len[i] = n;
            plat_sem_post(p.full);
            left -= n;
        }
        plat_sem_wait(p.empty);
        p.len[i] = 0;
        plat_sem_post(p.full);
        plat_thread_join(t);
        e = titles_content_close(ok && !p.err.err);
        if (p.err.err) e = p.err;
        if (ok) ok = title_reply(c, e, NULL);
    }
    act_end();
    if (p.empty) plat_sem_free(p.empty);
    if (p.full) plat_sem_free(p.full);
    if (mem) plat_xfer_free(mem, XFER_SIZE);
    return ok;
}
static bool title_ticket(client *c, uint64_t tn, uint64_t cn) {
    if (tn < 0x180 || tn > 0x4000 || !cn || cn > 0x4000) return fail(c, EINVAL, "bad ticket");
    uint8_t *b = malloc((size_t)(tn + cn));
    if (!b) return fail(c, ENOMEM, "out of memory");
    bool ok = respond(c, 0, 1, 0, NULL, 0) && recv_all(c->fd, b, (size_t)(tn + cn), IDLE_DATA_MS);
    if (ok) ok = title_reply(c, titles_ticket(c, b, (size_t)tn, b + tn, (size_t)cn), NULL);
    free(b);
    return ok;
}
static bool id16(const char *s, uint8_t out[16]) {
    if (strlen(s) != 32) return false;
    for (int i = 0; i < 32; i++) {
        int v = s[i] >= '0' && s[i] <= '9' ? s[i] - '0' : s[i] >= 'a' && s[i] <= 'f' ? s[i] - 'a' + 10 : -1;
        if (v < 0) return false;
        out[i / 2] = (uint8_t)(i % 2 ? out[i / 2] | v : v << 4);
    }
    return true;
}
static bool cmd_title(client *c, size_t plen, int what, uint64_t a1, uint64_t a2) {
    uint8_t id[16];
    char text[256] = "";
    bool ok;
    if (strlen(c->req) != plen) return fail(c, EINVAL, "bad request");
    if ((what == TITLE_CONTENT || what == TITLE_COMMIT) && !id16(c->req, id)) return fail(c, EINVAL, "bad content ID");
    if (what == TITLE_LIST) {
        char *s = titles_list();
        ok = s ? respond(c, 0, 0, 0, s, strlen(s)) : fail(c, ENOMEM, "out of memory");
        free(s);
        return ok;
    }
    plat_mutex_lock(g_xfer_lock); // one at a time, and never beside a transfer
    title_error e;
    switch (what) {
    case TITLE_BEGIN: ok = title_reply(c, titles_begin(c, a1 > 255 ? 0 : (int)a1, a2, c->req), NULL); break;
    case TITLE_CONTENT: ok = title_content(c, id, a1); break;
    case TITLE_TICKET: ok = title_ticket(c, a1, a2); break;
    case TITLE_COMMIT: e = titles_commit(c, id, text, sizeof text); ok = title_reply(c, e, text); break;
    case TITLE_ABORT: titles_abort(c); ok = respond(c, 0, 0, 0, NULL, 0); break;
    case TITLE_REMOVE: ok = title_reply(c, titles_remove(a1), NULL); break;
    default: ok = fail(c, ENOSYS, "unknown command");
    }
    plat_mutex_unlock(g_xfer_lock);
    return ok;
}

// a1: the save's ID, or for SAVE_APP the title number. The path is the archive.
static bool cmd_save(client *c, size_t plen, int what, uint64_t a1) {
    bool ok;
    if (strlen(c->req) != plen || ((what == SAVE_BACKUP || what == SAVE_RESTORE || what == SAVE_FOLDER) && !sd_path(c->req, c->a))) return fail(c, EINVAL, "bad path");
    plat_mutex_lock(g_xfer_lock);
    if (what == SAVE_LIST) {
        char *s = saves_list();
        ok = s ? respond(c, 0, 0, 0, s, strlen(s)) : fail(c, EIO, "the console did not list its saves");
        free(s);
    } else if (what == SAVE_APP) {
        void *d = NULL;
        size_t n = 0;
        uint32_t rc = plat_app_info(a1, &d, &n);
        ok = rc ? title_reply(c, (title_error){ENOENT, rc, "the console has no name for this game"}, NULL) : respond(c, 0, 0, 0, d, n);
        free(d);
    } else if (what == SAVE_BACKUP) ok = title_reply(c, saves_backup(a1, c->a), NULL);
    else if (what == SAVE_RESTORE) ok = title_reply(c, saves_restore(a1, c->a), NULL);
    else if (what == SAVE_CARD) {
        char *s = saves_card();
        ok = s ? respond(c, 0, 0, 0, s, strlen(s)) : fail(c, ENOMEM, "out of memory");
        free(s);
    }
    else if (what == SAVE_CLEAR) ok = title_reply(c, saves_clear(a1), NULL);
    else if (what == SAVE_FOLDER) ok = title_reply(c, saves_from(a1, c->a), NULL);
    else ok = fail(c, ENOSYS, "unknown command");
    plat_mutex_unlock(g_xfer_lock);
    return ok;
}

// The console's album. The path is the capture's id. ALBUM_READ: a1 the offset, a2 how much. ALBUM_DELETE: for good.
static bool cmd_album(client *c, size_t plen, int what, uint64_t a1, uint64_t a2) {
    bool ok;
    if (strlen(c->req) != plen) return fail(c, EINVAL, "bad id");
    plat_mutex_lock(g_xfer_lock);
    if (what == ALBUM_LIST) {
        char *s = NULL;
        uint32_t rc = plat_album_list(&s);
        ok = rc ? title_reply(c, (title_error){EIO, rc, "the console did not list its album"}, NULL) : respond(c, 0, 0, 0, s, strlen(s));
        free(s);
    } else if (what == ALBUM_READ) {
        void *d = NULL;
        size_t n = 0;
        uint64_t total = 0;
        uint32_t rc = plat_album_read(c->req, a1, a2, &d, &n, &total);
        ok = rc ? title_reply(c, (title_error){ENOENT, rc, "the console did not give this capture"}, NULL) : respond(c, 0, total, 0, d, n);
        free(d);
    } else if (what == ALBUM_DELETE) {
        uint32_t rc = plat_album_delete(c->req);
        ok = title_reply(c, rc ? (title_error){EIO, rc, "the console did not delete this capture"} : (title_error){0, 0, NULL}, NULL);
    } else ok = fail(c, ENOSYS, "unknown command");
    plat_mutex_unlock(g_xfer_lock);
    return ok;
}

#define CIV7 0x0100C3601518C000ull // its save starts kaiHEN
static title_error game_delete(uint64_t app) {
    char p[80];
    int type;
    if (app < 0x0100000000010000ull || app & 0x1FFF) return (title_error){EINVAL, 0, "this is not a game"};
    if (app == CIV7) return (title_error){EPERM, 0, "Civilization VII starts kaiHEN and is never deleted"};
    if (plat_running_app() == app) return (title_error){EBUSY, 0, "close the game first"};
    if (titles_busy()) return (title_error){EBUSY, 0, "an install is running"};
    for (int i = 0; i < 2; i++) { // its record would be wrong afterwards
        snprintf(p, sizeof p, TITLES_DIR "/%016llx.txt", (unsigned long long)(app | (i ? 0x800 : 0)));
        if (plat_stat(p, &type, NULL) || type != PLAT_MISSING) return (title_error){EPERM, 0, "nx2upload installed this game. Remove it on the Install tab"};
    }
    nx2d_log("games: deleting %016llx", (unsigned long long)app);
    uint32_t rc = plat_game_delete(app);
    nx2d_log("games: deleted %016llx (0x%x)", (unsigned long long)app, (unsigned)rc);
    return rc ? (title_error){EIO, rc, "the console did not delete it"} : (title_error){0, 0, NULL};
}
static bool cmd_game(client *c, size_t plen, int what, uint64_t a1) {
    bool ok;
    if (plen) return fail(c, EINVAL, "bad request");
    plat_mutex_lock(g_xfer_lock);
    if (what == GAME_LIST) {
        char *s = NULL;
        uint32_t rc = plat_games_list(&s);
        ok = rc ? title_reply(c, (title_error){EIO, rc, "the console did not list its games"}, NULL) : respond(c, 0, 0, 0, s, strlen(s));
        free(s);
    } else if (what == GAME_DELETE) ok = title_reply(c, game_delete(a1), NULL);
    else ok = fail(c, ENOSYS, "unknown command");
    plat_mutex_unlock(g_xfer_lock);
    return ok;
}

static bool handle(client *c, int cmd, int flags, size_t plen, uint64_t a1, uint64_t a2) {
    if (cmd == CMD_HELLO) {
        uint64_t f = 0, t = 0;
        char s[64];
        if (c->authed) plat_space(&f, &t);
        int n = snprintf(s, sizeof s, "nx2d %s auth=%s", NX2D_VERSION, g_token[0] ? "token" : "unpaired");
        return respond(c, 0, 1, f, s, (size_t)n);
    }
    if (cmd == CMD_QUIT) { respond(c, 0, 0, 0, NULL, 0); return false; }
    if (cmd == CMD_AUTH_BEGIN) {
        uint8_t r[32];
        plat_random(r, sizeof r);
        hex_encode(r, 32, c->nonce);
        c->have_nonce = true;
        return respond(c, 0, 0, 0, c->nonce, 64);
    }
    if (cmd == CMD_AUTH_PROVE) return cmd_prove(c);
    if (!c->authed) { fail(c, EACCES, "not authenticated"); return false; }
    if (cmd == CMD_SYSINFO) return cmd_sysinfo(c);
    if (cmd == CMD_LOG) {
        char *copy = malloc(LOG_SIZE);
        if (!copy) return fail(c, ENOMEM, "out of memory");
        plat_mutex_lock(g_log_lock);
        size_t n = g_log_len;
        memcpy(copy, g_log, n);
        plat_mutex_unlock(g_log_lock);
        bool ok = respond(c, 0, 0, 0, copy, n);
        free(copy);
        return ok;
    }

    if (cmd == CMD_LANE) return cmd_lane(c, a1, a2);
    if (cmd == CMD_AWAKE) {
        static uint32_t last = 1; // logs changes only: the app asks every few seconds
        plat_mutex_lock(g_meta_lock);
        uint32_t rc = plat_stay_awake();
        if (rc != last) logf_(rc ? "cannot keep the console awake: 0x%x" : "keeping the console awake (0x%x)", (unsigned)rc);
        last = rc;
        plat_mutex_unlock(g_meta_lock);
        return respond(c, 0, rc, 0, NULL, 0);
    }
    if (cmd == CMD_TITLE) return cmd_title(c, plen, flags, a1, a2);
    if (cmd == CMD_SAVE) return cmd_save(c, plen, flags, a1);
    if (cmd == CMD_ALBUM) return cmd_album(c, plen, flags, a1, a2);
    if (cmd == CMD_GAME) return cmd_game(c, plen, flags, a1);
    if (cmd == CMD_PLUGINS) return cmd_plugins(c);
    if (cmd == CMD_PLUGIN) return cmd_plugin(c, plen, flags);

    size_t l1 = strlen(c->req);
    bool two = cmd == CMD_RENAME || cmd == CMD_COPY;
    // A NUL is allowed only as the separator of a two-path command.
    if ((two ? l1 + 1 + strlen(c->req + l1 + 1) : l1) != plen || !sd_path(c->req, c->a) || (two && !sd_path(c->req + l1 + 1, c->b)))
        return fail(c, EINVAL, "bad path");
    if (is_secret(c->a) || (two && is_secret(c->b))) return fail(c, EPERM, "the access token and the SSH key are not served");

    int type, e;
    uint64_t size, count = 0;
    nx2d_fast_let_go();
    switch (cmd) {
    case CMD_ROOM: { // makes a file a1 bytes long, for a transfer over SW2Transfer's connections
        if (!writable(c->a)) return fail(c, EPERM, "that folder is protected");
        for (int i = 0; nx2d_fast_holds(c->a); i++) { // connections that were cut off end within moments
            if (i == 50) return fail(c, EBUSY, "another connection still writes to this file");
            plat_sleep_ms(100);
        }
        nx2d_fast_let_go();
        plat_file *f;
        if ((e = make_dirs(c->a, true)) || (e = plat_open_write(c->a, a1, &f)) || (e = plat_close(f, true))) return fail(c, e, e == ENOSPC ? "the SD card is full" : "cannot make room for the file");
        return respond(c, 0, a1, 0, NULL, 0);
    }
    case CMD_STAT:
        if ((e = plat_stat(c->a, &type, &size))) return fail(c, e, "cannot read the path");
        return respond(c, 0, type == PLAT_FILE ? size : 0, (uint64_t)type, NULL, 0);
    case CMD_CREATED: { int64_t made, saved; plat_times(c->a, &made, &saved); return respond(c, 0, (uint64_t)made, (uint64_t)saved, NULL, 0); }
    case CMD_LIST: return cmd_list(c, flags & FLAG_RECURSIVE);
    case CMD_GET: case CMD_HASH: return with_memory(c, cmd, flags, a1, a2);
    case CMD_COPY:
        if (!writable(c->b)) return fail(c, EPERM, "that folder is protected");
        return with_memory(c, cmd, flags, a1, a2);
    case CMD_PUT:
        if (!writable(c->a)) return fail(c, EPERM, "that folder is protected");
        return with_memory(c, cmd, flags, a1, a2);
    case CMD_MKDIR:
        if (!writable(c->a)) return fail(c, EPERM, "that folder is protected");
        return (e = make_dirs(c->a, false)) ? fail(c, e, "cannot create the folder") : respond(c, 0, 0, 0, NULL, 0);
    case CMD_RENAME:
        if (!removable(c->a) || !writable(c->b)) return fail(c, EPERM, "that folder is protected");
        if ((e = plat_stat(c->b, &type, NULL))) return fail(c, e, "cannot read the target");
        if (type != PLAT_MISSING && strcasecmp(c->a, c->b) != 0) return fail(c, EEXIST, "the target already exists");
        if ((e = make_dirs(c->b, true)) || (e = plat_rename(c->a, c->b))) return fail(c, e, "cannot rename");
        logf_("renamed %s", c->a);
        return respond(c, 0, 0, 0, NULL, 0);
    case CMD_DEL:
        if (!removable(c->a)) return fail(c, EPERM, "that folder is protected");
        if ((e = plat_stat(c->a, &type, NULL))) return fail(c, e, "cannot read the path");
        if (type == PLAT_MISSING) return fail(c, ENOENT, "not found");
        if (type == PLAT_FILE) { e = plat_unlink(c->a); count = 1; }
        else if (flags & FLAG_RECURSIVE) e = delete_tree(c->a, &count, 0);
        else { e = plat_rmdir(c->a); count = 1; }
        logf_("deleted %llu entries at %s", (unsigned long long)count, c->a);
        return e ? fail(c, e, "cannot delete") : respond(c, 0, count, 0, NULL, 0);
    default: return fail(c, ENOSYS, "unknown command");
    }
}

static void client_main(void *arg) {
    slot *s = arg;
    client *c = s->c;
    uint8_t h[24];
    for (;;) {
        if (!recv_all(c->fd, h, sizeof h, c->authed ? IDLE_CMD_MS : IDLE_AUTH_MS)) break;
        size_t plen = (size_t)h[6] << 8 | h[7];
        if (memcmp(h, "S2X1", 4) != 0 || plen > REQ_PATH_MAX) break;
        if (plen && !recv_all(c->fd, c->req, plen, IDLE_AUTH_MS)) break;
        c->req[plen] = c->req[plen + 1] = '\0';
        if (!handle(c, h[4], h[5], plen, rd64(h + 8), rd64(h + 16))) break;
    }
    if (titles_busy()) { // an install ends with its connection
        plat_mutex_lock(g_xfer_lock);
        titles_abort(c);
        plat_mutex_unlock(g_xfer_lock);
    }
    logf_("client left");
    nx2d_close(c->fd, *g_quit);
    free(c);
    __atomic_store_n(&s->state, 2, __ATOMIC_RELEASE);
}

// ---------------------------------------------------------------- listening

static int open_socket(int type, int port) {
    int fd = socket(AF_INET, type, 0), one = 1;
    if (fd < 0) return -1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)port), .sin_addr.s_addr = htonl(INADDR_ANY)};
    if (bind(fd, (struct sockaddr *)&a, sizeof a) < 0 || (type == SOCK_STREAM && listen(fd, MAX_CLIENTS) < 0)) {
        close(fd);
        return -1;
    }
    nx2d_listener(fd);
    return fd;
}

// Nothing here may wait for a socket: one that lost its network can keep a thread for good.
static void may_wait(int fd, bool on) {
    int f = fcntl(fd, F_GETFL, 0);
    if (f >= 0) fcntl(fd, F_SETFL, on ? f & ~O_NONBLOCK : f | O_NONBLOCK);
}
bool nx2d_shut(int port, uint16_t *from) {
    int fd = socket(AF_INET, SOCK_STREAM, 0), err = 0;
    *from = 0;
    if (fd < 0) return false;
    struct linger now = {.l_onoff = 1}; // leaves nothing behind
    setsockopt(fd, SOL_SOCKET, SO_LINGER, &now, sizeof now);
    may_wait(fd, false);
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)}, me = {0};
    socklen_t n = sizeof me, m = sizeof err;
    if (connect(fd, (struct sockaddr *)&a, sizeof a) < 0) {
        err = errno;
        struct pollfd p = {.fd = fd, .events = POLLOUT};
        if (err == EINPROGRESS || err == EAGAIN) err = poll(&p, 1, 1000) <= 0 ? ETIMEDOUT : getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &m) ? errno : err;
    }
    if (!err && !getsockname(fd, (struct sockaddr *)&me, &n)) *from = ntohs(me.sin_port);
    close(fd);
    if (err) logf_("port %d does not answer the helper itself (%d)", port, err);
    return err && err != ETIMEDOUT; // too busy is not shut
}
void nx2d_close(int fd, bool ending) {
    struct linger now = {.l_onoff = 1};
    if (ending) setsockopt(fd, SOL_SOCKET, SO_LINGER, &now, sizeof now);
    close(fd);
}
int nx2d_accept(int listener, uint16_t knock) {
    struct sockaddr_in a = {0};
    socklen_t n = sizeof a;
    int fd = accept(listener, (struct sockaddr *)&a, &n);
    if (fd >= 0 && knock && a.sin_addr.s_addr == htonl(INADDR_LOOPBACK) && ntohs(a.sin_port) == knock) { close(fd); return -1; }
    if (fd < 0) plat_sleep_ms(20); // a broken listener may go on saying that somebody is there
    else may_wait(fd, true); // it can take this from the listener
    return fd;
}
void nx2d_listener(int fd) { may_wait(fd, false); }

static void reap(bool all) {
    for (int i = 0; i < MAX_CLIENTS; i++) {
        slot *s = &g_slots[i];
        int st = __atomic_load_n(&s->state, __ATOMIC_ACQUIRE);
        if (st == 2 || (all && st == 1)) {
            plat_thread_join(s->thread);
            s->state = 0;
        }
    }
}

static void accept_client(int listener, uint16_t knock) {
    int fd = nx2d_accept(listener, knock);
    if (fd < 0) return;
    reap(false);
    slot *s = NULL;
    for (int i = 0; i < MAX_CLIENTS && !s; i++)
        if (g_slots[i].state == 0) s = &g_slots[i];
    client *c = s ? calloc(1, sizeof *c) : NULL;
    if (!c) { close(fd); return; }
    int one = 1;
    struct timeval tv = {.tv_sec = IDLE_DATA_MS / 1000};
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    c->fd = fd;
    s->c = c;
    s->state = 1;
    logf_("client connected");
    if (!(s->thread = plat_thread_start(client_main, s))) {
        logf_("no memory for a client thread");
        s->state = 0;
        close(fd);
        free(c);
    }
}

// false: the socket is broken.
static bool answer_discovery(int fd) {
    char q[16], r[128];
    struct sockaddr_in from;
    socklen_t fl = sizeof from;
    ssize_t n = recvfrom(fd, q, sizeof q, MSG_DONTWAIT, (struct sockaddr *)&from, &fl);
    if (n < 0) return errno == EAGAIN || errno == EINTR;
    if (n != 4 || memcmp(q, "NX2?", 4) != 0) return true;
    int m = snprintf(r, sizeof r, "NX2! proto=1 port=%d ver=%s auth=%s", g_port, NX2D_VERSION, g_token[0] ? "token" : "unpaired");
    sendto(fd, r, (size_t)m, MSG_DONTWAIT, (struct sockaddr *)&from, fl);
    return true;
}

static void load_token(void) {
    plat_file *f;
    uint64_t size;
    char t[65] = {0};
    g_token[0] = '\0';
    if (plat_open_read(TOKEN_FILE, &f, &size)) { logf_("no token file: every command is refused"); return; }
    bool ok = size >= 64 && size <= 66 && plat_read(f, 0, t, 64) == 0; // allows a line end
    plat_close(f, false);
    if (!ok || strspn(t, "0123456789abcdef") != 64) { logf_("the token file is not 64 hex digits: ignored"); return; }
    memcpy(g_token, t, 65);
}

static void fast_main(void *arg) { (void)arg; nx2d_fast_serve(g_quit); }
static void ssh_main(void *arg) { (void)arg; nx2d_ssh_serve(g_ssh_port, g_quit); }

void nx2d_serve(int port, int ssh_port, volatile bool *quit) {
    plat_thread *ssh = NULL, *fast = NULL;
    g_ssh_port = ssh_port;
    g_quit = quit;
    g_port = port;
    if (!g_start) g_start = plat_now_ms();
    if (!g_log_lock) g_log_lock = plat_mutex_new();
    titles_init();
    g_xfer_lock = plat_mutex_new();
    g_meta_lock = plat_mutex_new();
    if (!g_log_lock || !g_xfer_lock || !g_meta_lock) return;
    logf_("nx2d %s", NX2D_VERSION);
    load_token();
    int tcp = -1, udp = -1;
    uint16_t knock = 0;
    uint64_t knocked = plat_now_ms();
    bool deaf = false;
    uint64_t pt_at = 0;
    while (!*quit) {
        reap(false);
        if (plat_now_ms() - pt_at >= 15000) { pt_at = plat_now_ms(); playtime_tick(); } // time an nx2-flow game
        if (g_ssh_port && g_healthy && !ssh && !(ssh = plat_thread_start_stack(ssh_main, NULL, 0x20000))) g_ssh_port = 0;
        if (g_healthy && !fast && nx2d_fast_on() && !(fast = plat_thread_start_stack(fast_main, NULL, 0x40000))) nx2d_fast_refused("no thread for them");
        if (tcp < 0 && (tcp = open_socket(SOCK_STREAM, port)) >= 0) logf_("listening on port %d", port);
        if (udp < 0) udp = open_socket(SOCK_DGRAM, port);
        if (tcp < 0) { plat_sleep_ms(1000); continue; }
        struct pollfd p[2] = {{.fd = tcp, .events = POLLIN}, {.fd = udp, .events = POLLIN}};
        int r = poll(p, udp >= 0 ? 2 : 1, 500);
        if (r < 0 && errno != EINTR) p[0].revents = p[1].revents = POLLERR;
        else if (r <= 0) p[0].revents = p[1].revents = 0;
        // Without its network the console leaves the discovery socket readable and broken.
        if (udp >= 0 && p[1].revents && (!(p[1].revents & POLLIN) || !answer_discovery(udp))) {
            if (!deaf) logf_("the discovery socket broke (events 0x%x)", (unsigned)p[1].revents);
            deaf = true;
            close(udp); udp = -1;
            plat_sleep_ms(200);
        }
        if (p[0].revents & POLLIN) accept_client(tcp, knock);
        else if (p[0].revents) { // the network went away (sleep, airplane mode): start again
            logf_("network lost, listening again");
            close(tcp);
            tcp = -1;
            plat_sleep_ms(1000);
            continue;
        }
        // By the clock, whatever else goes on: a socket that always has something must not put this off.
        if (plat_now_ms() - knocked < NX2D_KNOCK_MS) continue;
        knocked = plat_now_ms();
        deaf = false;
        if (nx2d_shut(port, &knock)) {
            logf_("the console closed the port, listening again");
            close(tcp);
            if (udp >= 0) close(udp);
            tcp = udp = -1;
        }
    }
    if (tcp >= 0) close(tcp);
    if (udp >= 0) close(udp);
    if (ssh) plat_thread_join(ssh);
    if (fast) plat_thread_join(fast);
    reap(true);
    logf_("server stopped");
}

// ---------------------------------------------------------------- crash guard

// A start that is skipped does nothing but rename the mark. The log comes after the guard is set,
// so that a fault in it is caught as well.
bool nx2d_guard_begin(void) {
    int type;
    nx2d_move_home();
    if (plat_stat(DISABLE_FILE, &type, NULL) || type != PLAT_MISSING) return false;
    if (plat_stat(GUARD_FILE, &type, NULL)) return false;
    if (type == PLAT_FILE) { if (plat_rename(GUARD_FILE, SKIPPED_FILE)) plat_unlink(GUARD_FILE); return false; }
    plat_file *f;
    if (make_dirs(NX2D_CONFIG_DIR, false) || plat_open_write(GUARD_FILE, 0, &f) || plat_close(f, true)) return false;
    nx2d_log_start();
    nx2d_log("---- helper %s starts", NX2D_VERSION);
    if (g_moved) nx2d_log("%s", g_moved);
    if (!plat_stat(SKIPPED_FILE, &type, NULL) && type == PLAT_FILE) {
        nx2d_log("the run before ended within 30 seconds, so one start was skipped");
        plat_unlink(SKIPPED_FILE);
    }
    return true;
}

void nx2d_guard_ok(void) { g_healthy = true; plat_unlink(GUARD_FILE); }
