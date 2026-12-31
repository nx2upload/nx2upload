// SPDX-License-Identifier: GPL-3.0-or-later
// installed.json, which nx2upload on the computer writes, says which project an app came from. The newest
// release of that project says what there is, with GitHub's checksum. Only a program of its own (.nro) can be
// replaced here. Archives stay with the computer, which knows what belongs where.
#include "updates.h"
#include "../source/crypto.h"
#include "https.h"
#include "json.h"
#include "sys.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <time.h>

#define OWN_AT "/switch/nx2upload/nx2upload.nro"
#define OWN_REPO "nx2upload/nx2upload"
update g_up[UPDATES_MAX];
int g_ups;
update_job g_up_job;

// ---- files ----
static void full(char *o, size_t cap, const char *path, const char *end) { snprintf(o, cap, "%s%s%s", sys_root(), path, end); }
static bool there(const char *p) { struct stat s; return !stat(p, &s) && S_ISREG(s.st_mode); }
char *updates_read(const char *path) {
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
    char *all = updates_read(p), key[256];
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
    char *all = updates_read(p), key[256], path[512]; // also those that installed() leaves out, because they are not there
    const char *apps = all ? find(blank(all), "apps") : NULL, *at = apps && *apps == '{' ? apps + 1 : NULL, *v;
    while (at && (v = member(&at, key, sizeof key))) if (text_of(find(v, "exe"), path, sizeof path) && plain(path) && is_nro(path)) repair(path);
    free(all);
    repair(OWN_AT);
    g_ups = 0;
}

kaihen_build g_kaihen;
static uint32_t crc_of(const char *path) {
    static uint8_t b[0x8000];
    char p[1100];
    uint32_t c = 0;
    size_t n;
    full(p, sizeof p, path, "");
    FILE *f = fopen(p, "rb");
    if (!f) return 0;
    while ((n = fread(b, 1, sizeof b, f))) c = crc32_update(c, b, n);
    fclose(f);
    return c;
}
void updates_kaihen(void) {
    char p[1100], newest[40];
    kaihen_build k = {0};
    full(p, sizeof p, "/kaihen/system.json", "");
    char *sys = updates_read(p);
    if (sys) text_of(find(blank(sys), "version"), k.version, sizeof k.version);
    free(sys);
    home_path(p, sizeof p, "/kaihen-now.json");
    char *now = updates_read(p);
    const char *o = now ? blank(now) : NULL, *hen = find(o, "hen");
    if (hen && (uint32_t)strtoull(hen, NULL, 10) == crc_of("/kaihen/bin/hen/main") && text_of(find(o, "repo"), k.repo, sizeof k.repo) && k.repo[0]) {
        text_of(find(o, "tag"), k.tag, sizeof k.tag);
        text_of(find(o, "published"), k.published, sizeof k.published);
        text_of(find(o, "newest"), newest, sizeof newest);
        strcpy(k.newest, newest);
        size_t ok = strspn(k.repo, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_./");
        const char *slash = strchr(k.repo, '/');
        if (k.repo[ok] || !slash || strchr(slash + 1, '/') || strstr(k.repo, "..")) k.repo[0] = '\0';
        // what GitHub said since then
        if (!strcmp(k.repo, g_kaihen.repo) && !strcmp(k.tag, g_kaihen.tag) && g_kaihen.newest[0]) strcpy(k.newest, g_kaihen.newest);
    }
    free(now);
    g_kaihen = k;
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
char *updates_fetch(const char *url, volatile bool *stop, const char **why) {
    bag b = {0};
    https_get_t g = {.take = into_bag, .ctx = &b, .stop = stop};
    if ((*why = https_get(url, &g))) { free(b.b); return NULL; }
    return b.b;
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
    updates_kaihen();
    if (g_kaihen.repo[0] && answers) { // no reason to stop when this fails
        char url[256], tag[40], day[24];
        const char *why;
        snprintf(url, sizeof url, "https://api.github.com/repos/%s/releases/latest", g_kaihen.repo);
        char *a = updates_fetch(url, &g_up_job.stop, &why);
        if (a && text_of(find(blank(a), "tag_name"), tag, sizeof tag) && text_of(find(blank(a), "published_at"), day, sizeof day) && strcmp(tag, g_kaihen.tag) && strcmp(day, g_kaihen.published) > 0) strcpy(g_kaihen.newest, tag);
        free(a);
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
// A new app gets an entry like those that the computer writes.
static char *entry(char *all, const update *u, const char *source) {
    char title[96], *o;
    if (!all && !(all = strdup("{\"version\":1,\"apps\":{}}"))) return NULL;
    const char *apps = find(blank(all), "apps");
    if (!apps || *apps != '{' || strpbrk(u->key, "\"\\") || strpbrk(source, "\"\\") || strpbrk(u->path, "\"\\")) return all;
    snprintf(title, sizeof title, "%s", u->title);
    for (char *c = title; *c; c++) if (*c == '"' || *c == '\\' || (unsigned char)*c < 32) *c = '\'';
    size_t cap = strlen(all) + 3000;
    if (!(o = malloc(cap))) return all;
    snprintf(o, cap, "%.*s\"%s\":{\"title\":\"%s\",\"version\":\"\",\"sha256\":\"\",\"exe\":\"%s\",\"files\":[\"%s\"],\"installedAt\":%lld,\"source\":\"%s\",\"skipped\":[]}%s%s",
        (int)(apps + 1 - all), all, u->key, title, u->path, u->path, (long long)time(NULL) * 1000, source, *blank(apps + 1) == '}' ? "" : ",", apps + 1);
    free(all);
    return o;
}
static void remember(const update *u, const char *source) {
    char p[1100], tmp[1110];
    record(p, sizeof p);
    if (!u->key[0]) return;
    char *all = updates_read(p);
    if (!all && there(p)) return; // it cannot be read: better left alone
    if (source && !find(find(all ? blank(all) : NULL, "apps"), u->key)) all = entry(all, u, source);
    if (!all) return;
    // The computer writes 1.2 for the tag v1.2 when the version had no v before.
    all = with(all, u->key, "version", isdigit((unsigned char)u->have[0]) ? u->tag + strcspn(u->tag, "0123456789") : u->tag);
    all = with(all, u->key, "sha256", u->sha);
    all = with(all, u->key, "exe", u->path);
    snprintf(tmp, sizeof tmp, "%s.new", p);
    FILE *f = fopen(tmp, "wb");
    size_t n = strlen(all);
    bool ok = f && fwrite(all, 1, n, f) == n;
    if (f) ok = !fclose(f) && ok;
    if (ok) { remove(p); rename(tmp, p); } else remove(tmp);
    free(all);
}
static bool folders(const char *path) { // that the file needs
    char p[1100];
    full(p, sizeof p, path, "");
    for (char *c = strchr(p + strlen(sys_root()) + 1, '/'); c; c = strchr(c + 1, '/')) { *c = '\0'; mkdir(p, 0777); *c = '/'; }
    struct stat s;
    *strrchr(p, '/') = '\0';
    return !stat(p, &s) && S_ISDIR(s.st_mode);
}
static const char *get(update *u, const char *source) {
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
    if (!why && !folders(u->path)) why = "The folder for the app could not be made.";
    if (!why && !swap_in(tmp, u->path)) why = "The app could not be replaced. The old one is still there.";
    free(s);
    if (why) { remove(tmp); return why; }
    remember(u, source);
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
        const char *why = get(u, NULL);
        if (why) { snprintf(text, sizeof text, "%.90s: %s%s", u->title, why, n ? " The ones before it are updated." : ""); return text; }
        n++;
        g_up_job.at = n;
    }
    return n ? NULL : "There is no update for this.";
}
const char *updates_install(update *u, const char *source) {
    static char text[400];
    if (!plain(u->path) || !is_nro(u->path) || strlen(u->sha) != 64 || !u->size) return "This app cannot be installed from here.";
    g_up_job.of = 1;
    const char *why = get(u, source);
    if (why) snprintf(text, sizeof text, "%.90s: %s", u->title, why);
    return why ? text : NULL;
}
