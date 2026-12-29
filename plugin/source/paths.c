// SPDX-License-Identifier: GPL-3.0-or-later
// Which paths may be read, changed and deleted. Every way into the helper uses these checks.
#include "paths.h"
#include "platform.h"
#include <stdio.h>
#include <string.h>
#include <strings.h>

bool g_plat_old_home;
const char *g_moved;

static bool under(const char *path, const char *dir) {
    size_t n = strlen(dir);
    return strncasecmp(path, dir, n) == 0 && (path[n] == '\0' || path[n] == '/');
}
static void swap_start(const char *path, const char *from, const char *to, char *out, size_t cap) {
    bool in = under(path, from);
    snprintf(out, cap, "%s%s", in ? to : "", in ? path + strlen(from) : path);
}
const char *plat_place(const char *path, char *out, size_t cap) {
    swap_start(path, g_plat_old_home ? NX2D_CONFIG_DIR : "/\n", NX2D_OLD_DIR, out, cap);
    return out;
}
static int kind(const char *path) { int t; return plat_stat(path, &t, NULL) ? -1 : t; }
// The helper's files were in /config, and exported logs at the top of the card. One rename moves the
// folder as a whole, so it is never half there. While a file in it is open, it stays until the next start.
void nx2d_move_home(void) {
    if (kind(NX2D_CONFIG_DIR) == PLAT_MISSING && kind(NX2D_OLD_DIR) == PLAT_DIR) {
        int e = -1;
        // Turned off, or the last run ended early: this start does nothing.
        bool skip = kind(NX2D_OLD_DIR "/disable") != PLAT_MISSING || kind(NX2D_OLD_DIR "/starting") != PLAT_MISSING;
        if (!skip && !make_dirs(NX2D_HOME, false))
            for (int i = 0; i < 20 && (e = plat_rename(NX2D_OLD_DIR, NX2D_CONFIG_DIR)); i++) plat_sleep_ms(100);
        g_plat_old_home = e != 0;
        g_moved = e ? "the folder in /config could not be moved yet, and is used as it is" : "moved the folder in /config to " NX2D_CONFIG_DIR;
        if (skip) return;
    }
    if (kind("/nx2upload" "-logs") == PLAT_DIR && kind(NX2D_HOME "/logs") == PLAT_MISSING && !make_dirs(NX2D_HOME, false)) plat_rename("/nx2upload" "-logs", NX2D_HOME "/logs");
    // Test versions of 0.1.3 made this one by mistake.
    if (kind("/the helper's log") == PLAT_FILE && kind(NX2D_HOME "/logs/sw2transfer.log") == PLAT_MISSING && !make_dirs(NX2D_HOME "/logs", false)) plat_rename("/the helper's log", NX2D_HOME "/logs/sw2transfer.log");
}

// Accepts an absolute SD path in plain form only. "." and "..", "//", ':' and '\' are
// refused rather than resolved, so that the checks below see the path FS will use.
bool sd_path(const char *in, char out[PATH_CAP]) {
    size_t n = strlen(in);
    if (in[0] != '/' || n >= PATH_CAP) return false;
    if (n > 1 && in[n - 1] == '/') n--;
    memcpy(out, in, n);
    out[n] = '\0';
    if (n == 1) return true;
    for (const char *s = out; *s; ) {
        s++; // the slash
        size_t k = strcspn(s, "/");
        if (k == 0 || (k == 1 && s[0] == '.') || (k == 2 && s[0] == '.' && s[1] == '.')) return false;
        // FAT drops trailing dots and spaces: "/Nintendo." would be another name for /Nintendo.
        if (s[k - 1] == '.' || s[k - 1] == ' ') return false;
        s += k;
    }
    for (const char *s = out; *s; s++)
        if ((unsigned char)*s < 0x20 || strchr(":\\*?\"<>|", *s)) return false;
    return true;
}

// Changes inside /Nintendo would damage the console's own encrypted content.
bool writable(const char *path) { return strcmp(path, "/") != 0 && !under(path, "/Nintendo"); }

// Folders that must not disappear in one command.
bool removable(const char *path) {
    static const char *const keep[] = {"/kaihen", "/kaihen/bin", "/kaihen/plugins", "/switch", "/config", NX2D_OLD_DIR, NX2D_HOME, NX2D_CONFIG_DIR};
    if (!writable(path)) return false;
    for (size_t i = 0; i < sizeof keep / sizeof *keep; i++)
        if (strcasecmp(path, keep[i]) == 0) return false;
    return true;
}

// Read by the helper only.
bool is_secret(const char *at) {
    char path[PATH_CAP];
    swap_start(at, NX2D_OLD_DIR, NX2D_CONFIG_DIR, path, sizeof path); // under the old name as well
    return strcasecmp(path, TOKEN_FILE) == 0 || strcasecmp(path, SSH_HOST_KEY) == 0 || strncasecmp(path, FAST_KEYS, sizeof FAST_KEYS - 1) == 0;
}

int make_dirs(const char *path, bool parents_only) {
    char t[PATH_CAP];
    strcpy(t, path);
    for (char *s = t + 1; *s; s++) {
        if (*s != '/') continue;
        *s = '\0';
        int e = plat_mkdir(t);
        if (e) return e;
        *s = '/';
    }
    return parents_only || !t[1] ? 0 : plat_mkdir(t);
}
