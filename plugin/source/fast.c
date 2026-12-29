// SPDX-License-Identifier: GPL-3.0-or-later
#include "fast.h"
#include "../fast/sw2.h"
#include "paths.h"
#include "platform.h"
#include <ctype.h>
#include <stdlib.h>
#include <string.h>

#define WELL_AFTER_MS 30000

static char g_password[65];
static const char *volatile g_state = "off";
static volatile bool g_open;

const char *nx2d_fast_state(void) { return g_state; }
bool nx2d_fast_on(void) { return g_password[0] != 0; }
bool nx2d_fast_moving(void) { return g_open && sw2_moving(); }
void nx2d_fast_let_go(void) { if (g_open) sw2_let_go(); }
bool nx2d_fast_holds(const char *path) { return g_open && sw2_holds(path); }
int nx2d_fast_port(void) {
#ifndef __SWITCH__
    const char *p = getenv("FAST_PORT");
    if (p) return atoi(p);
#endif
    return FAST_PORT;
}
void nx2d_fast_refused(const char *why) { nx2d_log("no fast transfers: %s", why); g_password[0] = '\0'; g_state = "failed"; }

// On unless the user turned it off, which leaves the password in FAST_FILE ".off".
static void first_password(void) {
    static const char set[] = "abcdefghjkmnpqrstuvwxyz23456789"; // without those that look alike
    char p[12];
    int type;
    plat_file *f;
    if (plat_stat(FAST_FILE, &type, NULL) || type != PLAT_MISSING || plat_stat(FAST_FILE ".off", &type, NULL) || type != PLAT_MISSING) return;
    for (size_t i = 0; i < sizeof p;) {
        uint8_t r;
        plat_random(&r, 1);
        if (r < 8 * (sizeof set - 1)) p[i++] = set[r % (sizeof set - 1)];
    }
    if (plat_open_write(FAST_FILE, 0, &f)) return;
    int e = plat_write(f, 0, p, sizeof p), e2 = plat_close(f, true);
    if (e || e2) plat_unlink(FAST_FILE);
    else nx2d_log("faster transfers have a password now");
}

bool nx2d_fast_wanted(void) {
    plat_file *f;
    uint64_t size;
    int type;
    char t[66] = "";
    g_password[0] = '\0';
    g_state = "off";
    first_password();
    if (plat_stat(FAST_FILE, &type, NULL) || type != PLAT_FILE || plat_open_read(FAST_FILE, &f, &size)) return false;
    bool ok = size >= 8 && size < sizeof t && !plat_read(f, 0, t, (size_t)size);
    plat_close(f, false);
    size_t n = strcspn(t, "\r\n");
    t[n] = '\0';
    for (size_t i = 0; i < n; i++) ok = ok && isalnum((unsigned char)t[i]);
    if (!ok || n < 8 || n >= sizeof g_password) { nx2d_fast_refused("its password in " FAST_FILE " cannot be used"); return false; }
    // The last run with it did not get far. It stays off until the user turns it on again.
    if (plat_stat(FAST_MARK, &type, NULL) || type != PLAT_MISSING) { nx2d_fast_refused("the helper ended soon after they were started"); return false; }
    memcpy(g_password, t, n + 1);
    g_state = "starting";
    return true;
}

bool nx2d_fast_mark(void) { plat_file *f; return !plat_open_write(FAST_MARK, 0, &f) && !plat_close(f, true); }
void nx2d_fast_unmark(void) { plat_unlink(FAST_MARK); }
void nx2d_fast_serve(volatile bool *quit) {
    if (!nx2d_fast_mark()) { nx2d_fast_refused("the SD card cannot be written"); return; }
    const char *root = plat_stdio_open();
    if (!root || !sw2_open(root, g_password, nx2d_fast_port())) {
        if (root) plat_stdio_close();
        plat_unlink(FAST_MARK);
        nx2d_fast_refused("SW2Transfer did not start");
        return;
    }
    g_open = true;
    uint64_t began = plat_now_ms();
    bool well = false;
    while (!*quit && !sw2_ended()) {
        sw2_tick();
        g_state = sw2_serving() ? "on" : "waiting";
        if (!well && plat_now_ms() - began >= WELL_AFTER_MS) { well = true; plat_unlink(FAST_MARK); }
        plat_sleep_ms(250);
    }
    g_state = "off";
    g_open = false;
    sw2_close();
    plat_stdio_close();
    if (!well) plat_unlink(FAST_MARK);
    nx2d_log("fast transfers ended");
}
