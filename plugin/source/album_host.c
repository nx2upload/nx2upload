// SPDX-License-Identifier: GPL-3.0-or-later
// A stand-in album for the host build: a screenshot in the console and two on the card, until they are deleted.
// A test can add a clip in the console: /.clip.mp4 in its folder.
#ifndef __SWITCH__
#include "platform.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static const struct { const char *id, *t, *card; } SHOT[] = {
    {"0000000000000000e907060c0d0e0f00000000000000000000", "2026010203040500", "false"},
    {"0000000000000000e907060c0d0e0f01000000000000000001", "2026010203040600", "true"},
    {"0000000000000000e907060c0d0e0f01000000000000000002", "2026010203040700", "true"}};
static bool g_gone[3];
#define CLIP "0000000000000000e907060c0d0e0f00010000000000000003"
static bool clip(plat_file **f, uint64_t *size) { return !plat_open_read("/.clip.mp4", f, size); }
uint32_t plat_album_list(char **json) {
    size_t n = 0;
    char *s = malloc(1024);
    if (!s) return 1;
    s[n++] = '[';
    for (int i = 0; i < 3; i++) if (!g_gone[i]) n += (size_t)snprintf(s + n, 1024 - n, "%s{\"id\":\"%s\",\"app\":\"0100000000010000\",\"t\":\"%s\",\"video\":false,\"size\":4,\"card\":%s}", n > 1 ? "," : "", SHOT[i].id, SHOT[i].t, SHOT[i].card);
    plat_file *f;
    uint64_t size;
    if (clip(&f, &size)) {
        plat_close(f, false);
        n += (size_t)snprintf(s + n, 1024 - n, "%s{\"id\":\"" CLIP "\",\"app\":\"0100000000010000\",\"t\":\"2026010203040800\",\"video\":true,\"size\":%llu,\"card\":false}", n > 1 ? "," : "", (unsigned long long)size);
    }
    s[n++] = ']';
    s[n] = 0;
    *json = s;
    return 0;
}
uint32_t plat_album_delete(const char *id) {
    for (int i = 0; i < 3; i++) if (!g_gone[i] && !strcmp(id, SHOT[i].id)) { g_gone[i] = true; return 0; }
    return 2;
}
uint32_t plat_album_read(const char *id, uint64_t off, uint64_t want, void **out, size_t *n, uint64_t *total) {
    if (!strcmp(id, CLIP)) { // as strict as the console about blocks
        plat_file *f;
        if (off % 0x40000 || !want || want > 16 * 0x40000 || !clip(&f, total)) return 2;
        size_t len = off < *total ? (size_t)(*total - off < want ? *total - off : want) : 0;
        uint8_t *b = malloc(len + 1);
        int bad = !b || plat_read(f, off, b, len);
        plat_close(f, false);
        if (bad) { free(b); return 2; }
        *n = len;
        *out = b;
        return 0;
    }
    if (g_gone[0] || strcmp(id, SHOT[0].id)) return 2;
    uint8_t *b = malloc(4); if (!b) return 1;
    b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[3] = 0xd9; *out = b; *n = 4; *total = 4; return 0;
}
#endif
