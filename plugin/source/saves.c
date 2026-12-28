// SPDX-License-Identifier: GPL-3.0-or-later
#include "saves.h"
#include "crypto.h"
#include "paths.h"
#include "server.h"
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAGIC "NX2SAVE1"
#define BLOCK 0x4000ull
#define BUF 0x20000
#define DEPTH 16
#define MARK SAVES_DIR "/restoring"
#define CIV7 0x0100C3601518C000ull // its save starts kaiHEN

static title_error done(void) { return (title_error){0, 0, NULL}; }
static title_error bad(int err, uint32_t rc, const char *what) { nx2d_log("save: %s (0x%x)", what, (unsigned)rc); return (title_error){err, rc, what}; }
static uint64_t up(uint64_t n) { return (n + BLOCK - 1) / BLOCK * BLOCK; }

// ---------------------------------------------------------------- the archive, on the SD card

typedef struct { plat_file *f; uint64_t at, end; sha256_ctx sha; int err; } arc;
static void put(arc *a, const void *p, size_t n) {
    if (a->err || !n) return;
    a->err = plat_write(a->f, a->at, p, n);
    sha256_update(&a->sha, p, n);
    a->at += n;
}
static bool get(arc *a, void *p, size_t n) {
    if (a->err || n > a->end - a->at) { a->err = a->err ? a->err : EINVAL; return false; }
    if (n && (a->err = plat_read(a->f, a->at, p, n))) return false;
    sha256_update(&a->sha, p, n);
    a->at += n;
    return true;
}
static void head(arc *a, int type, const char *path, uint64_t size) {
    uint8_t h[11] = {(uint8_t)type};
    size_t n = strlen(path);
    h[1] = (uint8_t)n; h[2] = (uint8_t)(n >> 8);
    for (int i = 0; i < 8; i++) h[3 + i] = (uint8_t)(size >> 8 * i);
    put(a, h, type ? sizeof h : 1);
    if (type) put(a, path, n);
}
// Reads the next entry's head. The path is safe when this returns 1. 0 = the end, -1 = damaged.
static int next(arc *a, char path[PATH_CAP], uint64_t *size) {
    uint8_t h[10];
    uint8_t type;
    if (!get(a, &type, 1)) return -1;
    if (!type) return 0;
    if (type > 2 || !get(a, h, sizeof h)) return -1;
    size_t n = (size_t)(h[0] | h[1] << 8);
    *size = 0;
    for (int i = 0; i < 8; i++) *size |= (uint64_t)h[2 + i] << 8 * i;
    if (n < 2 || n >= PATH_CAP || !get(a, path, n) || (type == 1 && *size) || *size > a->end - a->at) return -1;
    path[n] = '\0';
    if (strlen(path) != n || path[0] != '/' || path[n - 1] == '/' || strstr(path, "//") || strstr(path, "/../") || strstr(path, "/./") || strchr(path, ':') || strchr(path, '\\')) return -1;
    const char *last = strrchr(path, '/');
    return !strcmp(last, "/..") || !strcmp(last, "/.") ? -1 : type;
}

// ---------------------------------------------------------------- backup

typedef struct { plat_save *s; arc *a; uint8_t *buf; uint32_t rc; const char *what; } job;
static bool pack(job *j, const char *dir, int depth) {
    plat_save_dir *d;
    plat_dirent *e = malloc(sizeof *e);
    char *p = malloc(PATH_CAP);
    bool ok = false;
    int r = 0;
    if (!e || !p || depth > DEPTH) { j->what = "the save has too many folders inside each other"; goto end; }
    if ((j->rc = plat_save_opendir(j->s, dir, &d))) { j->what = "a folder in the save could not be read"; goto end; }
    ok = true;
    while (ok && (r = plat_save_readdir(d, e)) == 1) {
        int n = snprintf(p, PATH_CAP, "%s/%s", strcmp(dir, "/") ? dir : "", e->name);
        if (n >= PATH_CAP) { j->what = "a name in the save is too long"; ok = false; break; }
        head(j->a, e->type == PLAT_DIR ? 1 : 2, p, e->type == PLAT_DIR ? 0 : e->size);
        if (e->type == PLAT_DIR) { ok = pack(j, p, depth + 1); continue; }
        for (uint64_t at = 0; ok && !j->a->err && at < e->size;) {
            size_t k = e->size - at < BUF ? (size_t)(e->size - at) : BUF;
            if ((j->rc = plat_save_read(j->s, p, at, j->buf, k))) { j->what = "a file in the save could not be read"; ok = false; }
            else { put(j->a, j->buf, k); at += k; }
        }
        if (j->a->err) { j->what = "the SD card did not take the copy"; ok = false; }
    }
    if (ok && r < 0) { j->what = "a folder in the save could not be read"; ok = false; }
    plat_save_closedir(d);
end:
    free(e);
    free(p);
    return ok;
}
static title_error backup(const plat_save_info *i, const char *archive) {
    arc a = {0};
    job j = {0};
    char tmp[PATH_CAP + 8];
    int e = make_dirs(SAVES_DIR, false), type;
    snprintf(tmp, sizeof tmp, "%s.new", archive);
    if (e || (e = plat_open_write(tmp, 0, &a.f))) return bad(e, 0, "the copy could not be started on the SD card");
    uint32_t rc = plat_save_open(i, false, &j.s);
    if (rc) { plat_close(a.f, false); plat_unlink(tmp); return bad(EIO, rc, "the save did not open. Close the game and try again"); }
    j.a = &a;
    j.buf = malloc(BUF);
    sha256_init(&a.sha);
    put(&a, MAGIC, 8);
    bool ok = j.buf && pack(&j, "/", 0);
    plat_save_close(j.s);
    free(j.buf);
    if (ok) {
        uint8_t h[32];
        head(&a, 0, "", 0);
        sha256_final(&a.sha, h);
        if (!a.err) a.err = plat_write(a.f, a.at, h, 32);
    }
    e = plat_close(a.f, true);
    if (!e) e = a.err;
    if (ok && !e && !(e = plat_stat(archive, &type, NULL)) && type == PLAT_FILE) e = plat_unlink(archive);
    if (ok && !e) e = plat_rename(tmp, archive);
    if (ok && !e) return done();
    plat_unlink(tmp);
    return bad(e ? e : EIO, j.rc, j.what ? j.what : "the SD card did not take the copy");
}

// ---------------------------------------------------------------- restore

// Reads all of an archive. Nothing is changed before this has passed.
static title_error check(const char *archive, uint8_t *buf, uint64_t *need) {
    arc a = {0};
    char *p = malloc(PATH_CAP);
    uint8_t want[32], is[32];
    uint64_t size;
    int t = -1, e = p ? plat_open_read(archive, &a.f, &a.end) : ENOMEM;
    if (e) { free(p); return bad(e, 0, "the backup could not be read"); }
    sha256_init(&a.sha);
    *need = 0;
    if (get(&a, buf, 8) && !memcmp(buf, MAGIC, 8)) while ((t = next(&a, p, &size)) > 0) {
        *need += up(size) + BLOCK; // and room for its entry
        while (size && !a.err) { size_t k = size < BUF ? (size_t)size : BUF; get(&a, buf, k); size -= k; }
        if (a.err) { t = -1; break; }
    }
    sha256_final(&a.sha, is);
    bool good = t == 0 && a.end - a.at == 32 && !plat_read(a.f, a.at, want, 32) && !memcmp(want, is, 32);
    plat_close(a.f, false);
    free(p);
    return good ? done() : bad(EBADMSG, 0, "the backup is damaged. Nothing was changed");
}
static title_error unpack(const plat_save_info *i, const char *archive, uint8_t *buf, uint64_t journal) {
    static const char *const no = "the console refused a part of the save";
    arc a = {0};
    plat_save *s;
    char *p = malloc(PATH_CAP);
    uint64_t size, pending = 0;
    // Changes count only after a commit, and wait in the journal until then. A save that fits is
    // replaced in one step; a larger one needs several.
    uint64_t room = journal / 4 * 3, part = journal / 8 / BLOCK * BLOCK;
    part = part < BLOCK ? BLOCK : part > BUF ? BUF : part;
    int t, e = p ? plat_open_read(archive, &a.f, &a.end) : ENOMEM;
    if (e) { free(p); return bad(e, 0, "the backup could not be read"); }
    uint32_t rc = plat_save_open(i, true, &s);
    if (rc) { plat_close(a.f, false); free(p); return bad(EIO, rc, "the save did not open. Close the game and try again"); }
    sha256_init(&a.sha);
    get(&a, buf, 8);
    rc = plat_save_clear(s);
    while (!rc && (t = next(&a, p, &size)) > 0) {
        if (pending + BLOCK > room) { rc = plat_save_commit(s); pending = 0; }
        if (!rc) rc = t == 1 ? plat_save_mkdir(s, p) : plat_save_create(s, p, size);
        pending += BLOCK;
        for (uint64_t at = 0; !rc && at < size;) {
            size_t k = size - at < part ? (size_t)(size - at) : (size_t)part;
            if (pending + k > room) { if ((rc = plat_save_commit(s))) break; pending = 0; }
            if (!get(&a, buf, k)) break;
            rc = plat_save_write(s, p, at, buf, k);
            at += k;
            pending += up(k);
        }
        if (a.err) break;
    }
    if (!rc && !a.err) rc = plat_save_commit(s);
    plat_save_close(s); // without a commit, this drops what was not committed
    plat_close(a.f, false);
    free(p);
    return rc ? bad(EIO, rc, no) : a.err ? bad(a.err, 0, "the backup could not be read") : done();
}

static title_error find(uint64_t id, plat_save_info *out) {
    plat_save_info *l = calloc(PLAT_SAVES_MAX, sizeof *l);
    int n = 0;
    if (!l) return bad(ENOMEM, 0, "out of memory");
    uint32_t rc = plat_saves(l, &n);
    int k = 0;
    while (k < n && l[k].id != id) k++;
    if (!rc && k < n) *out = l[k];
    free(l);
    if (rc) return bad(EIO, rc, "the console did not list its saves");
    if (k == n) return bad(ENOENT, 0, "this save is not on the console. Start the game once, so that it makes one");
    return plat_running_app() == out->app ? bad(EBUSY, 0, "close the game first") : done();
}
static bool inside(const char *p) { return !strncmp(p, SAVES_DIR "/", sizeof SAVES_DIR) && !strchr(p + sizeof SAVES_DIR, '/'); }

title_error saves_backup(uint64_t id, const char *archive) {
    plat_save_info i;
    if (!inside(archive)) return bad(EINVAL, 0, "bad place for a backup");
    title_error e = find(id, &i);
    if (!e.err) e = backup(&i, archive);
    if (!e.err) nx2d_log("save: %016llx of %016llx copied", (unsigned long long)id, (unsigned long long)i.app);
    return e;
}
title_error saves_restore(uint64_t id, const char *archive) {
    plat_save_info i;
    char before[PATH_CAP];
    uint64_t need, size = 0, journal = 0;
    if (!inside(archive)) return bad(EINVAL, 0, "bad place for a backup");
    title_error e = find(id, &i);
    if (e.err) return e;
    if (i.app == CIV7) return bad(EPERM, 0, "the save of Civilization VII starts kaiHEN and is never replaced");
    snprintf(before, sizeof before, SAVES_DIR "/before-%016llx.nxs", (unsigned long long)id);
    bool undo = !strcmp(archive, before);
    uint8_t *buf = malloc(BUF);
    if (!buf) return bad(ENOMEM, 0, "out of memory");
    uint32_t rc = plat_save_size(&i, &size, &journal);
    if (rc) e = bad(EIO, rc, "the size of the save could not be read");
    if (!e.err) e = check(archive, buf, &need);
    if (!e.err && need > size) e = bad(EFBIG, 0, "the backup is larger than the save on the console. Play the game a little further, then try again");
    // The copy from before an unfinished restore is the good one: it is never replaced.
    int type = PLAT_MISSING;
    if (!e.err && !undo) {
        if (plat_stat(MARK, &type, NULL) || type != PLAT_MISSING) e = bad(EBUSY, 0, "a restore was cut off. Put that save back first");
        else e = backup(&i, before);
    }
    if (!e.err) {
        char m[17];
        plat_file *f;
        snprintf(m, sizeof m, "%016llx", (unsigned long long)id);
        int x = plat_open_write(MARK, 0, &f);
        if (!x) { x = plat_write(f, 0, m, 16); int y = plat_close(f, true); if (!x) x = y; }
        if (x) { plat_unlink(MARK); e = bad(x, 0, "the SD card could not be written, so nothing was changed"); }
        else {
            nx2d_log("save: %016llx of %016llx is replaced, %llu bytes, journal %llu", (unsigned long long)id, (unsigned long long)i.app, (unsigned long long)need, (unsigned long long)journal);
            e = unpack(&i, archive, buf, journal);
            bool whole = !e.err;
            if (e.err && !undo) {
                title_error b = unpack(&i, before, buf, journal);
                whole = !b.err;
                e.what = whole ? "the restore failed. The save is as it was before" : "the restore failed, and the save is not whole. Use Undo restore in nx2upload";
            }
            if (whole) plat_unlink(MARK);
            nx2d_log("save: %s", e.err ? "restore failed" : "restored");
        }
    }
    free(buf);
    return e;
}

char *saves_list(void) {
    plat_save_info *l = calloc(PLAT_SAVES_MAX, sizeof *l);
    size_t cap = PLAT_SAVES_MAX * 420 + 16, len = 1;
    char *s = malloc(cap), broken[17] = "", p[PATH_CAP];
    int n = 0, type;
    uint32_t rc = l && s ? plat_saves(l, &n) : 1;
    if (rc) { bad(EIO, rc, "the console did not list its saves"); free(l); free(s); return NULL; }
    plat_file *f;
    uint64_t z;
    if (!plat_open_read(MARK, &f, &z)) { if (z == 16) plat_read(f, 0, broken, 16); plat_close(f, false); }
    s[0] = '[';
    for (int i = 0; i < n; i++) {
        char uid[33], user[3 * 33], *w = user;
        hex_encode(l[i].uid, 16, uid);
        for (const char *c = l[i].user; *c; c++) { if ((unsigned char)*c < 0x20) continue; if (*c == '"' || *c == '\\') *w++ = '\\'; *w++ = *c; }
        *w = '\0';
        snprintf(p, sizeof p, SAVES_DIR "/before-%016llx.nxs", (unsigned long long)l[i].id);
        bool undo = !plat_stat(p, &type, NULL) && type == PLAT_FILE;
        char id[17];
        snprintf(id, sizeof id, "%016llx", (unsigned long long)l[i].id);
        len += (size_t)snprintf(s + len, cap - len, "%s{\"id\":\"%s\",\"app\":\"%016llx\",\"type\":%d,\"uid\":\"%s\",\"user\":\"%s\",\"bytes\":%llu,\"undo\":%s,\"broken\":%s,\"fixed\":%s}", i ? "," : "",
            id, (unsigned long long)l[i].app, l[i].type, uid, user, (unsigned long long)l[i].bytes, undo ? "true" : "false", !strcmp(broken, id) ? "true" : "false", l[i].app == CIV7 ? "true" : "false");
    }
    s[len++] = ']';
    s[len] = '\0';
    free(l);
    return s;
}
