// SPDX-License-Identifier: GPL-3.0-or-later
#include "covers.h"
#include "jpeg.h"
#include "jpeg.h"
#include "saves.h"
#include "sys.h"
#include <pthread.h>
#include <stdlib.h>
#include <string.h>

static uint32_t le32(const uint8_t *b) { return (uint32_t)b[0] | (uint32_t)b[1] << 8 | (uint32_t)b[2] << 16 | (uint32_t)b[3] << 24; }
static uint64_t le64(const uint8_t *b) { return (uint64_t)le32(b + 4) << 32 | le32(b); }
static bool at(FILE *f, uint64_t off, void *b, size_t n) { return off < 1ull << 40 && !fseeko(f, (off_t)off, SEEK_SET) && fread(b, 1, n, f) == n; }
static uint8_t *small(const uint8_t *jpg, size_t n, int size) {
    uint8_t *o = malloc((size_t)(size * size * 4));
    if (o && !jpeg_icon(jpg, n, size, o)) { free(o); o = NULL; }
    return o;
}

// A NUP holds up to 256 packages (the game, its update, DLC). Each has a block of facts: a number, a size, the bytes.
// In order they are NPDM, NACP, icon and three texts. Some tools count them from 0, others from 1; the NPDM starts with META.
enum { FACTS = 8, NACP_FACT = 1, ICON_FACT = 2, ICON_MAX = 2 << 20 };
static bool newer(const char *a, const char *b) { // by their numbers
    while (*a || *b) {
        unsigned long x = strtoul(a, (char **)&a, 10), y = strtoul(b, (char **)&b, 10);
        if (x != y) return x > y;
        while (*a && (*a < '0' || *a > '9')) a++;
        while (*b && (*b < '0' || *b > '9')) b++;
    }
    return false;
}
uint8_t *nup_look(FILE *f, int size, char *ver, size_t cap) {
    uint8_t h[0x80], p[0x40], e[12], *o = NULL;
    char best[17] = "";
    if (!at(f, 0, h, sizeof h) || memcmp(h, "NUP\1", 4)) return NULL;
    uint64_t toc = le64(h + 8);
    uint32_t count = le32(h + 0x48);
    if (!at(f, toc, p, 4) || memcmp(p, "TOC\1", 4) || !count || count > 256) return NULL;
    for (uint32_t k = 0; k < count; k++) {
        if (!at(f, toc + 0x30 + k * 0x40ull, p, sizeof p)) break;
        uint64_t pos = le64(p + 0x20), end = pos + le32(p + 0x28), where[FACTS] = {0};
        uint32_t len[FACTS] = {0};
        int first = 0;
        if (le32(p + 0x28) > 8u << 20) continue;
        for (int i = 0; i < 64 && pos + sizeof e <= end && at(f, pos, e, sizeof e); i++) {
            uint32_t kind = (uint32_t)e[0] | (uint32_t)e[1] << 8, n = le32(e + 4);
            if (n > end - pos - 8) break;
            if (kind < FACTS) { where[kind] = pos + 8; len[kind] = n; if (!memcmp(e + 8, "META", 4)) first = (int)kind; }
            pos += 8 + (uint64_t)n;
        }
        int i = first + NACP_FACT;
        char v[17] = "";
        if (i < FACTS && len[i] >= 0x3070 && at(f, where[i] + 0x3060, v, 16)) {
            for (char *c = v; *c; c++) if (*c < ' ' || *c > '~') { *c = '\0'; break; }
            if (v[0] && (!best[0] || newer(v, best))) memcpy(best, v, sizeof best);
        }
        i = first + ICON_FACT;
        if (o) continue;
        uint8_t *b = i < FACTS && len[i] > 4 && len[i] <= ICON_MAX ? malloc(len[i]) : NULL;
        if (b && at(f, where[i], b, len[i])) o = small(b, len[i], size);
        free(b);
    }
    if (best[0]) snprintf(ver, cap, "%s", best);
    return o;
}

// The console's own icons come from the helper, on a thread: it answers late while a file is on its way.
enum { WANTED, HERE, NONE };
static struct { uint64_t id; int state; uint8_t *px; } g_c[96];
static int g_n, g_size;
static bool g_run, g_done;
static volatile bool g_stop;
static pthread_t g_t;
static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
static void *work(void *a) {
    (void)a;
    bool up = true;
    for (int i = 0;; i++) {
        pthread_mutex_lock(&g_lock);
        bool more = i < g_n && !g_stop, want = more && g_c[i].state == WANTED;
        uint64_t id = more ? g_c[i].id : 0;
        if (!more) g_done = true;
        pthread_mutex_unlock(&g_lock);
        if (!more) return NULL;
        if (!want) continue;
        size_t n = 0;
        uint8_t *b = up ? helper_icon(sys_helper_port(), id, &n, &up) : NULL, *px = b ? small(b, n, g_size) : NULL;
        free(b);
        pthread_mutex_lock(&g_lock);
        g_c[i].px = px;
        g_c[i].state = px ? HERE : NONE;
        pthread_mutex_unlock(&g_lock);
    }
}
bool cover_get(uint64_t id, int size, bool ask, uint8_t **out) {
    int i = 0;
    *out = NULL;
    if (g_run && g_done) { pthread_join(g_t, NULL); g_run = false; }
    pthread_mutex_lock(&g_lock);
    while (i < g_n && g_c[i].id != id) i++;
    if (i == g_n && ask && !g_run && g_n < (int)(sizeof g_c / sizeof *g_c)) { g_c[g_n].id = id; g_c[g_n++].state = WANTED; }
    bool known = i < g_n, wait = known && g_c[i].state == WANTED;
    if (known && g_c[i].state == HERE && (*out = malloc((size_t)(size * size * 4)))) memcpy(*out, g_c[i].px, (size_t)(size * size * 4));
    pthread_mutex_unlock(&g_lock);
    if (wait && !g_run) {
        pthread_attr_t t;
        g_size = size;
        g_done = false;
        pthread_attr_init(&t);
        pthread_attr_setstacksize(&t, 0x20000);
        g_run = !pthread_create(&g_t, &t, work, NULL);
        pthread_attr_destroy(&t);
        if (!g_run) g_c[i].state = NONE;
    }
    return wait || (!known && ask);
}
void covers_again(void) {
    if (g_run && g_done) { pthread_join(g_t, NULL); g_run = false; }
    if (g_run) return;
    for (int i = 0; i < g_n; i++) if (g_c[i].state == NONE) g_c[i--] = g_c[--g_n]; // the helper may have started since
}
void covers_end(void) {
    g_stop = true;
    if (g_run) pthread_join(g_t, NULL);
    g_run = false;
}
