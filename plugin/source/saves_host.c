// SPDX-License-Identifier: GPL-3.0-or-later
// Stands in for the console's save data in tests: /.saves/<id>/{info,data/} in the test folder, info
// being "<app> <type> <size> <journal> <user>". Like the console, changes are made on the side and
// take effect with a commit, and too much without one fails. NX2D_FAIL and NX2D_DIE: titles_host.c.
#ifndef __SWITCH__
#include "platform.h"
#include "platform_host.h"
#include "paths.h"
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define FAILED 0x2ee05
bool plat_host_hit(const char *env, const char *call);
#define CALL(name) do { if (plat_host_hit("NX2D_DIE", name)) _exit(9); if (plat_host_hit("NX2D_FAIL", name)) return FAILED; } while (0)
struct plat_save { char base[64], root[80]; bool write; uint64_t journal, pending; };
struct plat_save_dir { plat_dir *d; };
static uint32_t rc_(int e) { return e ? 0x10000u + (unsigned)e : 0; }

static int copy(const char *a, const char *b) { // a folder
    plat_dir *d; plat_dirent *e = malloc(sizeof *e); char x[PATH_CAP * 2], y[PATH_CAP * 2];
    int r = plat_mkdir(b);
    if (r || (r = plat_opendir(a, &d))) { free(e); return r; }
    while (!r && plat_readdir(d, e) == 1) {
        snprintf(x, sizeof x, "%s/%s", a, e->name); snprintf(y, sizeof y, "%s/%s", b, e->name);
        if (e->type == PLAT_DIR) { r = copy(x, y); continue; }
        plat_file *f, *g; uint64_t n;
        if ((r = plat_open_read(x, &f, &n))) break;
        void *m = malloc((size_t)n + 1);
        r = plat_read(f, 0, m, (size_t)n);
        plat_close(f, false);
        if (!r && !(r = plat_open_write(y, 0, &g))) { r = plat_write(g, 0, m, (size_t)n); plat_close(g, false); }
        free(m);
    }
    plat_closedir(d); free(e);
    return r;
}
static void wipe(const char *a, bool self) {
    plat_dir *d; plat_dirent *e = malloc(sizeof *e); char x[PATH_CAP * 2];
    if (!plat_opendir(a, &d)) {
        while (plat_readdir(d, e) == 1) { snprintf(x, sizeof x, "%s/%s", a, e->name); if (e->type == PLAT_DIR) wipe(x, true); else plat_unlink(x); }
        plat_closedir(d);
        if (self) plat_rmdir(a);
    }
    free(e);
}
static bool info(const char *id, plat_save_info *o, uint64_t *size, uint64_t *journal) {
    char p[128], t[256] = ""; plat_file *f; uint64_t n;
    snprintf(p, sizeof p, "/.saves/%s/info", id);
    if (plat_open_read(p, &f, &n)) return false;
    plat_read(f, 0, t, n < 255 ? (size_t)n : 255);
    plat_close(f, false);
    memset(o, 0, sizeof *o);
    unsigned long long app, s, j;
    if (sscanf(t, "%llx %d %llu %llu %32[^\n]", &app, &o->type, &s, &j, o->user) < 4) return false;
    o->id = strtoull(id, NULL, 16); o->app = app; o->bytes = *size = s; *journal = j;
    if (o->type == PLAT_SAVE_USER) memset(o->uid, 7, 16);
    return true;
}
uint32_t plat_saves(plat_save_info *out, int *n) {
    plat_dir *d; static plat_dirent e; uint64_t a, b;
    CALL("saves");
    *n = 0;
    if (plat_opendir("/.saves", &d)) return 0;
    while (plat_readdir(d, &e) == 1 && *n < PLAT_SAVES_MAX) if (info(e.name, &out[*n], &a, &b)) (*n)++;
    plat_closedir(d);
    return 0;
}
uint32_t plat_save_size(const plat_save_info *i, uint64_t *data, uint64_t *journal, int64_t *saved) { plat_save_info x; *saved = 1790000000; char id[17]; CALL("savesize"); snprintf(id, sizeof id, "%016llx", (unsigned long long)i->id); return info(id, &x, data, journal) ? 0 : FAILED; }
uint32_t plat_save_open(const plat_save_info *i, bool write, plat_save **out) {
    CALL(write ? "saveopenw" : "saveopen");
    uint64_t size;
    int64_t when;
    plat_save *s = calloc(1, sizeof *s);
    s->write = write;
    snprintf(s->base, sizeof s->base, "/.saves/%016llx/data", (unsigned long long)i->id);
    snprintf(s->root, sizeof s->root, write ? "/.saves/%016llx/work" : "/.saves/%016llx/data", (unsigned long long)i->id);
    if (write) { plat_save_size(i, &size, &s->journal, &when); wipe(s->root, true); copy(s->base, s->root); }
    *out = s;
    return 0;
}
void plat_save_close(plat_save *s) { if (s->write) wipe(s->root, true); free(s); }
#define AT(v, p) char v[PATH_CAP * 2]; snprintf(v, sizeof v, "%s%s", s->root, strcmp(p, "/") ? p : "")
static bool more(plat_save *s, uint64_t n) { s->pending += (n + 0x3fff) / 0x4000 * 0x4000; return s->pending <= s->journal; }
uint32_t plat_save_opendir(plat_save *s, const char *p, plat_save_dir **out) { AT(x, p); CALL("saveopendir"); plat_save_dir *d = malloc(sizeof *d); int e = plat_opendir(x, &d->d); if (e) free(d); else *out = d; return rc_(e); }
int plat_save_readdir(plat_save_dir *d, plat_dirent *e) { return plat_readdir(d->d, e); }
void plat_save_closedir(plat_save_dir *d) { plat_closedir(d->d); free(d); }
uint32_t plat_save_read(plat_save *s, const char *p, uint64_t off, void *b, size_t n) { AT(x, p); CALL("saveread"); plat_file *f; uint64_t z; int e = plat_open_read(x, &f, &z); if (e) return rc_(e); e = plat_read(f, off, b, n); plat_close(f, false); return rc_(e); }
uint32_t plat_save_clear(plat_save *s) { CALL("saveclear"); wipe(s->root, false); return 0; }
uint32_t plat_save_mkdir(plat_save *s, const char *p) { AT(x, p); CALL("savemkdir"); return more(s, 1) ? rc_(plat_mkdir(x)) : FAILED; }
uint32_t plat_save_create(plat_save *s, const char *p, uint64_t size) { AT(x, p); CALL("savecreate"); plat_file *f; if (!more(s, 1)) return FAILED; int e = plat_open_write(x, size, &f); return rc_(e ? e : plat_close(f, false)); }
uint32_t plat_save_write(plat_save *s, const char *p, uint64_t off, const void *b, size_t n) { AT(x, p); CALL("savewrite"); plat_file *f; uint64_t z; if (!more(s, n)) return FAILED; int e = plat_open_read(x, &f, &z); if (e) return rc_(e); plat_close(f, false); if (off + n > z) return FAILED; if ((e = plat_open_write(x, z, &f))) return rc_(e); e = plat_write(f, off, b, n); plat_close(f, false); return rc_(e); }
uint32_t plat_save_commit(plat_save *s) { CALL("savecommit"); s->pending = 0; wipe(s->base, true); return rc_(copy(s->root, s->base)); }
uint32_t plat_app_info(uint64_t app, void **out, size_t *n) {
    CALL("appinfo");
    if (app == 0x0100f28011892000ull) return 0x5010; // as firmware 23 answers for a game whose files are gone
    plat_file *f;
    uint64_t size = 0;
    size_t got = 0;
    uint8_t *b = NULL;
    if (!plat_open_read("/.icon.jpg", &f, &size)) { // a test's own picture
        b = calloc(1, 0x4000 + (size_t)size);
        if (b && !plat_read(f, 0, b + 0x4000, (size_t)size)) got = (size_t)size;
        plat_close(f, false);
    }
    if (!b) b = calloc(1, 0x4010);
    snprintf((char *)b, 0x200, "Test Game"); snprintf((char *)b + 0x200, 0x100, "Test Publisher"); snprintf((char *)b + 0x3060, 16, "1.2.3"); if (!got) { b[0x4000] = 0xff; b[0x4001] = 0xd8; got = 0x10; }
    *out = b; *n = 0x4000 + got;
    return 0;
}
#endif
