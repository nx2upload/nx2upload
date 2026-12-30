// SPDX-License-Identifier: GPL-3.0-or-later
// installed.json, which nx2upload on the computer writes, says which project an app came from. The newest
// release of that project says what there is, with GitHub's checksum. Only a program of its own (.nro) can be
// replaced here. Archives stay with the computer, which knows what belongs where.
#include "updates.h"
#include "../source/crypto.h"
#include "https.h"
#include "sys.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>

#define OWN_AT "/switch/nx2upload/nx2upload.nro"
#define OWN_REPO "nx2upload/nx2upload"
update g_up[UPDATES_MAX];
int g_ups;
update_job g_up_job;

// ---- JSON: just enough to find a member and to step over a value ----
static const char *blank(const char *p) { return p + strspn(p, " \t\r\n"); }
static const char *past_text(const char *p) { // p at the opening quote
    for (p++; *p && *p != '"'; p++) if (*p == '\\' && p[1]) p++;
    return *p ? p + 1 : NULL;
}
static const char *past(const char *p) { // any value
    int depth = 0;
    do {
        p = blank(p);
        if (*p == '"') { if (!(p = past_text(p))) return NULL; }
        else if (*p == '{' || *p == '[') { depth++; p++; continue; }
        else if (*p == '}' || *p == ']') { depth--; p++; }
        else if (*p == ',' || *p == ':') { if (!depth) return NULL; p++; continue; }
        else { size_t n = strcspn(p, " \t\r\n,:]}\"[{"); if (!n) return NULL; p += n; }
    } while (depth > 0);
    return p;
}
static bool text_of(const char *p, char *o, size_t cap) { // a string; what is not plain becomes ?
    size_t k = 0;
    if (!p || *p != '"') { o[0] = '\0'; return false; }
    for (p++; *p && *p != '"'; p++) {
        char c = *p;
        if (c == '\\' && p[1]) { c = *++p; if (c == 'u') { c = '?'; for (int i = 0; i < 4 && p[1]; i++) p++; } else if (c == 'n' || c == 't' || c == 'r' || c == 'b' || c == 'f') c = ' '; }
        if (k + 1 >= cap) { o[0] = '\0'; return false; }
        o[k++] = c;
    }
    o[k] = '\0';
    return true;
}
// The next member of an object, or the next item of a list (name NULL). *p starts after the bracket.
static const char *member(const char **p, char *name, size_t cap) {
    const char *q = blank(*p);
    if (*q == ',') q = blank(q + 1);
    if (!*q || *q == '}' || *q == ']') return NULL;
    if (name) {
        if (*q != '"') return NULL;
        text_of(q, name, cap);
        if (!(q = past_text(q)) || *(q = blank(q)) != ':') return NULL;
        q = blank(q + 1);
    }
    return (*p = past(q)) ? q : NULL;
}
static const char *find(const char *object, const char *want) {
    char name[256];
    const char *p = object && *object == '{' ? object + 1 : NULL, *v;
    while (p && (v = member(&p, name, sizeof name))) if (!strcmp(name, want)) return v;
    return NULL;
}

// ---- versions ----
static int digits(const char *v, unsigned long o[4]) { // "v1.12.0-beta" is 1 12 0
    int n = 0;
    v += strcspn(v, "0123456789");
    while (n < 4 && isdigit((unsigned char)*v)) { char *e; o[n++] = strtoul(v, &e, 10); v = *e == '.' ? e + 1 : ""; }
    return n;
}
static bool newer(const char *tag, const char *have) {
    unsigned long a[4] = {0}, b[4] = {0};
    if (!digits(tag, a) || !digits(have, b)) return false;
    for (int i = 0; i < 4; i++) if (a[i] != b[i]) return a[i] > b[i];
    return false;
}

// ---- files ----
static void full(char *o, size_t cap, const char *path, const char *end) { snprintf(o, cap, "%s%s%s", sys_root(), path, end); }
static bool there(const char *p) { struct stat s; return !stat(p, &s) && S_ISREG(s.st_mode); }
static char *read_all(const char *path) {
    FILE *f = fopen(path, "rb");
    char *b = NULL;
    if (!f) return NULL;
    long n = fseek(f, 0, SEEK_END) ? -1 : ftell(f);
    if (n >= 0 && n < 4 << 20 && !fseek(f, 0, SEEK_SET) && (b = malloc((size_t)n + 1))) {
        if (fread(b, 1, (size_t)n, f) != (size_t)n) { free(b); b = NULL; } else b[n] = '\0';
    }
    fclose(f);
    return b;
}
// The card's rename replaces nothing, so the old file steps aside first. updates_repair ends what was cut off.
static bool swap_in(const char *now, const char *path) {
    char to[1100], old[1110];
    full(to, sizeof to, path, "");
    full(old, sizeof old, path, ".old");
    if (there(to)) { remove(old); if (rename(to, old)) return false; }
    if (rename(now, to)) { rename(old, to); return false; }
    remove(old);
    return true;
}
static void repair(const char *path) {
    char to[1100], old[1110];
    full(to, sizeof to, path, "");
    full(old, sizeof old, path, ".old");
    if (!there(to) && there(old)) rename(old, to);
}
static bool plain(const char *p) { return !strncmp(p, "/switch/", 8) && !strstr(p, "..") && !strchr(p, '\\') && !strchr(p, ':') && strlen(p) < 500; }
static bool is_nro(const char *p) { size_t n = strlen(p); return n > 4 && !strcasecmp(p + n - 4, ".nro"); }

// ---- what is installed ----
static void record(char *o, size_t cap) { home_path(o, cap, "/installed.json"); }
static void installed(void) {
    char p[1100];
    g_ups = 0;
    memset(g_up, 0, sizeof g_up);
    update *me = &g_up[g_ups++];
    strcpy(me->repo, OWN_REPO);
    strcpy(me->title, "nx2upload Companion");
    strcpy(me->path, OWN_AT);
    snprintf(me->have, sizeof me->have, "%s", sys_version());
    record(p, sizeof p);
    char *all = read_all(p), key[256];
    const char *apps = all ? find(blank(all), "apps") : NULL, *at = apps && *apps == '{' ? apps + 1 : NULL, *v;
    while (at && g_ups < UPDATES_MAX && (v = member(&at, key, sizeof key))) {
        update *u = &g_up[g_ups];
        memset(u, 0, sizeof *u);
        const char *hash = strchr(key, '#');
        if (strncmp(key, "github.com/", 11) || !hash || (size_t)snprintf(u->repo, sizeof u->repo, "%.*s", (int)(hash - key - 11), key + 11) >= sizeof u->repo) continue;
        size_t ok = strspn(u->repo, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_./");
        const char *slash = strchr(u->repo, '/');
        if (u->repo[ok] || !slash || strchr(slash + 1, '/') || strstr(u->repo, "..")) continue;
        strcpy(u->key, key);
        if (!text_of(find(v, "exe"), u->path, sizeof u->path) || !plain(u->path) || !is_nro(u->path) || !strcasecmp(u->path, OWN_AT)) continue;
        full(p, sizeof p, u->path, "");
        if (!there(p)) continue;
        if (!text_of(find(v, "title"), u->title, sizeof u->title)) snprintf(u->title, sizeof u->title, "%.95s", strrchr(u->path, '/') + 1);
        text_of(find(v, "version"), u->have, sizeof u->have);
        text_of(find(v, "sha256"), u->sha, sizeof u->sha);
        g_ups++;
    }
    free(all);
}
void updates_repair(void) {
    installed();
    char p[1100];
    record(p, sizeof p);
    char *all = read_all(p), key[256], path[512]; // also those that installed() leaves out, because they are not there
    const char *apps = all ? find(blank(all), "apps") : NULL, *at = apps && *apps == '{' ? apps + 1 : NULL, *v;
    while (at && (v = member(&at, key, sizeof key))) if (text_of(find(v, "exe"), path, sizeof path) && plain(path) && is_nro(path)) repair(path);
    free(all);
    repair(OWN_AT);
    g_ups = 0;
}

// ---- asking GitHub ----
typedef struct { char *b; size_t n, cap; } bag;
static bool into_bag(void *c, const void *d, size_t n) {
    bag *b = c;
    if (b->n + n + 1 > 4 << 20) return false;
    if (b->n + n + 1 > b->cap) {
        size_t cap = (b->n + n + 1) * 2;
        char *m = realloc(b->b, cap);
        if (!m) return false;
        b->b = m;
        b->cap = cap;
    }
    memcpy(b->b + b->n, d, n);
    b->b[b->n += n] = '\0';
    return true;
}
static void judge(update *u, const char *rel) {
    char name[256], url[700], digest[80], was[65];
    int nros = 0, mine = 0;
    bool own = !strcmp(u->repo, OWN_REPO), exact = false;
    const char *base = strrchr(u->path, '/') + 1, *list = find(rel, "assets"), *at = list && *list == '[' ? list + 1 : NULL, *a;
    for (int i = 0; i < g_ups; i++) mine += !strcasecmp(g_up[i].repo, u->repo);
    memcpy(was, u->sha, sizeof was);
    u->state = UP_UNKNOWN;
    if (!text_of(find(rel, "tag_name"), u->tag, sizeof u->tag)) return;
    while (at && (a = member(&at, NULL, 0))) {
        if (!text_of(find(a, "name"), name, sizeof name) || !is_nro(name)) continue;
        bool same = own ? strstr(name, "companion") != NULL : !strcasecmp(name, base);
        nros++;
        if (exact || (!same && nros > 1)) continue;
        exact = same;
        u->url[0] = u->sha[0] = '\0';
        if (text_of(find(a, "browser_download_url"), url, sizeof url) && text_of(find(a, "digest"), digest, sizeof digest) && !strncmp(digest, "sha256:", 7) && strlen(digest) == 71) {
            strcpy(u->url, url);
            strcpy(u->sha, digest + 7);
            const char *n = find(a, "size");
            u->size = n ? strtoull(n, NULL, 10) : 0;
        }
    }
    if (was[0] && u->url[0] && !strcasecmp(was, u->sha)) { u->state = UP_CURRENT; return; }
    unsigned long d[4];
    if (!digits(u->tag, d) || !digits(u->have, d)) return;
    if (!newer(u->tag, u->have)) { u->state = UP_CURRENT; return; }
    // One program in the release, for the one app from this project, or one with the name of the file here.
    u->state = u->url[0] && u->size && (exact || (!own && nros == 1 && mine == 1)) ? UP_READY : UP_COMPUTER;
}
const char *updates_look(void) {
    installed();
    g_up_job.of = g_ups;
    int answers = 0;
    const char *last = NULL;
    for (int i = 0; i < g_ups; i++) {
        char url[256];
        bag b = {0};
        https_get_t g = {.take = into_bag, .ctx = &b, .stop = &g_up_job.stop};
        g_up_job.at = i;
        snprintf(url, sizeof url, "https://api.github.com/repos/%s/releases/latest", g_up[i].repo);
        const char *why = https_get(url, &g);
        if (why && g.status == 404 && !g_up_job.stop) { // a project with pre-releases only has no "latest"
            free(b.b);
            b = (bag){0};
            g = (https_get_t){.take = into_bag, .ctx = &b, .stop = &g_up_job.stop};
            snprintf(url, sizeof url, "https://api.github.com/repos/%s/releases?per_page=1", g_up[i].repo);
            why = https_get(url, &g);
        }
        g_up[i].state = UP_UNKNOWN;
        if (!why && b.b) { const char *rel = blank(b.b); judge(&g_up[i], *rel == '[' ? blank((char *)rel + 1) : rel); answers++; }
        free(b.b);
        if (g_up_job.stop) return "It was stopped.";
        if (why && g.status != 404) { last = why; if (!answers || g.status == 403 || g.status == 429) return why; }
    }
    return answers ? NULL : last ? last : "GitHub has no releases of these apps.";
}

// ---- getting one ----
typedef struct { FILE *f; sha256_ctx sha; uint64_t n, max; uint8_t head[0x1000]; } sink;
static bool into_file(void *c, const void *d, size_t n) {
    sink *s = c;
    if (s->n + n > s->max || fwrite(d, 1, n, s->f) != n) return false;
    if (s->n < sizeof s->head) memcpy(s->head + s->n, d, n < sizeof s->head - s->n ? n : sizeof s->head - (size_t)s->n);
    sha256_update(&s->sha, d, n);
    s->n += n;
    g_up_job.done = s->n;
    return true;
}
static bool reads_as(const char *p, const char *want) { // what is on the card now, not what was sent there
    static uint8_t b[0x8000];
    sha256_ctx c;
    uint8_t h[32];
    char x[65];
    size_t n;
    FILE *f = fopen(p, "rb");
    if (!f) return false;
    sha256_init(&c);
    while ((n = fread(b, 1, sizeof b, f))) sha256_update(&c, b, n);
    bool ok = !ferror(f);
    fclose(f);
    sha256_final(&c, h);
    hex_encode(h, 32, x);
    return ok && !strcasecmp(x, want);
}
// Puts a new text in the place of a member's, in a copy of the whole file.
static char *with(char *all, const char *key, const char *name, const char *value) {
    const char *v = find(find(find(blank(all), "apps"), key), name), *e = v && *v == '"' ? past_text(v) : NULL;
    if (!e || strpbrk(value, "\"\\")) return all;
    size_t cap = strlen(all) + strlen(value) + 3;
    char *o = malloc(cap);
    if (!o) return all;
    snprintf(o, cap, "%.*s\"%s\"%s", (int)(v - all), all, value, e);
    free(all);
    return o;
}
static void remember(const update *u) {
    char p[1100], tmp[1110];
    record(p, sizeof p);
    char *all = u->key[0] ? read_all(p) : NULL;
    if (!all) return;
    // The computer writes 1.2 for the tag v1.2 when the version had no v before.
    all = with(all, u->key, "version", isdigit((unsigned char)u->have[0]) ? u->tag + strcspn(u->tag, "0123456789") : u->tag);
    all = with(all, u->key, "sha256", u->sha);
    snprintf(tmp, sizeof tmp, "%s.new", p);
    FILE *f = fopen(tmp, "wb");
    size_t n = strlen(all);
    bool ok = f && fwrite(all, 1, n, f) == n;
    if (f) ok = !fclose(f) && ok;
    if (ok) { remove(p); rename(tmp, p); } else remove(tmp);
    free(all);
}
static const char *get(update *u) {
    char tmp[1100];
    home_path(tmp, sizeof tmp, "/update.new");
    if (u->size > 256u << 20) return "The update is too large.";
    sink *s = calloc(1, sizeof *s);
    if (!s) return "There is not enough memory.";
    s->max = u->size;
    g_up_job.done = 0;
    g_up_job.total = u->size;
    sha256_init(&s->sha);
    const char *why = "The SD card is full, or it cannot be written to.";
    if ((s->f = fopen(tmp, "wb"))) {
        https_get_t g = {.take = into_file, .ctx = s, .stop = &g_up_job.stop};
        why = https_get(u->url, &g);
        if (fclose(s->f) && !why) why = "The SD card is full, or it cannot be written to.";
    }
    uint8_t h[32];
    char x[65];
    uint32_t own = 0;
    sha256_final(&s->sha, h);
    hex_encode(h, 32, x);
    memcpy(&own, s->head + 0x18, 4);
    if (!why && (s->n != u->size || strcasecmp(x, u->sha))) why = "The download does not match GitHub's checksum. Nothing was changed.";
    if (!why && (s->n < 0x1000 || memcmp(s->head + 0x10, "NRO0", 4) || own > s->n)) why = "The download is not a homebrew program. Nothing was changed.";
    if (!why && !sys_switch2_program(s->head, sizeof s->head)) why = "The newest release is for Switch 1. Nothing was changed.";
    if (!why && !reads_as(tmp, u->sha)) why = "The SD card did not keep the download as it was. Nothing was changed.";
    if (!why && g_up_job.stop) why = "It was stopped.";
    if (!why && !swap_in(tmp, u->path)) why = "The app could not be replaced. The old one is still there.";
    free(s);
    if (why) { remove(tmp); return why; }
    remember(u);
    snprintf(u->have, sizeof u->have, "%s", u->tag);
    u->state = UP_CURRENT;
    return NULL;
}
const char *updates_get(const char *path) {
    static char text[400];
    int n = 0;
    g_up_job.at = g_up_job.of = 0;
    for (int i = 0; i < g_ups; i++) if (g_up[i].state == UP_READY && (!path[0] || !strcasecmp(path, g_up[i].path))) g_up_job.of++;
    // This app goes last: it asks to open its new version afterwards.
    for (int k = 1; k <= g_ups; k++) {
        update *u = &g_up[k % g_ups];
        if (u->state != UP_READY || (path[0] && strcasecmp(path, u->path))) continue;
        const char *why = get(u);
        if (why) { snprintf(text, sizeof text, "%.90s: %s%s", u->title, why, n ? " The ones before it are updated." : ""); return text; }
        n++;
        g_up_job.at = n;
    }
    return n ? NULL : "There is no update for this.";
}
