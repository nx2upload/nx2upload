// SPDX-License-Identifier: GPL-3.0-or-later
// Stands in for the console's games in tests: /.games in the test folder has the JSON list.
#ifndef __SWITCH__
#include "platform.h"
#include "platform_host.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
bool plat_host_hit(const char *env, const char *call);

static char *text(void) {
    plat_file *f;
    uint64_t n;
    if (plat_open_read("/.games", &f, &n)) return strdup("[]");
    char *s = calloc(1, (size_t)n + 1);
    if (plat_read(f, 0, s, (size_t)n)) s[0] = '\0';
    plat_close(f, false);
    return s;
}
uint32_t plat_games_list(char **json) { if (plat_host_hit("NX2D_FAIL", "games")) return 0x2ee05; *json = text(); return 0; }
uint32_t plat_game_delete(uint64_t app) {
    char id[32], *s = text();
    if (plat_host_hit("NX2D_FAIL", "gamedelete")) { free(s); return 0x2ee05; }
    snprintf(id, sizeof id, "{\"id\":\"%016llx\"", (unsigned long long)app);
    char *a = strstr(s, id), *b = a ? strchr(a, '}') : NULL;
    if (!b) { free(s); return 0x2ee05; }
    b += b[1] == ',' ? 2 : 1;
    if (*b == ']' && a[-1] == ',') a--;
    memmove(a, b, strlen(b) + 1);
    plat_file *f;
    plat_unlink("/.games");
    if (!plat_open_write("/.games", 0, &f)) { plat_write(f, 0, s, strlen(s)); plat_close(f, true); }
    free(s);
    return 0;
}
#endif
