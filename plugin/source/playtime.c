#include "playtime.h"
#include "platform.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PLAYING  NX2D_CONFIG_DIR "/playing.txt"   // the pending nx2-flow launch: "<ID> <unix time>"
#define PLAYTIME NX2D_CONFIG_DIR "/playtime.txt"  // counted seconds, one line per title: "<ID> <seconds>"
#define PLAYED   NX2D_CONFIG_DIR "/played.txt"     // Companion's launch log: "<ID> <unix time>"
#define A_GAME   0x0100000000010000ull             // the lowest id that is a game, not a system title

static uint64_t g_app;       // the title being timed, 0 when none
static uint64_t g_start_ms;  // when its nx2-flow session began, by the monotonic clock

// Read a small text file into a malloc'd, NUL-terminated buffer. NULL when it is missing or too big.
static char *slurp_plat(const char *path) {
    plat_file *f;
    uint64_t size;
    if (plat_open_read(path, &f, &size)) return NULL;
    char *b = NULL;
    if (size < (1u << 20) && (b = malloc((size_t)size + 1))) {
        if (size && plat_read(f, 0, b, (size_t)size)) { free(b); b = NULL; }
        else b[size] = '\0';
    }
    plat_close(f, false);
    return b;
}

// The number paired with this title in a "<hexID> <number>\n" list, or 0.
static uint64_t value_for(const char *text, uint64_t app) {
    for (const char *l = text; l && *l;) {
        const char *sp = strchr(l, ' '), *nl = strchr(l, '\n');
        if (sp && (!nl || sp < nl) && strtoull(l, NULL, 16) == app) return strtoull(sp + 1, NULL, 10);
        l = nl ? nl + 1 : NULL;
    }
    return 0;
}

// Add to this title's counted seconds, keeping every other title's line as it was.
static void add_seconds(uint64_t app, uint64_t secs) {
    char *b = slurp_plat(PLAYTIME);
    uint64_t total = value_for(b ? b : "", app) + secs;
    plat_file *f;
    if (!plat_open_write(PLAYTIME, 0, &f)) {
        char line[48];
        int n = snprintf(line, sizeof line, "%016llX %llu\n", (unsigned long long)app, (unsigned long long)total);
        uint64_t off = 0;
        if (n > 0 && !plat_write(f, off, line, (size_t)n)) off += (uint64_t)n;
        for (char *l = b; l && *l;) {
            char *nl = strchr(l, '\n');
            size_t len = nl ? (size_t)(nl - l) + 1 : strlen(l);
            if (strtoull(l, NULL, 16) != app && !plat_write(f, off, l, len)) off += len;
            l = nl ? nl + 1 : NULL;
        }
        plat_close(f, true);
    }
    free(b);
}

void playtime_tick(void) {
    uint64_t fg = plat_running_app();
    if (g_app) {
        if (fg == g_app) return; // still playing
        uint64_t ms = plat_now_ms();
        if (ms > g_start_ms) add_seconds(g_app, (ms - g_start_ms) / 1000);
        plat_unlink(PLAYING);
        g_app = 0;
    }
    if (!g_app && fg >= A_GAME) {
        char *b = slurp_plat(PLAYING);
        uint64_t pending = b ? strtoull(b, NULL, 16) : 0;
        free(b);
        if (pending == fg) { g_app = fg; g_start_ms = plat_now_ms(); } // only a session nx2-flow began
    }
}

uint64_t playtime_seconds(uint64_t app) {
    char *b = slurp_plat(PLAYTIME);
    uint64_t secs = value_for(b ? b : "", app);
    free(b);
    if (g_app == app) { uint64_t ms = plat_now_ms(); if (ms > g_start_ms) secs += (ms - g_start_ms) / 1000; }
    return secs;
}

int64_t playtime_last(uint64_t app) {
    char *b = slurp_plat(PLAYED);
    int64_t t = (int64_t)value_for(b ? b : "", app);
    free(b);
    return t;
}
