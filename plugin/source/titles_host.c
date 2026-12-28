// SPDX-License-Identifier: GPL-3.0-or-later
// Stands in for the console's title services in tests. Everything is a file under
// /.console/<storage>/{ph,content,meta} and /.console/home in the test folder. A "content list" in
// tests is the plain .cnmt. NX2D_FAIL=<call>:<n> makes the n-th use of that call fail, and
// NX2D_DIE=<call>:<n> ends the process there, like a console that loses power.
#ifndef __SWITCH__
#include "crypto.h"
#include "platform.h"
#include "server.h"
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define ROOT "/.console"
#define FAILED 0x2ee05
static int g_st;
static bool g_open;

bool plat_host_hit(const char *env, const char *call);
bool plat_host_hit(const char *env, const char *call) {
    static struct { char name[32]; int n; } seen[2][64];
    const char *v = getenv(env), *c = v ? strchr(v, ':') : NULL;
    if (!c || strlen(call) != (size_t)(c - v) || strncmp(v, call, (size_t)(c - v))) return false;
    int w = !strcmp(env, "NX2D_DIE");
    for (int i = 0; i < 64; i++) if (!seen[w][i].name[0] || !strcmp(seen[w][i].name, call)) { snprintf(seen[w][i].name, 32, "%s", call); return ++seen[w][i].n == atoi(c + 1); }
    return false;
}
#define CALL(name) do { if (!g_open) return 0xdead; if (plat_host_hit("NX2D_DIE", name)) _exit(9); if (plat_host_hit("NX2D_FAIL", name)) return FAILED; } while (0)

static void at(char *out, size_t cap, const char *kind, const uint8_t *id) { char h[33]; hex_encode(id, 16, h); snprintf(out, cap, ROOT "/%d/%s/%s", g_st, kind, h); }
static uint32_t rc_(int e) { return e ? 0x10000u + (unsigned)e : 0; }
static bool there(const char *p) { int t; return !plat_stat(p, &t, NULL) && t == PLAT_FILE; }

uint32_t plat_title_open(int storage) {
    if (g_open) return 0xbeef; // the real services must not be opened twice either
    if (getenv("NX2D_NO_TITLES")) return 0x1015;
    g_st = storage;
    plat_mkdir(ROOT); plat_mkdir(ROOT "/home");
    for (int s = 4; s <= 5; s++) { char p[64]; snprintf(p, sizeof p, ROOT "/%d", s); plat_mkdir(p); const char *k[] = {"ph", "content", "meta"}; for (int i = 0; i < 3; i++) { snprintf(p, sizeof p, ROOT "/%d/%s", s, k[i]); plat_mkdir(p); } }
    g_open = true;
    return 0;
}
void plat_title_close(void) { g_open = false; }
uint32_t plat_system_version(void) { return 23u << 26 | 1u << 16; }
uint32_t plat_title_space(uint64_t *f) { const char *s = getenv("NX2D_SPACE"); *f = s ? strtoull(s, NULL, 10) : 64ull << 30; return 0; }
uint32_t plat_placeholder_id(uint8_t ph[16]) { plat_random(ph, 16); return 0; }
uint32_t plat_placeholder_create(const uint8_t id[16], const uint8_t ph[16], uint64_t size) { char p[96]; plat_file *f; (void)id; CALL("create"); at(p, sizeof p, "ph", ph); int e = plat_open_write(p, size, &f); return rc_(e ? e : plat_close(f, false)); }
uint32_t plat_placeholder_write(const uint8_t ph[16], uint64_t off, const void *d, size_t n) {
    char p[96]; plat_file *f; uint64_t size;
    CALL("write");
    at(p, sizeof p, "ph", ph);
    int e = plat_open_read(p, &f, &size);
    if (e) return rc_(e);
    plat_close(f, false);
    if (off + n > size) return FAILED;
    if ((e = plat_open_write(p, size, &f))) return rc_(e);
    e = plat_write(f, off, d, n);
    plat_close(f, false);
    return rc_(e);
}
uint32_t plat_placeholder_delete(const uint8_t ph[16]) { char p[96]; CALL("phdelete"); at(p, sizeof p, "ph", ph); return rc_(plat_unlink(p)); }
uint32_t plat_placeholder_flush(void) { CALL("flush"); return 0; }
uint32_t plat_content_has(const uint8_t id[16], bool *has) { char p[96]; CALL("has"); at(p, sizeof p, "content", id); *has = there(p); return 0; }
uint32_t plat_content_register(const uint8_t id[16], const uint8_t ph[16]) { char a[96], b[96]; CALL("register"); at(a, sizeof a, "ph", ph); at(b, sizeof b, "content", id); return there(b) ? 0x805 : rc_(plat_rename(a, b)); }
uint32_t plat_content_delete(const uint8_t id[16]) { char p[96]; CALL("delete"); at(p, sizeof p, "content", id); return rc_(plat_unlink(p)); }
uint32_t plat_content_unused(const uint8_t id[16], bool *unused) {
    char p[96]; plat_dir *d; static plat_dirent e; static uint8_t b[0x20000];
    CALL("unused");
    *unused = true;
    snprintf(p, sizeof p, ROOT "/%d/meta", g_st);
    int x = plat_opendir(p, &d);
    if (x) return rc_(x);
    while (plat_readdir(d, &e) == 1) {
        plat_file *f; uint64_t n; char q[1024];
        snprintf(q, sizeof q, "%s/%s", p, e.name);
        if (plat_open_read(q, &f, &n)) continue;
        if (n <= sizeof b && !plat_read(f, 0, b, (size_t)n)) for (size_t i = 8; i + 16 <= n; i += 8) if (!memcmp(b + i, id, 16)) *unused = false;
        plat_close(f, false);
    }
    plat_closedir(d);
    return 0;
}
static uint32_t slurp(const char *p, void *out, size_t cap, size_t *len) {
    plat_file *f; uint64_t n; int e = plat_open_read(p, &f, &n);
    if (e) return rc_(e);
    e = n > cap ? E2BIG : plat_read(f, 0, out, (size_t)n);
    plat_close(f, false);
    *len = (size_t)n;
    return rc_(e);
}
static uint32_t spit(const char *p, const void *d, size_t n) { plat_file *f; int e = plat_open_write(p, 0, &f); if (e) return rc_(e); e = plat_write(f, 0, d, n); plat_close(f, false); return rc_(e); }
uint32_t plat_content_check(const uint8_t ph[16], uint8_t attr) { (void)ph; (void)attr; CALL("check"); return 0; }
uint32_t plat_content_meta(const uint8_t ph[16], void *out, size_t cap, size_t *len) { char p[96]; CALL("cnmt"); at(p, sizeof p, "ph", ph); return slurp(p, out, cap, len); }
uint32_t plat_meta_has(const uint8_t k[16], bool *has) { char p[96]; CALL("metahas"); at(p, sizeof p, "meta", k); *has = there(p); return 0; }
uint32_t plat_meta_any(uint64_t id, bool *has) {
    char p[96], h[17]; uint8_t raw[8]; plat_dir *d; static plat_dirent e;
    CALL("metaany");
    *has = false;
    for (int i = 0; i < 8; i++) raw[i] = (uint8_t)(id >> 8 * i);
    hex_encode(raw, 8, h);
    for (int s = 4; s <= 5; s++) { snprintf(p, sizeof p, ROOT "/%d/meta", s); if (plat_opendir(p, &d)) continue; while (plat_readdir(d, &e) == 1) if (!strncmp(e.name, h, 16)) *has = true; plat_closedir(d); }
    return 0;
}
uint32_t plat_meta_set(const uint8_t k[16], const void *d, size_t n) { char p[96]; CALL("metaset"); at(p, sizeof p, "meta", k); return spit(p, d, n); }
uint32_t plat_meta_remove(const uint8_t k[16]) { char p[96]; CALL("metaremove"); at(p, sizeof p, "meta", k); return rc_(plat_unlink(p)); }
static void home(char *p, size_t cap, uint64_t app) { snprintf(p, cap, ROOT "/home/%016llx", (unsigned long long)app); }
uint32_t plat_record_list(uint64_t app, uint8_t (*out)[24], int *n) { char p[96]; size_t len = 0; CALL("list"); home(p, sizeof p, app); *n = 0; if (!there(p)) return 0; uint32_t rc = slurp(p, out, PLAT_RECORDS_MAX * 24, &len); *n = (int)(len / 24); return rc; }
uint32_t plat_record_push(uint64_t app, const uint8_t (*e)[24], int n) {
    static uint8_t now[PLAT_RECORDS_MAX + 8][24]; int have = 0; char p[96];
    CALL("push");
    uint32_t rc = plat_record_list(app, now, &have);
    for (int i = 0; !rc && i < n; i++) { int k = 0; while (k < have && memcmp(now[k], e[i], 16)) k++; memcpy(now[k], e[i], 24); if (k == have) have++; }
    home(p, sizeof p, app);
    return rc ? rc : spit(p, now, (size_t)have * 24);
}
uint32_t plat_record_delete(uint64_t app) { char p[96]; CALL("unlist"); home(p, sizeof p, app); return rc_(plat_unlink(p)); }
uint32_t plat_ticket_import(const void *t, size_t tn, const void *c, size_t cn) { (void)c; CALL("ticket"); return tn < 0x180 || !cn ? FAILED : spit(ROOT "/ticket", t, tn); }
#endif
