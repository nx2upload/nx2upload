// SPDX-License-Identifier: GPL-3.0-or-later
#include "titles.h"
#include "crypto.h"
#include "paths.h"
#include "server.h"
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// The order of the system's calls follows Sphaira's installer (yati, GPL-3.0).

#define MAX_CONTENTS 512
#define META_CAP 0x20000
#define REC_CAP 0x20000
#define PENDING TITLES_DIR "/pending"
#define CIV7 0x0100C3601518C000ull // starts kaiHEN on this console: never touched

enum { TYPE_META = 0, TYPE_DELTA = 6 };
typedef struct { uint8_t id[16], ph[16]; uint64_t size; bool placed, done; } content;

static struct {
    const void *owner;
    int storage;
    char label[128];
    content *c;
    int n;
    uint8_t *tik, *cert;
    size_t tik_len, cert_len;
    // the content that is arriving
    int cur;
    uint64_t at;
    sha256_ctx sha;
} S;

static title_error ok_(void) { return (title_error){0, 0, NULL}; }
static title_error bad(int err, uint32_t rc, const char *what) { nx2d_log("title: %s (0x%x)", what, (unsigned)rc); return (title_error){err, rc, what}; }
static uint16_t le16(const uint8_t *p) { return (uint16_t)(p[0] | p[1] << 8); }
static uint32_t le32(const uint8_t *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
static uint64_t le64(const uint8_t *p) { return le32(p) | (uint64_t)le32(p + 4) << 32; }

// ---------------------------------------------------------------- the record on the SD card

typedef struct { char *s; size_t len, cap; bool full; } text;
static void add(text *t, const char *fmt, ...) __attribute__((format(printf, 2, 3)));
static void add(text *t, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(t->s + t->len, t->cap - t->len, fmt, ap);
    va_end(ap);
    if (n < 0 || (size_t)n >= t->cap - t->len) t->full = true; else t->len += (size_t)n;
}
// Written beside the old one and renamed, so that a cut leaves one of the two.
static plat_mutex *g_files; // titles_list() runs beside an install
void titles_init(void) { if (!g_files) g_files = plat_mutex_new(); }
static int save_file_(const char *path, const char *s, size_t n) {
    char tmp[PATH_CAP];
    plat_file *f;
    int type, e = make_dirs(TITLES_DIR, false);
    snprintf(tmp, sizeof tmp, "%s.new", path);
    if (e || (e = plat_open_write(tmp, 0, &f))) return e;
    e = n ? plat_write(f, 0, s, n) : 0;
    int e2 = plat_close(f, true);
    if (e || e2) return e ? e : e2;
    if ((e = plat_stat(path, &type, NULL))) return e;
    if (type == PLAT_FILE && (e = plat_unlink(path))) return e;
    return plat_rename(tmp, path);
}
static int save_file(const char *path, const char *s, size_t n) { plat_mutex_lock(g_files); int e = save_file_(path, s, n); plat_mutex_unlock(g_files); return e; }
static char *load_file_(const char *path) { // NULL = missing or unreadable
    plat_file *f;
    uint64_t n;
    char tmp[PATH_CAP];
    int type;
    if (!plat_stat(path, &type, NULL) && type == PLAT_MISSING) { // cut between delete and rename
        snprintf(tmp, sizeof tmp, "%s.new", path);
        if (!plat_stat(tmp, &type, NULL) && type == PLAT_FILE) plat_rename(tmp, path);
    }
    if (plat_open_read(path, &f, &n)) return NULL;
    char *s = n < REC_CAP ? malloc((size_t)n + 1) : NULL;
    if (s && plat_read(f, 0, s, (size_t)n)) { free(s); s = NULL; }
    plat_close(f, false);
    if (s) s[n] = '\0';
    return s;
}
static char *load_file(const char *path) { plat_mutex_lock(g_files); char *s = load_file_(path); plat_mutex_unlock(g_files); return s; }
static bool unhex(const char *s, uint8_t *out, size_t n) {
    for (size_t i = 0; i < 2 * n; i++) {
        char c = s[i];
        int v = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
        if (v < 0) return false;
        out[i / 2] = (uint8_t)(i % 2 ? out[i / 2] | v : v << 4);
    }
    return true;
}
static void rec_path(char *out, size_t cap, uint64_t id) { snprintf(out, cap, "%s/%016llx.txt", TITLES_DIR, (unsigned long long)id); }

typedef struct {
    bool installed;
    int storage, version, n, before;
    uint64_t id, app, bytes;
    uint8_t key[16];
    char label[128];
    uint8_t (*c)[16];         // contents that this install put there
    uint8_t (*prior)[24];     // the application's record entries before it
} record;
static void rec_free(record *r) { free(r->c); free(r->prior); memset(r, 0, sizeof *r); }

static int rec_save(const record *r) {
    text t = {malloc(REC_CAP), 0, REC_CAP, false};
    char hex[49], path[PATH_CAP];
    if (!t.s) return ENOMEM;
    hex_encode(r->key, 16, hex);
    add(&t, "nx2upload-title 1\nstate %s\nstorage %d\nkey %s\napp %016llx\nbytes %llu\nname %s\n", r->installed ? "installed" : "unfinished",
        r->storage, hex, (unsigned long long)r->app, (unsigned long long)r->bytes, r->label);
    for (int i = 0; i < r->n; i++) { hex_encode(r->c[i], 16, hex); add(&t, "content %s\n", hex); }
    for (int i = 0; i < r->before; i++) { hex_encode(r->prior[i], 24, hex); add(&t, "prior %s\n", hex); }
    add(&t, "end\n");
    rec_path(path, sizeof path, r->id);
    int e = t.full ? E2BIG : save_file(path, t.s, t.len);
    free(t.s);
    return e;
}
static bool rec_load(uint64_t id, record *r) {
    char path[PATH_CAP], *save = NULL;
    memset(r, 0, sizeof *r);
    rec_path(path, sizeof path, id);
    char *s = load_file(path);
    if (!s) return false;
    r->c = calloc(MAX_CONTENTS, 16);
    r->prior = calloc(PLAT_RECORDS_MAX, 24);
    bool good = r->c && r->prior && !strncmp(s, "nx2upload-title 1\n", 18), end = false;
    for (char *l = strtok_r(s, "\n", &save); good && l; l = strtok_r(NULL, "\n", &save)) {
        if (!strncmp(l, "state ", 6)) r->installed = !strcmp(l + 6, "installed");
        else if (!strncmp(l, "storage ", 8)) r->storage = atoi(l + 8);
        else if (!strncmp(l, "key ", 4)) good = unhex(l + 4, r->key, 16);
        else if (!strncmp(l, "app ", 4)) r->app = strtoull(l + 4, NULL, 16);
        else if (!strncmp(l, "bytes ", 6)) r->bytes = strtoull(l + 6, NULL, 10);
        else if (!strncmp(l, "name ", 5)) snprintf(r->label, sizeof r->label, "%s", l + 5);
        else if (!strncmp(l, "content ", 8)) good = r->n < MAX_CONTENTS && unhex(l + 8, r->c[r->n++], 16);
        else if (!strncmp(l, "prior ", 6)) good = r->before < PLAT_RECORDS_MAX && unhex(l + 6, r->prior[r->before++], 24);
        else if (!strcmp(l, "end")) end = true;
    }
    free(s);
    r->id = le64(r->key);
    r->version = (int)le32(r->key + 8);
    // A record that is damaged must not lead to a deletion.
    if (good && end && r->id == id && r->app && (r->storage == PLAT_STORE_SD || r->storage == PLAT_STORE_USER)) return true;
    rec_free(r);
    return false;
}
// Calls fn for each record until it returns false.
static void rec_each(bool (*fn)(void *, record *), void *ctx) {
    plat_dir *d;
    plat_dirent *e = malloc(sizeof *e);
    if (!e || plat_opendir(TITLES_DIR, &d)) { free(e); return; }
    uint64_t *ids = calloc(1024, sizeof *ids);
    int n = 0;
    while (ids && n < 1024 && plat_readdir(d, e) == 1) {
        uint8_t raw[8];
        if (e->type != PLAT_FILE || strlen(e->name) != 20 || strcmp(e->name + 16, ".txt") || !unhex(e->name, raw, 8)) continue;
        ids[n++] = strtoull(e->name, NULL, 16);
    }
    plat_closedir(d);
    free(e);
    for (int i = 0; i < n; i++) {
        record r;
        if (!rec_load(ids[i], &r)) continue;
        bool more = fn(ctx, &r);
        rec_free(&r);
        if (!more) break;
    }
    free(ids);
}

// ---------------------------------------------------------------- placeholders

// Lists what may be left over when the console stops: "<storage> <placeholder>" lines.
static int pending_save(void) {
    text t = {malloc(REC_CAP), 0, REC_CAP, false};
    char hex[33];
    if (!t.s) return ENOMEM;
    for (int i = 0; i < S.n; i++) if (S.c[i].placed) { hex_encode(S.c[i].ph, 16, hex); add(&t, "%d %s\n", S.storage, hex); }
    int e = t.full ? E2BIG : save_file(PENDING, t.s, t.len);
    free(t.s);
    return e;
}
// storage must be open. Leaves lines of another storage to the next install there.
static void pending_clean(int storage) {
    char *s = load_file(PENDING), *save = NULL;
    bool other = false;
    if (!s) return;
    for (char *l = strtok_r(s, "\n", &save); l; l = strtok_r(NULL, "\n", &save)) {
        uint8_t ph[16];
        if (atoi(l) != storage) { other = true; continue; }
        if (strlen(l) == 34 && unhex(l + 2, ph, 16)) nx2d_log("title: a leftover part is deleted (0x%x)", (unsigned)plat_placeholder_delete(ph));
    }
    free(s);
    if (!other) plat_unlink(PENDING);
}
static void session_end(void) {
    for (int i = 0; i < S.n; i++) if (S.c[i].placed) plat_placeholder_delete(S.c[i].ph);
    if (S.n) plat_unlink(PENDING);
    plat_title_close();
    free(S.c); free(S.tik); free(S.cert);
    memset(&S, 0, sizeof S);
}
static int find(const uint8_t id[16]) { for (int i = 0; i < S.n; i++) if (!memcmp(S.c[i].id, id, 16)) return i; return -1; }

title_error titles_begin(const void *owner, int storage, uint64_t bytes, const char *label) {
    uint64_t space = 0;
    if (S.owner) return bad(EBUSY, 0, "another install is running");
    if (storage != PLAT_STORE_SD && storage != PLAT_STORE_USER) return bad(EINVAL, 0, "games go to the SD card or the system memory only");
    uint32_t rc = plat_title_open(storage);
    if (rc) return bad(EIO, rc, "the console's game storage did not open");
    pending_clean(storage);
    if ((rc = plat_title_space(&space))) { plat_title_close(); return bad(EIO, rc, "the free space could not be read"); }
    // Room for the system: a full storage makes other games fail to save.
    if (bytes > space || space - bytes < 256ull << 20) { plat_title_close(); return bad(ENOSPC, 0, "not enough free space for this game"); }
    if (!(S.c = calloc(MAX_CONTENTS, sizeof *S.c))) { plat_title_close(); return bad(ENOMEM, 0, "out of memory"); }
    S.owner = owner;
    S.storage = storage;
    S.cur = -1;
    snprintf(S.label, sizeof S.label, "%s", label);
    for (char *p = S.label; *p; p++) if ((unsigned char)*p < 0x20) *p = ' ';
    nx2d_log("title: install starts: %s, %llu bytes, storage %d, %llu free", S.label, (unsigned long long)bytes, storage, (unsigned long long)space);
    return ok_();
}
bool titles_busy(void) { return S.owner != NULL; }
void titles_abort(const void *owner) {
    if (!S.owner || S.owner != owner) return;
    nx2d_log("title: install ends");
    session_end();
}

title_error titles_content_open(const void *owner, const uint8_t id[16], uint64_t size, bool *have) {
    *have = false;
    if (!S.owner || S.owner != owner) return bad(EINVAL, 0, "no install is running");
    if (!size || size > 1ull << 40) return bad(EINVAL, 0, "bad content size");
    if (find(id) >= 0) return bad(EEXIST, 0, "this content was sent already");
    if (S.n == MAX_CONTENTS) return bad(E2BIG, 0, "too many files in one install");
    uint32_t rc = plat_content_has(id, have);
    if (rc) return bad(EIO, rc, "the game storage could not be read");
    content *c = &S.c[S.n];
    memset(c, 0, sizeof *c);
    memcpy(c->id, id, 16);
    c->size = size;
    if (*have) { c->done = true; S.n++; return ok_(); } // belongs to a title that is there: used, never deleted
    if ((rc = plat_placeholder_id(c->ph))) return bad(EIO, rc, "no placeholder");
    c->placed = true;
    S.n++;
    int e = pending_save();
    if (e) { c->placed = false; S.n--; return bad(e, 0, "the record on the SD card could not be written"); }
    if ((rc = plat_placeholder_create(id, c->ph, size))) { c->placed = false; S.n--; return bad(ENOSPC, rc, "the console refused the space for this file"); }
    S.cur = S.n - 1;
    S.at = 0;
    sha256_init(&S.sha);
    return ok_();
}
title_error titles_content_write(const void *data, size_t n) {
    content *c = &S.c[S.cur];
    if (S.at + n > c->size) return bad(EINVAL, 0, "more data than announced");
    uint32_t rc = plat_placeholder_write(c->ph, S.at, data, n);
    if (rc) return bad(EIO, rc, "writing to the game storage failed");
    sha256_update(&S.sha, data, n);
    S.at += n;
    return ok_();
}
title_error titles_content_close(bool complete) {
    content *c = &S.c[S.cur];
    uint8_t h[32];
    S.cur = -1;
    if (!complete || S.at != c->size) return bad(ECONNRESET, 0, "the file did not arrive completely");
    sha256_final(&S.sha, h);
    if (memcmp(h, c->id, 16)) return bad(EBADMSG, 0, "a file is damaged: its checksum does not match its name");
    c->done = true;
    return ok_();
}
title_error titles_ticket(const void *owner, const uint8_t *tik, size_t tn, const uint8_t *cert, size_t cn) {
    if (!S.owner || S.owner != owner) return bad(EINVAL, 0, "no install is running");
    free(S.tik); free(S.cert);
    S.tik = malloc(tn); S.cert = malloc(cn);
    if (!S.tik || !S.cert) { free(S.tik); free(S.cert); S.tik = S.cert = NULL; return bad(ENOMEM, 0, "out of memory"); }
    memcpy(S.tik, tik, S.tik_len = tn);
    memcpy(S.cert, cert, S.cert_len = cn);
    return ok_();
}

// ---------------------------------------------------------------- making and removing a title

typedef struct { const uint8_t *entry; bool found; } own_t;
static bool own_one(void *ctx, record *r) { own_t *o = ctx; o->found = r->installed && r->storage == o->entry[16] && !memcmp(r->key, o->entry, 16); return !o->found; }
static bool is_ours(const uint8_t entry[24]) { own_t o = {entry, false}; rec_each(own_one, &o); return o.found; }

// Puts the application's record back to the entries in r->prior.
static uint32_t record_restore(const record *r) {
    uint8_t (*now)[24] = calloc(PLAT_RECORDS_MAX, 24);
    int n = 0;
    if (!now) return 1;
    uint32_t rc = plat_record_list(r->app, now, &n);
    bool there = false;
    for (int i = 0; !rc && i < n; i++) there = there || (!memcmp(now[i], r->key, 16) && now[i][16] == r->storage);
    free(now);
    if (rc || !there) return rc;
    if ((rc = plat_record_delete(r->app))) return rc;
    return r->before ? plat_record_push(r->app, r->prior, r->before) : 0;
}
// Takes everything of r back. HOME first, so that it never shows a title without its files.
// Storage r->storage must be open. The record file goes last and only when all of it worked.
static title_error undo(record *r) {
    char path[PATH_CAP];
    bool has;
    uint32_t rc = record_restore(r);
    if (rc) return bad(EIO, rc, "HOME did not give the title back");
    if ((rc = plat_meta_has(r->key, &has)) || (has && (rc = plat_meta_remove(r->key)))) return bad(EIO, rc, "the title's entry could not be removed");
    for (int i = 0; i < r->n; i++) {
        bool unused = true;
        uint32_t x = plat_content_has(r->c[i], &has);
        if (!x && has) x = plat_content_unused(r->c[i], &unused);
        if (!x && has && !unused) nx2d_log("title: a file stays, another title uses it");
        if (!x && has && unused) x = plat_content_delete(r->c[i]);
        if (x) rc = x;
    }
    if (rc) return bad(EIO, rc, "some files of the title could not be deleted");
    rec_path(path, sizeof path, r->id);
    int e = plat_unlink(path);
    return e && e != ENOENT ? bad(e, 0, "the record on the SD card could not be deleted") : ok_();
}

typedef struct { uint64_t app; int storage; const record *skip; bool found; } dep_t;
static bool dep_one(void *ctx, record *r) { dep_t *d = ctx; d->found = r->app == d->app && r->id != d->skip->id; return !d->found; }

title_error titles_commit(const void *owner, const uint8_t meta[16], char *out, size_t cap) {
    static const char *const missing = "a file that the content list names is missing";
    title_error e = ok_();
    uint8_t *m = NULL, *v = NULL;
    record r = {0};
    uint32_t rc;
    size_t len = 0;
    if (!S.owner || S.owner != owner) return bad(EINVAL, 0, "no install is running");
    int mi = find(meta), entries = 0;
    if (mi < 0 || !S.c[mi].done) return bad(ENOENT, 0, "the content list was not sent");
    if (!S.c[mi].placed) return bad(EEXIST, 0, "this title is on the console already");
    if (!(m = malloc(META_CAP)) || !(v = malloc(META_CAP)) || !(r.c = calloc(MAX_CONTENTS, 16)) || !(r.prior = calloc(PLAT_RECORDS_MAX, 24))) { e = bad(ENOMEM, 0, "out of memory"); goto end; }
    if ((rc = plat_content_meta(S.c[mi].ph, m, META_CAP, &len))) { e = bad(EIO, rc, "the console cannot open the content list, so nothing was changed. The dump may be altered, or need newer keys"); goto end; }

    // ---- the content list: 0x20 bytes, an extended header, 0x38 bytes per content, 0x10 per meta
    if (len < 0x20) { e = bad(EINVAL, 0, "the content list is damaged"); goto end; }
    uint8_t type = m[12];
    size_t ext = le16(m + 14), count = le16(m + 16), metas = le16(m + 18);
    if (count > MAX_CONTENTS || 0x20 + ext + count * 0x38 + metas * 0x10 > len || ext < 8 || (type != 0x80 && ext < 16)) { e = bad(EINVAL, 0, "the content list is damaged"); goto end; }
    const uint8_t *x = m + 0x20, *infos = x + ext;
    r.id = le64(m);
    r.app = type == 0x80 ? r.id : type == 0x84 ? le64(x + 8) : le64(x);
    // System titles have other types and lower numbers. Both must say "a game".
    if (type != 0x80 && type != 0x81 && type != 0x82 && type != 0x84) { e = bad(EPERM, 0, "only games, updates and DLC can be installed"); goto end; }
    if (r.app < 0x0100000000010000ull || r.id < 0x0100000000010000ull || (r.app & 0xfff) || (type == 0x81 && r.id != r.app + 0x800)) { e = bad(EPERM, 0, "this title number is not one of a game"); goto end; }
    if (r.app == CIV7) { e = bad(EPERM, 0, "Civilization VII starts kaiHEN and is never changed"); goto end; }
    uint32_t need = type == 0x80 || type == 0x81 ? le32(x + 8) : 0, have = plat_system_version();
    if (!have || need > have) { e = bad(EPERM, need, "this title needs a newer system version. Do not update the console: find a dump that fits"); goto end; }

    // ---- what is there now
    memcpy(r.key, m, 13); // id, version, type; a full install
    bool has;
    record old;
    if (rec_load(r.id, &old)) { bool done = old.installed; rec_free(&old); e = bad(EEXIST, 0, done ? "nx2upload installed this title already. Remove it first" : "an earlier install of this title was cut off. Remove what is left first"); goto end; }
    if ((rc = plat_meta_any(r.id, &has))) { e = bad(EIO, rc, "the title list could not be read"); goto end; }
    if (has) { e = bad(EEXIST, 0, "the console has this title already, and nx2upload did not install it"); goto end; }
    if ((rc = plat_record_list(r.app, r.prior, &r.before))) { e = bad(EIO, rc, "HOME's list could not be read"); goto end; }
    // A game card that was played has a record too, which is fine. Installed titles must be ours.
    bool base = type == 0x80;
    for (int i = 0; i < r.before; i++) {
        if (r.prior[i][16] == PLAT_STORE_CARD) continue;
        if (!is_ours(r.prior[i])) { e = bad(EPERM, 0, "the console has parts of this game that nx2upload did not install"); goto end; }
        if (r.prior[i][12] == 0x80) base = true;
    }
    for (int i = 0; i < r.before; i++) if (r.prior[i][16] == PLAT_STORE_CARD && r.prior[i][12] == 0x80) base = true;
    if (!base) { e = bad(ENOENT, 0, "install the game itself first, then its updates and DLC"); goto end; }

    // ---- the database entry: header, extended header, the list itself, then its contents
    size_t at = 8 + ext + 0x18;
    memcpy(v, m + 14, 8);
    v[7] = 0;
    memcpy(v + 8, x, ext);
    uint8_t *self = v + 8 + ext;
    memset(self, 0, 0x18);
    memcpy(self, meta, 16);
    for (int i = 0; i < 5; i++) self[16 + i] = (uint8_t)(S.c[mi].size >> 8 * i);
    entries = 1;
    memcpy(r.c[r.n++], meta, 16);
    r.bytes = S.c[mi].size;
    for (size_t i = 0; i < count; i++) {
        const uint8_t *p = infos + i * 0x38, *inf = p + 0x20;
        if (inf[0x16] == TYPE_DELTA) continue; // for updating in steps; a full install has no use for it
        int k = find(inf);
        if (k < 0 || !S.c[k].done) { e = bad(ENOENT, 0, missing); goto end; }
        if (S.c[k].size != ((uint64_t)le32(inf + 0x10) | (uint64_t)inf[0x14] << 32) || memcmp(p, inf, 16)) { e = bad(EINVAL, 0, "the content list does not fit the files"); goto end; }
        if (at + 0x18 + metas * 0x10 > META_CAP || r.n == MAX_CONTENTS) { e = bad(E2BIG, 0, "too many files in one title"); goto end; }
        memcpy(v + at, inf, 0x18);
        at += 0x18;
        entries++;
        if (S.c[k].placed && (rc = plat_content_check(S.c[k].ph, inf[0x15]))) { e = bad(EIO, rc, "the console cannot open a file of this dump, so nothing was changed. The dump may be altered, or need newer keys"); goto end; }
        if (S.c[k].placed) memcpy(r.c[r.n++], inf, 16);
        r.bytes += S.c[k].size;
    }
    v[2] = (uint8_t)entries;
    v[3] = (uint8_t)(entries >> 8);
    memcpy(v + at, infos + count * 0x38, metas * 0x10);
    at += metas * 0x10;

    // ---- from here on the console changes. The record comes first.
    r.storage = S.storage;
    snprintf(r.label, sizeof r.label, "%s", S.label);
    int err = rec_save(&r);
    if (err) { e = bad(err, 0, "the record on the SD card could not be written, so nothing was installed"); goto end; }
    nx2d_log("title: %016llx version %u: %d files, %d entries on HOME before", (unsigned long long)r.id, (unsigned)le32(m + 8), entries, r.before);
    if ((rc = plat_placeholder_flush())) e = bad(EIO, rc, "the files could not be finished");
    for (int i = 0; !e.err && i < r.n; i++) {
        content *c = &S.c[find(r.c[i])];
        if ((rc = plat_content_register(c->id, c->ph))) e = bad(EIO, rc, "the console refused a file");
        else c->placed = false;
    }
    if (!e.err && S.tik && (rc = plat_ticket_import(S.tik, S.tik_len, S.cert, S.cert_len))) e = bad(EIO, rc, "the console refused the ticket");
    if (!e.err && (rc = plat_meta_set(r.key, v, at))) e = bad(EIO, rc, "the title could not be entered");
    if (!e.err) {
        uint8_t one[1][24] = {{0}};
        memcpy(one[0], r.key, 16);
        one[0][16] = (uint8_t)r.storage;
        if ((rc = plat_record_push(r.app, one, 1))) e = bad(EIO, rc, "HOME refused the title");
    }
    if (!e.err) { r.installed = true; if ((err = rec_save(&r))) e = bad(err, 0, "the record on the SD card could not be finished"); }
    if (e.err) {
        title_error u = undo(&r);
        nx2d_log("title: undone: %s", u.err ? u.what : "yes");
        if (u.err) e.what = "the install failed, and a part of it is left. Use Remove on it in nx2upload";
        goto end;
    }
    pending_save();
    snprintf(out, cap, "{\"id\":\"%016llx\",\"app\":\"%016llx\",\"version\":%u,\"type\":%u,\"files\":%d}", (unsigned long long)r.id, (unsigned long long)r.app, (unsigned)le32(m + 8), type, entries);
    nx2d_log("title: installed %016llx", (unsigned long long)r.id);
end:
    free(m);
    free(v);
    rec_free(&r);
    return e;
}

static bool list_one(void *ctx, record *r) {
    text *t = ctx;
    char name[sizeof r->label * 2], *w = name;
    for (const char *p = r->label; *p; p++) { if (*p == '"' || *p == '\\') *w++ = '\\'; *w++ = *p; }
    *w = '\0';
    size_t was = t->len;
    add(t, "%s{\"id\":\"%016llx\",\"app\":\"%016llx\",\"version\":%u,\"type\":%u,\"storage\":%d,\"bytes\":%llu,\"installed\":%s,\"name\":\"%s\"}", t->len > 1 ? "," : "",
        (unsigned long long)r->id, (unsigned long long)r->app, (unsigned)r->version, r->key[12], r->storage, (unsigned long long)r->bytes, r->installed ? "true" : "false", name);
    if (t->full) t->len = was;
    return !t->full;
}
char *titles_list(void) {
    text t = {malloc(REC_CAP), 0, REC_CAP - 2, false};
    if (!t.s) return NULL;
    add(&t, "[");
    rec_each(list_one, &t);
    t.s[t.len++] = ']';
    t.s[t.len] = '\0';
    return t.s;
}

title_error titles_remove(uint64_t id) {
    record r;
    if (S.owner) return bad(EBUSY, 0, "an install is running");
    if (!rec_load(id, &r)) return bad(ENOENT, 0, "nx2upload has no record of this title, so it will not remove it");
    title_error e = ok_();
    dep_t d = {r.app, r.storage, &r, false};
    if (plat_running_app() == r.app) { rec_free(&r); return bad(EBUSY, 0, "close the game first"); }
    if (r.key[12] == 0x80) rec_each(dep_one, &d);
    if (d.found) { rec_free(&r); return bad(ENOTEMPTY, 0, "remove the updates and DLC of this game first"); }
    uint32_t rc = plat_title_open(r.storage);
    if (rc) { rec_free(&r); return bad(EIO, rc, "the console's game storage did not open"); }
    // HOME's entries now, without this title: others may have come or gone since the install.
    uint8_t (*now)[24] = calloc(PLAT_RECORDS_MAX, 24);
    int n = 0, k = 0;
    if (!now) e = bad(ENOMEM, 0, "out of memory");
    else if ((rc = plat_record_list(r.app, now, &n))) e = bad(EIO, rc, "HOME's list could not be read");
    if (!e.err) {
        bool there = false;
        for (int i = 0; i < n; i++) if (memcmp(now[i], r.key, 16) || now[i][16] != r.storage) memmove(now[k++], now[i], 24); else there = true;
        // The game card of the same title: HOME may have replaced its entry with ours.
        for (int i = 0; i < r.before; i++) {
            bool listed = r.prior[i][16] != PLAT_STORE_CARD;
            for (int j = 0; j < k; j++) listed = listed || !memcmp(now[j], r.prior[i], 17);
            if (!listed && k < PLAT_RECORDS_MAX) memcpy(now[k++], r.prior[i], 24);
        }
        if (there) { free(r.prior); r.prior = now; r.before = k; now = NULL; r.installed = false; int err = rec_save(&r); if (err) e = bad(err, 0, "the record on the SD card could not be written"); }
    }
    nx2d_log("title: removing %016llx", (unsigned long long)id);
    if (!e.err) e = undo(&r);
    pending_clean(r.storage);
    plat_title_close();
    free(now);
    rec_free(&r);
    return e;
}
