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
#include <strings.h>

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

typedef struct { plat_save *s; arc *a; uint8_t *buf; uint32_t rc; const char *what; int files; } job;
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
static bool pack_card(job *j, const char *root, const char *dir, int depth) { // the same from a folder on the SD card
    plat_dir *d;
    plat_dirent *e = malloc(sizeof *e);
    char *p = malloc(PATH_CAP * 2);
    bool ok = false;
    int r = 0;
    if (!e || !p || depth > DEPTH) { j->what = "the save has too many folders inside each other"; goto end; }
    snprintf(p, PATH_CAP * 2, "%s%s", root, strcmp(dir, "/") ? dir : "");
    if ((r = plat_opendir(p, &d))) { j->a->err = r; j->what = "a folder of the save could not be read"; goto end; }
    ok = true;
    while (ok && (r = plat_readdir(d, e)) == 1) {
        size_t at = strlen(root);
        int n = snprintf(p, PATH_CAP * 2, "%s%s/%s", root, strcmp(dir, "/") ? dir : "", e->name);
        if (n >= PATH_CAP) { j->what = "a name in the save is too long"; ok = false; break; }
        head(j->a, e->type == PLAT_DIR ? 1 : 2, p + at, e->type == PLAT_DIR ? 0 : e->size);
        if (e->type == PLAT_DIR) { ok = pack_card(j, root, p + at, depth + 1); continue; }
        plat_file *f;
        uint64_t size;
        int x = plat_open_read(p, &f, &size);
        if (!x && size != e->size) { plat_close(f, false); x = EIO; }
        if (x) { j->a->err = x; j->what = "a file of the save could not be read"; ok = false; break; }
        for (uint64_t k = 0; !j->a->err && k < size;) {
            size_t m = size - k < BUF ? (size_t)(size - k) : BUF;
            if ((x = plat_read(f, k, j->buf, m))) { j->a->err = x; j->what = "a file of the save could not be read"; break; }
            put(j->a, j->buf, m);
            k += m;
            j->files++;
        }
        plat_close(f, false);
        if (j->a->err) { if (!j->what) j->what = "the SD card did not take the copy"; ok = false; }
    }
    if (ok && r < 0) { j->what = "a folder of the save could not be read"; ok = false; }
    plat_closedir(d);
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
    int64_t when;
    uint32_t rc = plat_save_size(&i, &size, &journal, &when);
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

// An archive of a folder on the card, or of nothing (NULL).
static title_error archive_of(const char *folder, const char *archive) {
    arc a = {0};
    job j = {.a = &a, .buf = malloc(BUF)};
    int e = make_dirs(SAVES_DIR, false);
    if (!j.buf || e || (e = plat_open_write(archive, 0, &a.f))) { free(j.buf); return bad(e ? e : ENOMEM, 0, "the copy could not be started on the SD card"); }
    sha256_init(&a.sha);
    put(&a, MAGIC, 8);
    bool ok = !folder || pack_card(&j, folder, "/", 0);
    if (ok && folder && !j.files) { ok = false; j.what = "that save is empty"; }
    if (ok) {
        uint8_t h[32];
        head(&a, 0, "", 0);
        sha256_final(&a.sha, h);
        if (!a.err) a.err = plat_write(a.f, a.at, h, 32);
    }
    free(j.buf);
    e = plat_close(a.f, true);
    if (!e) e = a.err;
    if (ok && !e) return done();
    plat_unlink(archive);
    return bad(e ? e : EINVAL, 0, j.what ? j.what : "the SD card did not take the copy");
}
static title_error replace(uint64_t id, const char *folder) {
    char p[PATH_CAP];
    snprintf(p, sizeof p, SAVES_DIR "/new-%016llx.nxs", (unsigned long long)id);
    title_error e = archive_of(folder, p);
    if (e.err) return e;
    e = saves_restore(id, p);
    plat_unlink(p);
    return e;
}
title_error saves_clear(uint64_t id) {
    plat_save_info i;
    plat_save *v;
    plat_save_dir *d;
    plat_dirent *x = malloc(sizeof *x);
    title_error e = find(id, &i);
    if (e.err || !x) { free(x); return e.err ? e : bad(ENOMEM, 0, "out of memory"); }
    int got = 1; // an empty save stays as it is: another copy would replace the one that can be brought back
    if (!plat_save_open(&i, false, &v)) {
        if (!plat_save_opendir(v, "/", &d)) { got = plat_save_readdir(d, x); plat_save_closedir(d); }
        plat_save_close(v);
    }
    free(x);
    if (!got) return bad(ENOENT, 0, "this save is already deleted");
    e = replace(id, NULL);
    if (!e.err) nx2d_log("save: %016llx was emptied", (unsigned long long)id);
    return e;
}
// BreRun keeps its saves beside itself, or in an older place. Its slots are plain folders too (its README).
static const char *const BRERUN[] = {"/switch/nx2-brerun/contents", "/iz2s/modules/nx2-brerun/contents"};
static bool slot(const char *w, const char *in, size_t digits) { size_t n = strlen(in); return !strncasecmp(w, in, n) && strlen(w) == n + digits && strspn(w + n, "0123456789") == digits; }
static bool card_save(const char *p, uint64_t app) { // is this the folder of a save of this game?
    char want[80];
    int n = snprintf(want, sizeof want, "/nx2-flow/%016llx/", (unsigned long long)app);
    if (!strncasecmp(p, want, (size_t)n)) return !strcasecmp(p + n, "save") || slot(p + n, "save-slots/", 4);
    for (size_t i = 0; i < sizeof BRERUN / sizeof *BRERUN; i++) {
        n = snprintf(want, sizeof want, "%s/%016llx/", BRERUN[i], (unsigned long long)app);
        if (!strncasecmp(p, want, (size_t)n)) return slot(p + n, "saves/direct/slot-", 1);
    }
    return false;
}
title_error saves_from(uint64_t id, const char *folder) {
    plat_save_info i;
    title_error e = find(id, &i);
    if (e.err) return e;
    return card_save(folder, i.app) ? replace(id, folder) : bad(EINVAL, 0, "that is not a save of this game");
}

typedef struct { uint64_t bytes; int64_t made, saved; int files; } sum;
static void add_up(const char *dir, int depth, sum *t) {
    plat_dir *d;
    plat_dirent *e = malloc(sizeof *e);
    char *p = malloc(PATH_CAP);
    if (e && p && !plat_opendir(dir, &d)) {
        while (plat_readdir(d, e) == 1) {
            if (snprintf(p, PATH_CAP, "%s/%s", dir, e->name) >= PATH_CAP) continue;
            if (e->type == PLAT_DIR) { if (depth < DEPTH) add_up(p, depth + 1, t); continue; }
            int64_t made, saved;
            plat_times(p, &made, &saved);
            if (made && (!t->made || made < t->made)) t->made = made;
            if (saved > t->saved) t->saved = saved;
            t->bytes += e->size;
            t->files++;
        }
        plat_closedir(d);
    }
    free(e);
    free(p);
}
typedef struct { char *s; size_t len, cap; } text;
static void card_row(text *o, const char *app, const char *path, const char *origin) {
    sum t = {0};
    char p[PATH_CAP], who[33] = "", user[3 * 33], *w = user, id[17];
    plat_file *f;
    uint64_t n;
    add_up(path, 0, &t);
    if (!t.files) return;
    snprintf(p, sizeof p, "%s.who", path); // the user whose save it was: Companion notes it
    if (!plat_open_read(p, &f, &n)) { if (plat_read(f, 0, who, n < 32 ? (size_t)n : 32)) who[0] = '\0'; plat_close(f, false); }
    who[strcspn(who, "\r\n")] = '\0';
    for (const char *c = who; *c; c++) { if ((unsigned char)*c < 0x20) continue; if (*c == '"' || *c == '\\') *w++ = '\\'; *w++ = *c; }
    *w = '\0';
    for (int i = 0; i < 17; i++) id[i] = app[i] >= 'A' && app[i] <= 'F' ? (char)(app[i] + 32) : app[i];
    if (o->cap - o->len < 700) { char *m = realloc(o->s, o->cap * 2); if (!m) return; o->s = m; o->cap *= 2; }
    o->len += (size_t)snprintf(o->s + o->len, o->cap - o->len, "%s{\"app\":\"%s\",\"path\":\"%s\",\"origin\":\"%s\",\"user\":\"%s\",\"bytes\":%llu,\"made\":%lld,\"saved\":%lld}", o->len > 1 ? "," : "",
        id, path, origin, user, (unsigned long long)t.bytes, (long long)t.made, (long long)t.saved);
}
char *saves_card(void) {
    text o = {malloc(16384), 1, 16384};
    plat_dirent *e = malloc(sizeof *e), *x = malloc(sizeof *x);
    plat_dir *d, *in;
    char p[200];
    if (!o.s || !e || !x) { free(o.s); free(e); free(x); return NULL; }
    o.s[0] = '[';
    for (int k = -1; k < (int)(sizeof BRERUN / sizeof *BRERUN); k++) {
        const char *root = k < 0 ? "/nx2-flow" : BRERUN[k];
        if (plat_opendir(root, &d)) continue;
        while (plat_readdir(d, e) == 1) {
            if (e->type != PLAT_DIR || strlen(e->name) != 16 || strspn(e->name, "0123456789abcdefABCDEF") != 16) continue;
            if (k < 0) { snprintf(p, sizeof p, "%s/%.16s/save", root, e->name); card_row(&o, e->name, p, "nx2-flow"); }
            snprintf(p, sizeof p, k < 0 ? "%s/%.16s/save-slots" : "%s/%.16s/saves/direct", root, e->name);
            if (plat_opendir(p, &in)) continue;
            size_t at = strlen(p);
            while (plat_readdir(in, x) == 1) {
                if (x->type != PLAT_DIR || strlen(x->name) > 6) continue;
                snprintf(p + at, sizeof p - at, "/%.6s", x->name);
                if (card_save(p, strtoull(e->name, NULL, 16))) card_row(&o, e->name, p, k < 0 ? "nx2-flow" : "BreRun");
            }
            plat_closedir(in);
        }
        plat_closedir(d);
    }
    free(e);
    free(x);
    o.s[o.len++] = ']';
    o.s[o.len] = '\0';
    return o.s;
}

char *saves_list(void) {
    plat_save_info *l = calloc(PLAT_SAVES_MAX, sizeof *l);
    size_t cap = PLAT_SAVES_MAX * 450 + 16, len = 1;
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
        uint64_t x, y;
        int64_t saved = 0;
        snprintf(id, sizeof id, "%016llx", (unsigned long long)l[i].id);
        plat_save_size(&l[i], &x, &y, &saved);
        len += (size_t)snprintf(s + len, cap - len, "%s{\"id\":\"%s\",\"app\":\"%016llx\",\"type\":%d,\"uid\":\"%s\",\"user\":\"%s\",\"bytes\":%llu,\"saved\":%lld,\"undo\":%s,\"broken\":%s,\"fixed\":%s}", i ? "," : "",
            id, (unsigned long long)l[i].app, l[i].type, uid, user, (unsigned long long)l[i].bytes, (long long)saved, undo ? "true" : "false", !strcmp(broken, id) ? "true" : "false", l[i].app == CIV7 ? "true" : "false");
    }
    s[len++] = ']';
    s[len] = '\0';
    free(l);
    return s;
}
