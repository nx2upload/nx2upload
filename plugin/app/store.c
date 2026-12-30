// SPDX-License-Identifier: GPL-3.0-or-later
#include "store.h"
#include "jpeg.h"
#include "json.h"
#include "sys.h"
#include "updates.h"
#include <stdio.h>
#include <strings.h>
#include <sys/stat.h>

#define LIVE_URL "https://raw.githubusercontent.com/theeteempire/allnrostore-catalog/refs/heads/main/catalog.json"
#define LIVE_SOURCE "sw2store" // its name in src/core/catalog.ts
#define MOST 3000
store_app *g_store;
int g_stores;
int64_t g_store_at;
static int g_room;
static char *g_text; // the computer's list: the pictures are read from it when they are shown
static char (*g_no)[128]; // projects that no store can install
static int g_nos;
static char *g_wait; // wanted.txt

static bool starts(const char *s, const char *with) { return !strncmp(s, with, strlen(with)); }
static bool ends_nro(const char *s) { size_t n = strlen(s); return n > 4 && !strcasecmp(s + n - 4, ".nro"); }
static const char *last(const char *p) { const char *s = strrchr(p, '/'); return s ? s + 1 : p; }
static bool fine_path(const char *p) { return starts(p, "/switch/") && !strstr(p, "..") && !strpbrk(p, "\\:\"*?<>|") && strncasecmp(p, "/switch/nx2upload/", 18); }
static uint64_t number(const char *v) { return v ? strtoull(v, NULL, 10) : 0; }
static store_app *room(void) {
    if (g_stores == g_room) {
        if (g_room >= MOST) return NULL;
        store_app *n = realloc(g_store, (size_t)(g_room + 250) * sizeof *n);
        if (!n) return NULL;
        g_store = n;
        g_room += 250;
    }
    return memset(&g_store[g_stores], 0, sizeof *g_store);
}
static bool may_get(const store_app *a) { return starts(a->url, "https://github.com/") && strlen(a->sha) == 64 && a->size && a->size <= 256u << 20 && ends_nro(a->target); }

// ---- the computer's list ----
static void of_computer(void) {
    const char *l = find(blank(g_text), "apps"), *at = l && *l == '[' ? l + 1 : NULL, *v;
    store_app *a;
    while (at && (v = member(&at, NULL, 0)) && (a = room())) {
        if (!text_of(find(v, "key"), a->key, sizeof a->key) || !text_of(find(v, "target"), a->target, sizeof a->target) || !fine_path(a->target)) continue;
        if (strstr(a->key, "#sdout")) continue; // a whole SD card, not an app: older versions of the computer's app list them
        text_or_cut(find(v, "title"), a->title, sizeof a->title, true);
        text_or_cut(find(v, "author"), a->author, sizeof a->author, true);
        text_or_cut(find(v, "about"), a->about, sizeof a->about, true);
        text_of(find(v, "category"), a->category, sizeof a->category);
        text_or_cut(find(v, "version"), a->version, sizeof a->version, true);
        text_of(find(v, "source"), a->source, sizeof a->source);
        text_of(find(v, "url"), a->url, sizeof a->url);
        text_of(find(v, "sha256"), a->sha, sizeof a->sha);
        a->size = number(find(v, "size"));
        a->downloads = number(find(v, "downloads"));
        a->stars = number(find(v, "stars"));
        a->direct = may_get(a);
        const char *pic = find(v, "icon");
        a->pic = pic && pic[0] == '"' && pic[1] != '"' ? pic + 1 : NULL;
        g_stores++;
    }
    l = find(blank(g_text), "no");
    for (at = l && *l == '[' ? l + 1 : NULL; at && (v = member(&at, NULL, 0));) {
        void *n = realloc(g_no, (size_t)(g_nos + 1) * sizeof *g_no);
        if (!n) break;
        g_no = n;
        if (text_of(v, g_no[g_nos], sizeof *g_no)) g_nos++;
    }
}

// ---- the public list ----
// The keys are made as in src/core/catalog.ts (repoOf, plainName), so that both lists and installed.json agree.
static bool key_of(const char *url, const char *exe, char *o, size_t cap) {
    if (!starts(url, "https://github.com/")) return false;
    const char *p = url + 8, *owner = strchr(p, '/') + 1, *name = strchr(owner, '/');
    if (!name || name == owner) return false;
    size_t n = strcspn(name + 1, "/?#"), k = 0;
    if (n > 4 && !strncmp(name + 1 + n - 4, ".git", 4)) n -= 4;
    if (!n || (size_t)(name + 1 + n - p) + 2 >= cap) return false;
    for (const char *c = p; c < name + 1 + n; c++) o[k++] = (char)tolower((unsigned char)*c);
    o[k++] = '#';
    size_t from = k, len = strlen(exe);
    if (ends_nro(exe)) len -= 4;
    for (size_t i = 0; i < len; i++) { // up to a version such as -v1.2.3
        size_t j = i;
        while (j < len && strchr("-_ .", exe[j])) j++;
        if (j < len && (exe[j] == 'v' || exe[j] == 'V')) j++;
        size_t d = j;
        while (d < len && isdigit((unsigned char)exe[d])) d++;
        if (d > j && d + 1 < len && exe[d] == '.' && isdigit((unsigned char)exe[d + 1])) break;
        unsigned char c = (unsigned char)exe[i];
        if ((isalnum(c) || c >= 0x80) && k + 1 < cap) o[k++] = (char)tolower(c);
    }
    if (k == from) { if (k + 4 > cap) return false; memcpy(o + k, "app", 3); k += 3; }
    o[k] = '\0';
    return true;
}
static void place(const char *v, char *o, size_t cap) { // "sdmc:/switch/x"
    char t[300];
    o[0] = '\0';
    if (!text_of(v, t, sizeof t)) return;
    const char *p = starts(t, "sdmc:") ? t + 5 : t;
    p += strspn(p, "/");
    size_t n = strlen(p);
    while (n && p[n - 1] == '/') n--;
    snprintf(o, cap, "/%.*s", (int)n, p);
}
static void of_public(const char *text) {
    static const char *const KINDS[][2] = {{"ports", "Games"}, {"games", "Games"}, {"emulator", "Emulators"}, {"media", "Media"}, {"tools", "Tools"}, {"system", "System"}, {"network", "Network"}};
    const char *l = find(blank(text), "packages"), *at = l && *l == '[' ? l + 1 : NULL, *v;
    int before = g_stores;
    store_app *a;
    while (at && (v = member(&at, NULL, 0)) && (a = room())) {
        char t[500], name[128], as[300], project[300];
        const char *lone = find(v, "local_only");
        if ((lone && starts(lone, "true")) || !text_of(find(v, "name"), name, sizeof name) || !strncasecmp(name, "uninstalled", 11)) continue;
        if (text_of(find(v, "kind"), t, sizeof t) && !strcmp(t, "kaihen-plugin")) continue;
        if (!text_of(find(v, "download_url"), a->url, sizeof a->url) || !starts(a->url, "https://")) continue;
        bool inside = text_of(find(v, "member"), t, sizeof t) && t[0]; // the program is in an archive
        place(find(v, "install_as"), as, sizeof as);
        if (!inside && !ends_nro(a->url)) continue;
        if (ends_nro(as)) snprintf(a->target, sizeof a->target, "%s", as);
        else { place(find(v, "target"), as, sizeof as); if (ends_nro(as)) snprintf(a->target, sizeof a->target, "%s", as); else if ((size_t)snprintf(a->target, sizeof a->target, "%s/%s", as, last(inside ? t : a->url)) >= sizeof a->target) continue; }
        if (!fine_path(a->target)) continue;
        if (!text_of(find(v, "url"), project, sizeof project) || !key_of(project, last(inside ? t : a->target), a->key, sizeof a->key)) if (!key_of(a->url, last(inside ? t : a->target), a->key, sizeof a->key)) continue;
        bool no = false;
        for (int i = 0; i < g_nos && !no; i++) no = !strncmp(a->key, g_no[i], strlen(g_no[i])) && a->key[strlen(g_no[i])] == '#';
        if (no || starts(a->key, "github.com/nx2upload/nx2upload#")) continue;
        text_or_cut(find(v, "title"), a->title, sizeof a->title, true);
        if (!a->title[0]) snprintf(a->title, sizeof a->title, "%.95s", name);
        text_or_cut(find(v, "author"), a->author, sizeof a->author, true);
        text_or_cut(find(v, "description"), a->about, sizeof a->about, true);
        static const char *const NOTES[] = {"upload_plan", "Official latest", "Agreed override"}; // of the list's makers, not about the app
        for (int i = 0; i < 3; i++) if (strstr(a->about, NOTES[i])) a->about[0] = '\0';
        text_or_cut(find(v, "version"), a->version, sizeof a->version, true);
        strcpy(a->category, "Other");
        if (text_of(find(v, "category"), t, sizeof t)) for (size_t i = 0; i < sizeof KINDS / sizeof *KINDS; i++) if (!strcasecmp(t, KINDS[i][0])) strcpy(a->category, KINDS[i][1]);
        strcpy(a->source, LIVE_SOURCE);
        a->downloads = number(find(v, "downloads"));
        a->stars = number(find(v, "stars"));
        if (!inside) { a->size = number(find(v, "size")); text_of(find(v, "sha256"), a->sha, sizeof a->sha); }
        a->direct = !inside && may_get(a);
        store_app *old = NULL;
        for (int i = 0; i < before && !old; i++) if (!strcmp(g_store[i].key, a->key) || !strcasecmp(g_store[i].target, a->target)) old = &g_store[i];
        if (!old) { g_stores++; continue; }
        if (!old->downloads) old->downloads = a->downloads;
        if (!old->stars) old->stars = a->stars;
        if (!newer(a->version, old->version) && !(a->direct && !old->direct && !newer(old->version, a->version))) continue; // the computer's list has more sources and better texts
        strcpy(old->version, a->version); strcpy(old->url, a->url); strcpy(old->sha, a->sha); strcpy(old->source, a->source);
        old->size = a->size;
        old->direct = a->direct;
    }
}
static int64_t came(const char *name, char **text) {
    char p[1100];
    struct stat s;
    home_path(p, sizeof p, name);
    *text = updates_read(p);
    return *text && !stat(p, &s) ? (int64_t)s.st_mtime : 0;
}
// ---- for the computer: src/core/homebrew.ts, wanted() ----
static char *waiting(char *p, size_t cap) { home_path(p, cap, "/wanted.txt"); return updates_read(p); }
static const char *line_of(const char *all, const char *key) {
    size_t n = strlen(key);
    for (const char *l = all; l && *l; l = strchr(l, '\n') ? strchr(l, '\n') + 1 : NULL) if (!strncmp(l, key, n) && (l[n] == '\n' || !l[n])) return l;
    return NULL;
}
void store_load(void) {
    char *live;
    char w[1100];
    free(g_text);
    free(g_wait);
    g_wait = waiting(w, sizeof w);
    g_stores = g_nos = 0;
    int64_t a = came("/store.json", &g_text), b = came("/store-live.json", &live);
    if (g_text) of_computer();
    if (live) of_public(live);
    free(live);
    g_store_at = a > b ? a : b;
    // What this app or the computer installed. The place of a program can differ from the store's.
    char p[1100], key[256];
    struct stat s;
    home_path(p, sizeof p, "/installed.json");
    char *all = updates_read(p);
    const char *apps = all ? find(blank(all), "apps") : NULL, *at = apps && *apps == '{' ? apps + 1 : NULL, *v;
    while (at && (v = member(&at, key, sizeof key))) for (int i = 0; i < g_stores; i++) {
        store_app *x = &g_store[i];
        char sha[65], from[40];
        if (strcmp(x->key, key) || !text_of(find(v, "exe"), x->path, sizeof x->path) || !fine_path(x->path)) continue;
        snprintf(p, sizeof p, "%s%s", sys_root(), x->path);
        if (stat(p, &s) || !S_ISREG(s.st_mode)) { x->path[0] = '\0'; continue; }
        x->installed = true;
        text_of(find(v, "version"), x->have, sizeof x->have);
        // The same version with other contents is a rebuild.
        x->update = !strcmp(x->have, x->version) && text_of(find(v, "sha256"), sha, sizeof sha) && sha[0] && x->sha[0] && strcasecmp(sha, x->sha) && text_of(find(v, "source"), from, sizeof from) && !strcmp(from, x->source);
    }
    free(all);
}
void store_seen(const char *path, const char *version) {
    store_app *hit = NULL;
    int same = 0;
    for (int i = 0; i < g_stores; i++) if (!strcasecmp(g_store[i].path, path)) return;
    for (int i = 0; i < g_stores; i++) if (!strcasecmp(g_store[i].target, path)) { hit = &g_store[i]; same = 1; break; }
    for (int i = 0; i < g_stores && !hit; i++) if (!strcasecmp(last(g_store[i].target), last(path))) same++;
    if (!hit && same == 1) for (int i = 0; i < g_stores; i++) if (!strcasecmp(last(g_store[i].target), last(path))) hit = &g_store[i];
    if (!hit || hit->installed) return;
    hit->installed = true;
    snprintf(hit->path, sizeof hit->path, "%s", path);
    snprintf(hit->have, sizeof hit->have, "%s", version);
}
void store_judge(void) { for (int i = 0; i < g_stores; i++) { store_app *a = &g_store[i]; a->update = a->installed && (a->update || newer(a->version, a->have)); } }
uint8_t *store_icon(const store_app *a, int size) {
    static const char SET[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    if (!a->pic) return NULL;
    size_t n = strcspn(a->pic, "\"="), k = 0;
    uint8_t *b = n < 65536 ? malloc(n + 1) : NULL, *o = malloc((size_t)(size * size * 4));
    uint32_t bits = 0;
    int have = 0;
    for (size_t i = 0; b && i < n; i++) {
        const char *c = strchr(SET, a->pic[i]);
        if (!c) break;
        bits = bits << 6 | (uint32_t)(c - SET);
        if ((have += 6) >= 8) b[k++] = (uint8_t)(bits >> (have -= 8));
    }
    if (!b || !o || !jpeg_icon(b, k, size, o)) { free(o); o = NULL; }
    free(b);
    return o;
}
const char *store_fetch(volatile bool *stop) {
    const char *why = NULL;
    char p[1100], tmp[1110], *t = updates_fetch(LIVE_URL, stop, &why);
    if (!t) return why ? why : "There is not enough memory.";
    const char *l = find(blank(t), "packages");
    if (!l || *l != '[') { free(t); return "The list could not be read."; }
    home_path(p, sizeof p, "/store-live.json");
    snprintf(tmp, sizeof tmp, "%s.new", p);
    FILE *f = fopen(tmp, "wb");
    size_t n = strlen(t);
    bool ok = f && fwrite(t, 1, n, f) == n;
    if (f) ok = !fclose(f) && ok;
    free(t);
    if (ok) { remove(p); ok = !rename(tmp, p); }
    if (!ok) remove(tmp);
    return ok ? NULL : "The SD card is full, or it cannot be written to.";
}

bool store_waits(const char *key) { return line_of(g_wait, key) != NULL; }
bool store_wait(const char *key, bool on) {
    char p[1100], *all = waiting(p, sizeof p);
    const char *l = line_of(all, key);
    bool ok = true;
    if (on != (l != NULL)) {
        FILE *f = fopen(p, "wb");
        ok = f != NULL;
        if (f && on) ok = fprintf(f, "%s%s\n", all ? all : "", key) > 0;
        else if (f) ok = fprintf(f, "%.*s%s", (int)(l - all), all, l[strlen(key)] ? l + strlen(key) + 1 : "") >= 0;
        if (f) ok = !fclose(f) && ok;
        struct stat s;
        if (!on && !stat(p, &s) && !s.st_size) remove(p);
    }
    free(all);
    free(g_wait);
    g_wait = waiting(p, sizeof p);
    return ok;
}
