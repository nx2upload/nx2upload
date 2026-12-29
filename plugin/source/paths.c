// SPDX-License-Identifier: GPL-3.0-or-later
// Which paths may be read, changed and deleted. Every way into the helper uses these checks.
#include "paths.h"
#include "platform.h"
#include <string.h>
#include <strings.h>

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

static bool under(const char *path, const char *dir) {
    size_t n = strlen(dir);
    return strncasecmp(path, dir, n) == 0 && (path[n] == '\0' || path[n] == '/');
}

// Changes inside /Nintendo would damage the console's own encrypted content.
bool writable(const char *path) { return strcmp(path, "/") != 0 && !under(path, "/Nintendo"); }

// Folders that must not disappear in one command.
bool removable(const char *path) {
    static const char *const keep[] = {"/kaihen", "/kaihen/bin", "/kaihen/plugins", "/switch", "/config", NX2D_CONFIG_DIR};
    if (!writable(path)) return false;
    for (size_t i = 0; i < sizeof keep / sizeof *keep; i++)
        if (strcasecmp(path, keep[i]) == 0) return false;
    return true;
}

// Read by the helper only.
bool is_secret(const char *path) { return strcasecmp(path, TOKEN_FILE) == 0 || strcasecmp(path, SSH_HOST_KEY) == 0 || strncasecmp(path, FAST_KEYS, sizeof FAST_KEYS - 1) == 0; }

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
