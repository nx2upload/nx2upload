// SPDX-License-Identifier: GPL-3.0-or-later
// The nx2upload app on the console: pages, what their rows do, and how they look.
#include "jpeg.h"
#include "app.h"
#include "store.h"
#include "updates.h"
#include "../source/crypto.h"
#include "gfx.h"
#include "saves.h"
#include "usb.h"
#include <ctype.h>
#include <stdarg.h>
#include <time.h>
#include <dirent.h>
#include <pthread.h>
#include <errno.h>
#include <stdio.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <unistd.h>

#include "logo.h"
#include "covers.h"
#include "icons.h"

#define HELPER "nx2upload"
#define CONFIG "/switch/nx2upload/data"
#define PLUGINS "/kaihen/plugins"
// The colours of the desktop app. ON: text on ACCENT.
enum { C_BG, C_SIDE, C_CARD, C_LIT, C_LINE, C_INK, C_DIM, C_ACCENT, C_ACCENT_INK, C_ON, C_GOOD, C_WARN, C_BAD, COLORS };
static const uint32_t THEMES[2][COLORS] = {
    {RGB(22, 24, 28), RGB(16, 18, 20), RGB(32, 35, 39), RGB(59, 36, 32), RGB(50, 54, 60), RGB(233, 236, 239), RGB(156, 163, 171),
     RGB(191, 70, 50), RGB(240, 144, 124), RGB(233, 236, 239), RGB(134, 209, 143), RGB(226, 178, 86), RGB(255, 143, 171)},
    {RGB(244, 245, 246), RGB(236, 238, 240), RGB(255, 255, 255), RGB(246, 227, 223), RGB(217, 220, 223), RGB(27, 30, 33), RGB(93, 101, 109),
     RGB(191, 70, 50), RGB(166, 58, 40), RGB(255, 255, 255), RGB(28, 110, 58), RGB(133, 83, 0), RGB(168, 18, 63)},
};
static int g_light; // 1: the colours are the light ones
static int g_theme; // 0: the console's theme, 1: light, 2: dark
#define BG THEMES[g_light][C_BG]
#define SIDE THEMES[g_light][C_SIDE]
#define CARD THEMES[g_light][C_CARD]
#define LIT THEMES[g_light][C_LIT]
#define LINE THEMES[g_light][C_LINE]
#define INK THEMES[g_light][C_INK]
#define DIM THEMES[g_light][C_DIM]
#define ACCENT THEMES[g_light][C_ACCENT]
#define ACCENT_INK THEMES[g_light][C_ACCENT_INK] // the same as text
#define ON THEMES[g_light][C_ON]
#define GOOD THEMES[g_light][C_GOOD]
#define WARN THEMES[g_light][C_WARN]
#define BAD THEMES[g_light][C_BAD]

enum { P_HOME, P_GAMES, P_APPS, P_STORE, P_PLUGINS, P_LOG, PAGES }; // the icons in icons.h have the same order
enum { I_PLAY = PAGES, I_TRASH, I_INFO, I_DOWNLOAD, I_UPDATE, I_CLOCK, I_LIST }; // and then the buttons
static const char *const TITLES[PAGES] = {"Home", "Games", "Apps", "Store", "kaiHEN", "Log"};
enum { R_HELPER = 1, R_AUTO, R_RELOAD, R_APP, R_PLUGIN, R_GAME, R_OVERLAY, R_TRASHED, R_INSTALL, R_SAVE, R_STORE, R_THEME };
typedef struct { int what, sw, act; char title[128], text[200], path[512], button[16]; uint32_t tone; char ver[17]; uint64_t size, id; int64_t when, made, played; uint8_t *icon; bool looked; } row; // sw: -1 none, 0 off, 1 on
#define ROWS_MAX 1024
static row g_rows[ROWS_MAX];
static bool g_tapped; // the last thing that was done was a tap
static bool g_unseen; // a finger moved the list: no row is marked until a button is pressed or something is tapped
static int g_count, g_page, g_sel[PAGES], g_top[PAGES], g_focus; // g_focus 1: the page list has the cursor
enum { A_LIST, A_TRASH }; // the Apps page also shows what is in the trash
static int g_ctl = -1; // the chosen button in the selected row, -1: the first one
static int g_mode, g_sort, g_was; // g_was: the row to come back to
// The saves of one game, on the page Games (before it starts) or Saves.
static struct { bool on; uint64_t id; char title[96], path[512]; int was, top; } g_tab;
// The Store page: which apps, which kind, and the order.
enum { F_ALL, F_MINE, F_UPDATES, FILTERS };
enum { O_POPULAR, O_STARS, O_NAME, ORDERS };
static int g_filter, g_kind, g_order;
enum { G_ALL, G_GAMES, G_PARTS }; // the filters of the Games page: as many as the Store has
enum { G_NAME, G_SIZE, G_PLAYED, G_ORDERS };
static int g_games, g_games_by;
static const char *const KINDS[] = {"All categories", "Games", "Emulators", "Media", "Tools", "System", "Network", "Other"};
static int g_fresh; // updates in the store's list
// The search of Store and Apps, with a keyboard of its own: it needs nothing from the console.
static char g_find[32];
static bool g_typing, g_hop; // hop: the search stays while the filter leads to the other page
static int g_key = 14, g_scanned;
static update g_pick;
static char g_pick_from[40];
static struct { pthread_t t; bool running; volatile bool stop, done; const char *why; uint64_t at; } g_live; // the newest list, on its way
static bool g_dirty = true, g_over, g_dead, g_apps_cut;

// ---- a question, or the result of something ----
typedef struct { bool open; char title[96], text[512], b[5][24]; int count, sel, act[5]; char arg[512]; } dialog;
static dialog g_dlg;
enum { D_CLOSE, D_START, D_RESTART, D_STOP, D_AUTO, D_RELOAD, D_LAUNCH, D_PLAY, D_ASK, D_USE, D_TABLE, D_DROP, D_DROP2, D_HOME, D_HOME0, D_HOME1, D_HOME2, D_HOME3, D_DELETE, D_ONE, D_FOLDER, D_TRASH, D_GONE, D_BACK, D_INSTALL, D_LOOK, D_GET, D_GETALL, D_SHOP, D_ABOUT, D_TILE, D_TILE1, D_TILE2, D_END };

// ---- one job at a time, on a thread of its own ----
static struct { pthread_mutex_t lock; pthread_t t; bool running, done, reload, ok, dead, still; int act; uint64_t save; int web; char name[512], text[512]; uint64_t t0; uint32_t rc; } g_job = {.lock = PTHREAD_MUTEX_INITIALIZER};
#define RELOAD_LIMIT 90000
enum { WEB_LOOK = 1, WEB_GET, WEB_SHOP };

// ---- what the console says ----
static nx2d_status g_st;
static bool g_has_st, g_net, g_there, g_auto = true, g_skipped, g_off;
static int g_state = PLUG_UNKNOWN;
static char g_addr[64], g_file[600], g_ver[16];
static uint64_t g_next, g_rate_at, g_rate_done;
static uint32_t g_rate_serial;
static double g_rate;
static char *g_log;
static int g_log_lines;

static bool old_home(void) {
    char p[600];
    struct stat s;
    snprintf(p, sizeof p, "%s" CONFIG, sys_root());
    if (!stat(p, &s)) return false;
    snprintf(p, sizeof p, "%s/config/" HELPER, sys_root());
    return !stat(p, &s) && S_ISDIR(s.st_mode);
}
void home_path(char *o, size_t cap, const char *name) { snprintf(o, cap, "%s%s%s", sys_root(), old_home() ? "/config/" HELPER : CONFIG, name); }
static const char *full(const char *p) {
    static char b[1400];
    if (!strncmp(p, CONFIG, sizeof CONFIG - 1)) home_path(b, sizeof b, p + sizeof CONFIG - 1);
    else snprintf(b, sizeof b, "%s%s", sys_root(), p);
    return b;
}
static void make_home(void) {
    if (old_home()) return; // a new one beside it would hide it
    mkdir(full("/switch"), 0777);
    mkdir(full("/switch/" HELPER), 0777);
    mkdir(full(CONFIG), 0777);
}
static bool is_file(const char *p) { struct stat s; return !stat(full(p), &s) && S_ISREG(s.st_mode); }
static char *slurp(const char *p, long max, long *len) { // the end of the file, at most max bytes
    FILE *f = fopen(full(p), "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long n = ftell(f), from = n > max ? n - max : 0;
    char *b = n < 0 ? NULL : malloc((size_t)(n - from) + 1);
    if (b) {
        fseek(f, from, SEEK_SET);
        n = (long)fread(b, 1, (size_t)(n - from), f);
        b[n] = '\0';
        if (len) *len = n;
    }
    fclose(f);
    return b;
}
// The app's own log. Dates come first, as in the helper's. User names and addresses never go in.
#define APP_LOG CONFIG "/app.log"
static void stamp(char *o, size_t cap, const char *form) {
    int64_t s = 0;
    struct tm m;
    time_t t;
    if (!sys_local_time(&s) || (t = (time_t)s, !gmtime_r(&t, &m)) || !strftime(o, cap, form, &m)) snprintf(o, cap, "0000-00-00 00:00:00");
}
__attribute__((format(printf, 1, 2))) static void note(const char *fmt, ...) {
    char t[32], old[1400];
    struct stat st;
    if (g_dead) return; // after a reload this program's sessions, the SD card's too, are gone
    if (!stat(full(APP_LOG), &st) && st.st_size > 128 * 1024) {
        snprintf(old, sizeof old, "%s", full(CONFIG "/app.old.log"));
        remove(old);
        if (rename(full(APP_LOG), old)) return;
    }
    FILE *f = fopen(full(APP_LOG), "ab"); // closed after each line, so that nothing is lost
    if (!f) return;
    stamp(t, sizeof t, "%Y-%m-%d %H:%M:%S");
    char line[1200];
    va_list a;
    va_start(a, fmt);
    vsnprintf(line, sizeof line, fmt, a);
    va_end(a);
    for (char *p = line; *p; p++) if ((unsigned char)*p < 0x20) *p = ' ';
    fprintf(f, "%s %s\n", t, line);
    fclose(f);
}
static void ask(const char *title, const char *text) { memset(&g_dlg, 0, sizeof g_dlg); g_dlg.open = true; snprintf(g_dlg.title, sizeof g_dlg.title, "%s", title); snprintf(g_dlg.text, sizeof g_dlg.text, "%s", text); g_dirty = true; }
static void choice(const char *label, int act) { if (g_dlg.count < 5) { snprintf(g_dlg.b[g_dlg.count], sizeof g_dlg.b[0], "%s", label); g_dlg.act[g_dlg.count++] = act; } }
static void tell(const char *title, const char *text) { note("says: %s. %s", title, text); ask(title, text); choice(g_dead ? "Close" : "OK", g_dead ? D_END : D_CLOSE); }

// ---- whether a plugin starts with kaiHEN ----
// Up to the builds of December 2026, whose versions are dates, toolbox.json says it: "auto_start". From 1.0.0 on, an
// empty file flags/manual.flag does, and auto_start is ignored. Both are written, so the choice survives a change of
// kaiHEN, and the one that counts is read. Only auto_start changes in toolbox.json.
static bool flag_rule(void) {
    char *j = slurp("/kaihen/system.json", 65536, NULL), *p = j ? strstr(j, "\"version\"") : NULL;
    bool now = false; // the builds without this file are older
    if (p && (p = strchr(p + 9, '"'))) now = strspn(p + 1, "0123456789") != 8 || strncmp(p + 1, "20261229", 8) >= 0;
    free(j);
    return now;
}
static void flag_at(const char *name, char *o, size_t n) { snprintf(o, n, PLUGINS "/%s/flags/manual.flag", name); }
static bool flag_set(const char *name, bool on) {
    char p[320];
    flag_at(name, p, sizeof p);
    if (on) return !is_file(p) || !remove(full(p));
    if (is_file(p)) return true;
    *strrchr(p, '/') = '\0';
    mkdir(full(p), 0777);
    flag_at(name, p, sizeof p);
    FILE *f = fopen(full(p), "wb");
    return f && !fclose(f);
}
static char *auto_value(char *j) {
    char *p = j ? strstr(j, "\"auto_start\"") : NULL;
    if (!p) return NULL;
    p += 12;
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ':') p++;
    return !strncmp(p, "true", 4) || !strncmp(p, "false", 5) ? p : NULL;
}
static bool auto_get(const char *name) {
    char p[320];
    if (flag_rule()) { flag_at(name, p, sizeof p); return !is_file(p); }
    snprintf(p, sizeof p, PLUGINS "/%s/toolbox.json", name);
    char *j = slurp(p, 1024, NULL), *v = auto_value(j);
    bool on = !v || *v == 't';
    free(j);
    return on;
}
static bool toolbox_set(const char *name, bool on) {
    char p[300], tmp[320], out[1200];
    snprintf(p, sizeof p, PLUGINS "/%s/toolbox.json", name);
    snprintf(tmp, sizeof tmp, "%s.new", p);
    long n = 0;
    char *j = slurp(p, 1025, &n), *v = auto_value(j), *brace = j ? strchr(j, '{') : NULL;
    const char *w = on ? "true" : "false";
    int m;
    if (n > 1024) m = -1; // kaiHEN ignores such a file, and so its end is all that was read
    else if (v) m = snprintf(out, sizeof out, "%.*s%s%s", (int)(v - j), j, w, v + (*v == 't' ? 4 : 5));
    else if (brace) { const char *r = brace + 1 + strspn(brace + 1, " \t\r\n"); m = snprintf(out, sizeof out, "%.*s\"auto_start\": %s%s%s", (int)(brace + 1 - j), j, w, *r == '}' ? "" : ", ", r); }
    else m = snprintf(out, sizeof out, "{ \"auto_start\": %s }\n", w);
    free(j);
    if (m < 0 || m > 1024) return false; // kaiHEN's limit for this file
    FILE *f = fopen(full(tmp), "wb");
    if (!f) return false;
    bool ok = fwrite(out, 1, (size_t)m, f) == (size_t)m;
    ok = !fclose(f) && ok;
    char from[1400];
    snprintf(from, sizeof from, "%s", full(tmp));
    if (ok) { remove(full(p)); ok = !rename(from, full(p)); } // the SD card's rename replaces nothing
    else remove(from);
    return ok;
}
static bool auto_set(const char *name, bool on) { bool old = toolbox_set(name, on), now = flag_set(name, on); return flag_rule() ? now : old; }

// ---- the USB cable ----
// Its lines come from other threads; the log is written by this program's main thread only.
static struct { pthread_mutex_t lock; char line[8][200]; int count; } g_said = {.lock = PTHREAD_MUTEX_INITIALIZER};
static void usb_says(const char *t) {
    pthread_mutex_lock(&g_said.lock);
    if (g_said.count < 8) snprintf(g_said.line[g_said.count++], sizeof g_said.line[0], "%s", t);
    pthread_mutex_unlock(&g_said.lock);
}
static void usb_log(void) {
    static int was = -1;
    pthread_mutex_lock(&g_said.lock);
    for (int i = 0; i < g_said.count; i++) note("%s", g_said.line[i]);
    g_said.count = 0;
    pthread_mutex_unlock(&g_said.lock);
    if (usb_state() != was) { was = usb_state(); g_next = 0; g_dirty = true; }
}

static void load(void);
// ---- jobs ----
static void *work(void *a) {
    (void)a;
    char text[512] = "";
    bool ok, dead = false, still = false;
    uint32_t rc = 0;
    if (g_job.web) {
        const char *why = g_job.web == WEB_LOOK ? updates_look() : g_job.web == WEB_SHOP ? updates_install(&g_pick, g_pick_from) : updates_get(g_job.name);
        ok = !why;
        snprintf(text, sizeof text, "%s", why ? why : "");
    }
    else if (g_job.save) {
        const char *why = ask_helper(sys_helper_port(), g_job.act, g_job.save, g_job.act == ASK_FOLDER ? g_job.name : "");
        ok = !why;
        snprintf(text, sizeof text, "%s", why ? why : "");
    }
    else if (g_job.reload) {
        sys_usb(false, NULL); // a reload ends the services that the cable needs
        ok = sys_reload(text, sizeof text, &dead);
        if (!dead) sys_usb(true, usb_says);
    }
    else ok = (rc = sys_plugin_action(g_job.name, g_job.act, &still)) == 0;
    pthread_mutex_lock(&g_job.lock);
    if (g_job.running) { g_job.ok = ok; g_job.dead = dead; g_job.still = still; g_job.rc = rc; memcpy(g_job.text, text, sizeof text); g_job.done = true; }
    pthread_mutex_unlock(&g_job.lock);
    return NULL;
}
static void job_go(void);
static void live_end(void) { // one thing at a time on the network
    if (!g_live.running) return;
    g_live.stop = true;
    pthread_join(g_live.t, NULL);
    g_live.running = false;
    if (g_live.why) g_live.at = 0; // it starts again on the Store page
}
static void job(bool reload, const char *name, int act) {
    if (g_job.running) return;
    live_end();
    g_job.save = 0; g_job.web = 0;
    g_job.reload = reload; g_job.act = act; g_job.done = false; g_job.running = true; g_job.t0 = sys_ms();
    snprintf(g_job.name, sizeof g_job.name, "%s", name);
    job_go();
}
static void save_job(int what, uint64_t id, const char *folder) {
    if (g_job.running || !id) return;
    g_job.reload = false; g_job.web = 0; g_job.act = what; g_job.save = id; g_job.done = false; g_job.running = true; g_job.t0 = sys_ms();
    snprintf(g_job.name, sizeof g_job.name, "%s", folder);
    job_go();
}
static void web_job(int what, const char *path) {
    if (g_job.running) return;
    live_end();
    memset(&g_up_job, 0, sizeof g_up_job);
    g_job.reload = false; g_job.save = 0; g_job.act = 0; g_job.web = what; g_job.done = false; g_job.running = true; g_job.t0 = sys_ms();
    snprintf(g_job.name, sizeof g_job.name, "%s", path);
    job_go();
}
static void web_done(void) {
    char t[512] = "";
    size_t k = 0;
    int ready = 0, other = 0, blind = 0, unknown = 0;
    load();
    if (g_job.web == WEB_SHOP) {
        if (!g_job.ok) { tell(g_pick.have[0] ? "The update was not finished" : "The app was not installed", g_job.text); return; }
        char q[96];
        snprintf(q, sizeof q, "%.70s is %s", g_pick.title, g_job.name[0] ? "up to date" : "installed");
        note("%s: %s", q, g_pick.path);
        ask(q, "Open it from here, or later on the Apps page.");
        choice("Open", D_LAUNCH); choice("Close", D_CLOSE);
        g_dlg.sel = 1;
        snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", g_pick.path);
        return;
    }
    if (!g_job.ok) { tell(g_job.web == WEB_LOOK ? "Updates could not be looked up" : "The update was not finished", g_job.text); return; }
    if (g_job.web == WEB_GET) { tell("Updated", "The new version starts when you open the app the next time."); return; }
    for (int i = 0; i < g_ups; i++) {
        const update *u = &g_up[i];
        ready += u->state == UP_READY; other += u->state == UP_COMPUTER; blind += u->state == UP_UNKNOWN;
        if (u->state == UP_READY && ready < 5) k += (size_t)snprintf(t + k, sizeof t - k, "%s%.40s %.16s", ready > 1 ? ", " : "", u->title, u->tag);
    }
    for (int i = 0; i < g_count && g_page == P_APPS; i++) if (g_rows[i].what == R_APP) {
        bool known = false;
        for (int j = 0; j < g_ups; j++) known |= !strcasecmp(g_up[j].path, g_rows[i].path);
        unknown += !known;
    }
    if (ready > 4) k += (size_t)snprintf(t + k, sizeof t - k, " and %d more", ready - 4);
    if (ready) k += (size_t)snprintf(t + k, sizeof t - k, ". ");
    if (other) k += (size_t)snprintf(t + k, sizeof t - k, "%d more can be updated from nx2upload on your computer. ", other);
    if (blind) k += (size_t)snprintf(t + k, sizeof t - k, "%d could not be compared. ", blind);
    if (unknown) k += (size_t)snprintf(t + k, sizeof t - k, unknown == 1 ? "1 other app was not looked up. nx2upload on your computer may know it." : "%d other apps were not looked up. nx2upload on your computer may know them.", unknown);
    if (k >= sizeof t) k = sizeof t - 1;
    if (g_kaihen.newest[0]) k += (size_t)snprintf(t + k, sizeof t - k, "%skaiHEN %.30s is out. nx2upload on your computer can install it.", k && t[k - 1] != ' ' ? " " : "", g_kaihen.newest);
    if (k >= sizeof t) k = sizeof t - 1;
    if (!ready) { tell(other || blind || unknown || g_kaihen.newest[0] ? "Nothing to update here" : "Everything is up to date", k ? t : "GitHub has nothing newer."); return; }
    char q[60];
    snprintf(q, sizeof q, ready == 1 ? "1 update" : "%d updates", ready);
    note("says: %s. %s", q, t);
    ask(q, t);
    choice(ready == 1 ? "Update" : "Update all", D_GETALL); choice("Not now", D_CLOSE);
}
static const update *update_of(const char *path) { for (int i = 0; i < g_ups; i++) if (g_up[i].state == UP_READY && !strcasecmp(g_up[i].path, path)) return &g_up[i]; return NULL; }
static void job_go(void) {
    pthread_attr_t at;
    pthread_attr_init(&at);
    pthread_attr_setstacksize(&at, g_job.web ? 0x40000 : 0x20000);
    if (pthread_create(&g_job.t, &at, work, NULL)) { g_job.running = false; tell("It could not be started", "There is not enough memory."); }
    pthread_attr_destroy(&at);
}
static void job_check(void) {
    if (!g_job.running) return;
    g_dirty = true; // the moving dots
    pthread_mutex_lock(&g_job.lock);
    bool done = g_job.done, stuck = !done && g_job.reload && sys_ms() - g_job.t0 > RELOAD_LIMIT;
    if (done || stuck) g_job.running = false;
    pthread_mutex_unlock(&g_job.lock);
    if (stuck) { g_dead = true; tell("The reload is stuck", "kaiHEN did not finish in time. Restart the console, then start kaiHEN as you always do."); return; } // its thread ends with the program
    if (!done) return;
    pthread_join(g_job.t, NULL);
    g_dead = g_job.dead;
    g_next = 0;
    char m[1000];
    if (g_job.web) { web_done(); return; }
    if (g_job.save) {
        load();
        if (!g_job.ok) tell("The save was not changed", g_job.text);
        else tell(g_job.act == ASK_CLEAR ? "The save was deleted" : "The save is on HOME now", g_job.act == ASK_CLEAR ? "A copy is kept. Undo restore on the Saves page of nx2upload on your computer brings it back." : "The one that was there is kept. Undo restore on the Saves page of nx2upload on your computer brings it back.");
        return;
    }
    if (g_job.reload) { tell(g_job.ok ? "kaiHEN was reloaded" : "The reload did not work", g_job.text); return; }
    if (g_job.still) { snprintf(m, sizeof m, "%s was asked to close and still runs. Look again in a moment.", g_job.name); tell("Not finished yet", m); }
    else if (!g_job.ok) {
        size_t n;
        bool gone = g_job.rc == 0x202 && g_job.act != ACT_STOP; // the file system's "path not found"
        snprintf(m, sizeof m, "kaiHEN could not do this with %s (0x%x, while %s).%s", g_job.name, (unsigned)g_job.rc, sys_plugin_step(), gone ? " A file or folder that it needs is not there." : "");
        if (!gone || strcasecmp(g_job.name, HELPER) || !sys_pack(PACK_HELPER, &n)) { tell("That did not work", m); return; }
        note("says: %s", m);
        snprintf(m + strlen(m), sizeof m - strlen(m), " Installing the helper again can repair this.");
        ask("That did not work", m);
        choice("Reinstall", D_INSTALL); choice("Cancel", D_CLOSE);
    }
}

// ---- reading the console's state ----
static const char *base(const char *p) { const char *s = strrchr(p, '/'); return s ? s + 1 : p; }
static bool g_restarted; // the helper started anew, from the computer or from here
static void refresh(void) {
    static nx2d_status before;
    static uint64_t up;
    before = g_st;
    char addr[64] = "";
    g_net = sys_address(addr, sizeof addr);
    if (strcmp(addr, g_addr)) { strcpy(g_addr, addr); g_dirty = true; }
    int state = sys_plugin_state(HELPER);
    bool has = state == PLUG_RUNNING && sys_helper_status(&g_st);
    if (!has) memset(&g_st, 0, sizeof g_st);
    if (state != g_state || has != g_has_st || memcmp(&before, &g_st, sizeof g_st)) g_dirty = true;
    if (has) { g_restarted |= up && (g_st.uptime_ms < up || !g_has_st); up = g_st.uptime_ms; }
    g_state = state;
    g_has_st = has;
    if (g_st.activity) {
        char f[600];
        sys_helper_file(f, sizeof f);
        size_t n = strlen(f);
        if (n > 6 && !strcmp(f + n - 6, ".nx2up")) f[n - 6] = '\0'; // the name while it arrives
        snprintf(g_file, sizeof g_file, "%s", f);
        uint64_t now = sys_ms();
        if (g_rate_serial != g_st.serial || g_st.done < g_rate_done) { g_rate_serial = g_st.serial; g_rate = 0; g_rate_at = now; g_rate_done = g_st.done; }
        else if (now - g_rate_at >= 900) {
            double r = (double)(g_st.done - g_rate_done) * 1000 / (double)(now - g_rate_at);
            g_rate = g_rate > 0 ? g_rate * .6 + r * .4 : r;
            g_rate_at = now;
            g_rate_done = g_st.done;
        }
    }
    g_next = sys_ms() + 500;
}
static row *add(int what, int sw, const char *title, const char *text) {
    if (g_count == ROWS_MAX) return NULL;
    row *r = &g_rows[g_count++];
    memset(r, 0, sizeof *r);
    r->what = what;
    r->sw = sw;
    r->tone = DIM;
    snprintf(r->title, sizeof r->title, "%s", title);
    snprintf(r->text, sizeof r->text, "%s", text);
    return r;
}
static void home_files(void) { // read when the page opens and after each action
    g_there = is_file(PLUGINS "/" HELPER "/" HELPER ".nso") || is_file(PLUGINS "/" HELPER ".nso");
    g_auto = auto_get(HELPER);
    g_skipped = is_file(CONFIG "/skipped") || is_file(CONFIG "/starting");
    g_off = is_file(CONFIG "/disable");
    char *j = slurp(CONFIG "/helper.json", 4096, NULL), *v = j ? strstr(j, "\"version\":\"") : NULL;
    g_ver[0] = '\0';
    if (v) { snprintf(g_ver, sizeof g_ver, "%s", v + 11); g_ver[strcspn(g_ver, "\"")] = '\0'; }
    free(j);
}
#define THEME_FILE CONFIG "/theme" // "light" or "dark"; not there: the console's theme
static const char *const THEME_NAMES[] = {"", "light", "dark"};
static void theme_read(void) {
    char *t = slurp(THEME_FILE, 16, NULL);
    for (int i = 1; t && i < 3; i++) if (!strncmp(t, THEME_NAMES[i], strlen(THEME_NAMES[i]))) g_theme = i;
    free(t);
}
#define VIEW_FILE CONFIG "/view" // "grid"; not there: a list
static bool g_grid; // Games, Apps and Store as tiles
static void view_read(void) { char *t = slurp(VIEW_FILE, 16, NULL); g_grid = t && !strncmp(t, "grid", 4); free(t); }
// Follows the choice on Home, or the console's theme, also when that changes while this app is open. The rows keep the colour of their mark.
static void theme(void) {
    int now = g_theme ? g_theme == 1 : sys_light();
    if (now == g_light) return;
    for (int i = 0; i < g_count; i++) for (int c = 0; c < COLORS; c++) if (g_rows[i].tone == THEMES[g_light][c]) { g_rows[i].tone = THEMES[now][c]; break; }
    g_light = now;
    g_dirty = true;
}
static void home_rows(void) {
    char t[200];
    g_count = 0;
    row *r;
    bool up = g_state == PLUG_RUNNING;
    if (!sys_hen()) add(0, -1, "kaiHEN does not answer", "Open this app from the homebrew menu of a running kaiHEN.")->tone = WARN;
    if (!g_there) { 
        size_t n;
        if (!sys_pack(PACK_HELPER, &n)) add(0, -1, "The helper is not on the SD card", "Install it from nx2upload on your computer.")->tone = WARN;
        else if ((r = add(R_INSTALL, -1, "The helper is not on the SD card", "It lets your computer reach this console."))) { snprintf(r->button, sizeof r->button, "Install"); r->tone = WARN; }
    }
    else {
        if (up) snprintf(t, sizeof t, "Version %u.%u.%u, running", (unsigned)(g_st.version >> 16), (unsigned)(g_st.version >> 8 & 255), (unsigned)(g_st.version & 255));
        else if (g_state == PLUG_CLOSING) snprintf(t, sizeof t, "Closing");
        else if (g_off) snprintf(t, sizeof t, "Turned off by the file " CONFIG "/disable");
        else snprintf(t, sizeof t, g_skipped ? "Not running. Its last start did not finish." : "Not running");
        if (up && !g_has_st) snprintf(t, sizeof t, "Running, but it does not answer this app. It may be an older version.");
        if ((r = add(R_HELPER, -1, "Helper", t))) { if (!up) snprintf(r->button, sizeof r->button, "Start"); r->act = up; r->tone = up ? GOOD : WARN; }
        add(R_AUTO, g_auto, "Start with kaiHEN", g_auto ? "The helper starts each time kaiHEN does" : "Start it here when you need it");
    }
    if ((r = add(R_THEME, -1, "Theme", g_theme == 1 ? "Light" : g_theme ? "Dark" : "Same as Console"))) snprintf(r->button, sizeof r->button, "Change");
}
static int by_title(const void *a, const void *b) { return strcasecmp(((const row *)a)->title, ((const row *)b)->title); }

// Name, author and version of an .nro, from the data after the program (nacptool's layout).
static void add_app(const char *path) {
    uint8_t h[0x1000];
    char v[17] = "", title[128] = "", author[65] = "", t[200];
    FILE *f = fopen(full(path), "rb");
    if (!f) return;
    size_t n = fread(h, 1, sizeof h, f);
    uint32_t size = 0;
    if (n >= 0x80 && !memcmp(h + 0x10, "NRO0", 4)) memcpy(&size, h + 0x18, 4);
    if (size) {
        uint8_t a[0x38];
        uint64_t off, len;
        if (!fseek(f, (long)size, SEEK_SET) && fread(a, 1, sizeof a, f) == sizeof a && !memcmp(a, "ASET", 4)) {
            memcpy(&off, a + 0x18, 8);
            memcpy(&len, a + 0x20, 8);
            if (len >= 0x4000 && off < 0x10000000 && !fseek(f, (long)(size + off), SEEK_SET)) {
                for (int i = 0; i < 16 && !title[0]; i++) {
                    char e[0x300];
                    if (fread(e, 1, sizeof e, f) != sizeof e) break;
                    memcpy(title, e, sizeof title - 1);
                    memcpy(author, e + 0x200, sizeof author - 1);
                }
                if (!fseek(f, (long)(size + off + 0x3060), SEEK_SET) && fread(v, 1, 16, f) != 16) v[0] = '\0';
            }
        }
    }
    fclose(f);
    if (!size) return;
    bool s2 = sys_switch2_program(h, n);
    snprintf(t, sizeof t, "%s%s%s%s", s2 ? "" : "Made for Switch 1.  ", author, author[0] ? "   " : "", path);
    row *r = add(R_APP, -1, title[0] ? title : base(path), t);
    if (!r) { g_apps_cut = true; return; }
    struct stat st;
    if (!stat(full(path), &st)) { r->size = (uint64_t)st.st_size; r->when = (int64_t)st.st_mtime; }
    snprintf(r->ver, sizeof r->ver, "%s", v);
    snprintf(r->path, sizeof r->path, "%s", path);
    if (!s2) r->tone = WARN;
}
static bool ends(const char *s, const char *e) { size_t a = strlen(s), b = strlen(e); return a > b && !strcasecmp(s + a - b, e); }
static void scan(const char *dir, int depth) {
    DIR *d = opendir(full(dir));
    struct dirent *e;
    if (!d) return;
    while ((e = readdir(d))) {
        char p[512];
        struct stat s;
        if (e->d_name[0] == '.' || snprintf(p, sizeof p, "%s/%s", dir, e->d_name) >= (int)sizeof p) continue;
        if (ends(p, ".nro")) { if (strcasecmp(e->d_name, HELPER ".nro") && strcasecmp(p, LOADER) && !stat(full(p), &s) && S_ISREG(s.st_mode)) add_app(p); }
        else if (depth && strcasecmp(p, CONFIG) && !stat(full(p), &s) && S_ISDIR(s.st_mode)) scan(p, depth - 1); // not the trash
    }
    closedir(d);
}
// ---- dumps that the loader can play ----
static void size_text(uint64_t n, char *o, size_t cap);
static bool g_keys, g_compat;
static void add_game(const char *path, uint64_t size) {
    char name[128], t[200];
    bool nup = ends(path, ".nup");
    const char *b = base(path), *id = strchr(b, '['); // "Name [ID][v0].nsp"
    while (id && strspn(id + 1, "0123456789abcdefABCDEF") != 16) id = strchr(id + 1, '[');
    snprintf(name, sizeof name, "%.127s", b);
    char *cut = id ? name + (id - b < (long)sizeof name - 1 ? id - b : (long)sizeof name - 1) : strrchr(name, '.');
    if (cut) *cut = '\0';
    for (size_t n = strlen(name); n && name[n - 1] == ' ';) name[--n] = '\0';
    bool s1 = id ? !strncmp(id + 1, "01", 2) : !nup;
    const char *need = !nup && !g_keys ? "Needs your prod.keys in /switch" : s1 && !g_compat ? "Switch 1 game: needs /nx2-flow/compat" : NULL;
    const char *w = id ? strstr(id, "][v") : NULL;
    snprintf(t, sizeof t, "%s%s%.120s", need ? need : "", need ? ".  " : "", path);
    row *r = add(R_GAME, -1, name[0] ? name : b, t);
    if (!r) return;
    snprintf(r->path, sizeof r->path, "%s", path);
    if (w && strcspn(w + 3, "]") < sizeof r->ver - 1) snprintf(r->ver, sizeof r->ver, "v%.*s", (int)strcspn(w + 3, "]"), w + 3);
    snprintf(r->button, sizeof r->button, "%s", need ? "Why?" : "Play");
    if (need) { r->tone = WARN; r->act = !nup && !g_keys ? 1 : 2; }
    r->size = size;
    r->when = id ? (int64_t)strtoull(id + 1, NULL, 16) : 0;
}
// Updates and add-ons are listed too, but only the game itself can be started. Their IDs tell them apart: the game's
// ends in 000, its update's in 800. Some dumps of a game carry the update's ID in their name: without a file that has
// the game's own ID, the largest one counts as the game.
static void mark_updates(void) {
    bool part[ROWS_MAX] = {false};
    for (int i = 0; i < g_count; i++) {
        const row *a = &g_rows[i];
        uint64_t x = (uint64_t)a->when, kind = x & 0x1fff;
        if (!x || !kind) continue;
        part[i] = kind != 0x800;
        for (int j = 0; j < g_count && !part[i]; j++) {
            uint64_t y = (uint64_t)g_rows[j].when;
            if (j == i || (y & ~0x1fffull) != (x & ~0x1fffull)) continue;
            part[i] = !(y & 0x1fff) || (y == x && (g_rows[j].size > a->size || (g_rows[j].size == a->size && j < i)));
        }
    }
    for (int i = 0; i < g_count; i++) if (part[i]) {
        row *a = &g_rows[i];
        char t[200];
        snprintf(t, sizeof t, "%s.  %.120s", ((uint64_t)a->when & 0x1fff) == 0x800 ? "Update" : "Add-on", a->path);
        memcpy(a->text, t, sizeof t);
        a->tone = DIM;
        a->act = 3;
        snprintf(a->button, sizeof a->button, "Why?");
    }
}
static void scan_games(const char *dir, int depth) {
    DIR *d = opendir(full(dir[0] ? dir : "/"));
    struct dirent *e;
    if (!d) return;
    while ((e = readdir(d))) {
        char p[512];
        struct stat s;
        if (e->d_name[0] == '.' || snprintf(p, sizeof p, "%s/%s", dir, e->d_name) >= (int)sizeof p) continue;
        bool game = ends(p, ".nup") || ends(p, ".nsp") || ends(p, ".xci");
        if ((!game && !depth) || stat(full(p), &s)) continue;
        if (game && S_ISREG(s.st_mode)) add_game(p, (uint64_t)s.st_size);
        else if (depth && S_ISDIR(s.st_mode)) scan_games(p, depth - 1);
    }
    closedir(d);
}
// The loader keeps a game's save, settings and log in /nx2-flow/<title ID>.
#define OVERLAY CONFIG "/overlay"
static uint64_t id_of(const char *path) { // 0: the file's name has none
    const char *p = strchr(base(path), '[');
    while (p && !(strspn(p + 1, "0123456789abcdefABCDEF") == 16 && p[17] == ']')) p = strchr(p + 1, '[');
    return p ? strtoull(p + 1, NULL, 16) & ~0x1fffull : 0; // the game's, also in the name of an update
}
static void folder_of(uint64_t id, const char *what, char *o, size_t n) { snprintf(o, n, "%s/nx2-flow/%016llx%s", sys_root(), (unsigned long long)id, what); }
// Is there a file in it, at any depth? Games leave empty folders, and the console empty saves: those are no save.
static bool has_files_in(const char *dir, int depth) {
    DIR *d = opendir(dir);
    struct dirent *e;
    bool any = false;
    while (d && !any && (e = readdir(d))) {
        char p[900];
        struct stat s;
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
        if ((size_t)snprintf(p, sizeof p, "%s/%s", dir, e->d_name) >= sizeof p || stat(p, &s)) continue;
        any = S_ISDIR(s.st_mode) ? depth > 0 && has_files_in(p, depth - 1) : S_ISREG(s.st_mode);
    }
    if (d) closedir(d);
    return any;
}
static bool has_files(const char *dir) { return has_files_in(dir, 17); }
static bool clear_tree(const char *dir, int depth) { // the app's own unfinished save.new, and what the user deletes for good
    struct stat s;
    if (stat(dir, &s)) return true;
    DIR *d = opendir(dir);
    struct dirent *e;
    bool ok = d && depth;
    while (ok && (e = readdir(d))) {
        char p[900];
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
        ok = snprintf(p, sizeof p, "%s/%s", dir, e->d_name) < (int)sizeof p && !stat(p, &s) && (S_ISDIR(s.st_mode) ? clear_tree(p, depth - 1) : !remove(p));
        if (ok) rewinddir(d);
    }
    if (d) closedir(d);
    return ok && !rmdir(dir);
}
static bool copy_file(const char *from, const char *to) { // and reads the copy back
    size_t cap = 1 << 18, n, m;
    char *b = malloc(cap * 2);
    FILE *in = fopen(from, "rb"), *out = b && in ? fopen(to, "wb") : NULL;
    bool ok = out != NULL;
    while (ok && (n = fread(b, 1, cap, in))) ok = fwrite(b, 1, n, out) == n;
    if (in) ok = ok && !ferror(in);
    if (out) ok = !fclose(out) && ok;
    out = ok ? fopen(to, "rb") : NULL;
    ok = ok && out && !fseek(in, 0, SEEK_SET);
    while (ok) {
        n = fread(b, 1, cap, in);
        m = fread(b + cap, 1, cap, out);
        ok = n == m && !memcmp(b, b + cap, n);
        if (!n) { ok = ok && !ferror(in) && !ferror(out); break; }
    }
    if (out) fclose(out);
    if (in) fclose(in);
    free(b);
    return ok;
}
static bool copy_tree(const char *from, const char *to, int depth) {
    if (!depth || mkdir(to, 0777)) return false;
    char dir[900];
    snprintf(dir, sizeof dir, "%s/", from); // "nx2save:" alone is not a folder
    DIR *d = opendir(dir);
    struct dirent *e;
    bool ok = d != NULL;
    while (ok && (e = readdir(d))) {
        char a[900], b[900];
        struct stat s;
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
        ok = snprintf(a, sizeof a, "%s/%s", from, e->d_name) < (int)sizeof a && snprintf(b, sizeof b, "%s/%s", to, e->d_name) < (int)sizeof b && !stat(a, &s) && (S_ISDIR(s.st_mode) ? copy_tree(a, b, depth - 1) : copy_file(a, b));
    }
    if (d) closedir(d);
    return ok;
}
// The next free folder in save-backups or save-slots. Nothing in there is ever overwritten.
#define BACKUPS "/save-backups"
#define SLOTS "/save-slots" // saves that are not in use now, each a row in the table
static bool backup_name(uint64_t id, const char *in, char *o, size_t n) {
    struct stat st;
    snprintf(o, n, "%s/nx2-flow", sys_root());
    mkdir(o, 0777);
    folder_of(id, "", o, n);
    mkdir(o, 0777);
    folder_of(id, in, o, n);
    mkdir(o, 0777);
    for (int i = 1; i < 10000; i++) {
        char w[32];
        snprintf(w, sizeof w, "%s/%04d", in, i);
        folder_of(id, w, o, n);
        if (stat(o, &st)) return true;
    }
    return false;
}
// Copies the save that the loader is about to use. It counts only once the whole copy was read back.
static const char *backup_save(uint64_t id) {
    char now[600], tmp[600], to[600];
    folder_of(id, "/save", now, sizeof now);
    folder_of(id, "/save.new", tmp, sizeof tmp);
    if (!backup_name(id, BACKUPS, to, sizeof to) || !clear_tree(tmp, 17)) return "The backup folder on the SD card could not be prepared.";
    if (copy_tree(now, tmp, 17) && !rename(tmp, to)) return NULL;
    clear_tree(tmp, 17);
    return "The save could not be backed up. The SD card may be full.";
}
// Whose save it is. The loader does not know, so this app notes it beside the folder: save.who.
static void who_set(const char *dir, const char *user) {
    char p[620];
    snprintf(p, sizeof p, "%s.who", dir);
    if (!user[0]) { remove(p); return; }
    FILE *f = fopen(p, "wb");
    if (f) { fputs(user, f); fclose(f); }
}
static void who_get(const char *dir, char *o, size_t n) {
    char p[620];
    snprintf(p, sizeof p, "%s.who", dir);
    FILE *f = fopen(p, "rb");
    size_t k = f ? fread(o, 1, n - 1, f) : 0;
    if (f) fclose(f);
    o[k] = '\0';
    o[strcspn(o, "\r\n")] = '\0';
}
static bool move_save(const char *from, const char *to) { // with its note
    char a[620], b[620];
    if (rename(from, to)) return false;
    snprintf(a, sizeof a, "%s.who", from);
    snprintf(b, sizeof b, "%s.who", to);
    remove(b);
    rename(a, b);
    return true;
}
// Moves the loader's present save out of the way. It stays in the table, as one that is not in use.
static const char *set_aside(uint64_t id, char *old, size_t n) {
    char now[600];
    struct stat st;
    old[0] = '\0';
    folder_of(id, "/save", now, sizeof now);
    if (stat(now, &st)) return NULL;
    if (!has_files(now)) return clear_tree(now, 17) ? NULL : "An empty save on the SD card could not be removed.";
    if (backup_name(id, SLOTS, old, n) && move_save(now, old)) return NULL;
    old[0] = '\0';
    return "The save on the SD card could not be put aside.";
}
// Copies a save of the console to where the loader looks.
static const char *take_save(const sys_save *s) {
    char src[600], tmp[600], now[600], old[600];
    if (!backup_name(s->app, SLOTS, old, sizeof old)) return "The backup folder on the SD card could not be prepared.";
    folder_of(s->app, "/save.new", tmp, sizeof tmp);
    folder_of(s->app, "/save", now, sizeof now);
    if (!clear_tree(tmp, 17)) return "An unfinished copy on the SD card could not be removed.";
    if (sys_save_open(s, src, sizeof src)) return "The console did not open its save.";
    bool ok = copy_tree(src, tmp, 17);
    sys_save_close();
    if (!ok) { clear_tree(tmp, 17); return "The save could not be copied. The SD card may be full."; }
    if (!has_files(tmp)) { clear_tree(tmp, 17); return "The console's save is empty."; }
    const char *why = set_aside(s->app, old, sizeof old);
    if (why) { clear_tree(tmp, 17); return why; }
    if (!rename(tmp, now)) { who_set(now, s->user); return NULL; }
    if (old[0]) move_save(old, now);
    return "The copy could not be put in place.";
}
// The same with BreRun's save, which stays where it is.
static const char *copy_save(uint64_t id, const char *src) {
    char tmp[600], now[600], old[600];
    folder_of(id, "/save.new", tmp, sizeof tmp);
    folder_of(id, "/save", now, sizeof now);
    if (!backup_name(id, SLOTS, old, sizeof old)) return "The backup folder on the SD card could not be prepared.";
    if (!clear_tree(tmp, 17)) return "An unfinished copy on the SD card could not be removed.";
    if (!copy_tree(src, tmp, 17)) { clear_tree(tmp, 17); return "The save could not be copied. The SD card may be full."; }
    const char *why = set_aside(id, old, sizeof old);
    if (why) { clear_tree(tmp, 17); return why; }
    if (!rename(tmp, now)) { who_set(now, ""); return NULL; }
    if (old[0]) move_save(old, now);
    return "The copy could not be put in place.";
}
// Puts a save that was set aside back to where the loader looks.
static const char *use_slot(uint64_t id, const char *dir) {
    char now[600], old[600];
    folder_of(id, "/save", now, sizeof now);
    const char *why = set_aside(id, old, sizeof old);
    if (why) return why;
    if (move_save(dir, now)) return NULL;
    if (old[0]) move_save(old, now);
    return "The save could not be put in place.";
}
// One line of the loader's game.cfg. Every other line stays.
static bool cfg_set(uint64_t id, const char *key, const char *value) {
    char p[64], tmp[600], to[600];
    long n = 0;
    size_t k = strlen(key);
    snprintf(p, sizeof p, "/nx2-flow/%016llx/game.cfg", (unsigned long long)id);
    char *j = slurp(p, 16385, &n);
    if (n > 16384) { free(j); return false; }
    snprintf(to, sizeof to, "%s/nx2-flow", sys_root());
    mkdir(to, 0777);
    folder_of(id, "", to, sizeof to);
    mkdir(to, 0777);
    folder_of(id, "/game.cfg", to, sizeof to);
    folder_of(id, "/game.cfg.new", tmp, sizeof tmp);
    FILE *f = fopen(tmp, "wb");
    bool ok = f != NULL;
    for (char *l = j; ok && l && *l;) {
        size_t m = strcspn(l, "\n");
        if (m && (strncmp(l, key, k) || l[k] != '=')) ok = fprintf(f, "%.*s\n", (int)m, l) > 0;
        l += m + (l[m] == '\n');
    }
    ok = ok && fprintf(f, "%s=%s\n", key, value) > 0;
    if (f) ok = !fclose(f) && ok;
    free(j);
    if (!ok) { remove(tmp); return false; }
    remove(to);
    return !rename(tmp, to);
}
static void scan_all(void) {
    static const char *const DIRS[] = {"", "/games", "/nx2-flow/games", "/switch/seedswap/nsp", "/seedswap/nsp", "/switch/KaiDump/dumps"};
    for (size_t i = 0; i < sizeof DIRS / sizeof *DIRS; i++) scan_games(DIRS[i], i ? 1 : 0);
}
// ---- export ----
static bool wordy(char c) { return isalnum((unsigned char)c) || (unsigned char)c >= 0x80; }
static size_t address_at(const char *p) { // the length of an IPv4 address here, or 0
    const char *q = p;
    for (int i = 0; i < 4; i++) {
        int v = 0, d = 0;
        while (isdigit((unsigned char)*q) && d < 4) { v = v * 10 + *q++ - '0'; d++; }
        if (!d || d > 3 || v > 255 || (i < 3 && *q++ != '.')) return 0;
    }
    return isdigit((unsigned char)*q) || (*q == '.' && isdigit((unsigned char)q[1])) ? 0 : (size_t)(q - p);
}
static void write_wiped(FILE *f, const char *p, char (*users)[33], int n) {
    char last = '\n';
    while (*p) {
        size_t k = 0;
        const char *to = "";
        if (!wordy(last) && last != '.' && (k = address_at(p))) to = "<address>";
        else if (!wordy(last) && !strncmp(p, "SHA256:", 7)) { k = 7 + strspn(p + 7, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/="); to = "<key>"; }
        for (int i = 0; !k && !wordy(last) && i < n; i++) {
            size_t l = strlen(users[i]);
            if (l && !strncmp(p, users[i], l) && !wordy(p[l])) { k = l; to = "<user>"; }
        }
        if (k) { fputs(to, f); last = p[k - 1]; p += k; }
        else { last = *p; fputc(*p++, f); }
    }
}
static void export_logs(void) {
    static const char *const FILES[] = {CONFIG "/app.old.log", APP_LOG, CONFIG "/helper.old.log", CONFIG "/helper.log", "/kaihen/plugin-status.txt"};
    char users[8][33], when[32], path[128], text[400];
    int n = sys_users(users, 8);
    stamp(when, sizeof when, "%Y-%m-%d %H.%M.%S");
    if (when[0] == '0') snprintf(when, sizeof when, "%llu", (unsigned long long)sys_ms());
    snprintf(path, sizeof path, "/switch/nx2upload/logs/console %s.txt", when);
    make_home();
    mkdir(full("/switch/nx2upload/logs"), 0777);
    FILE *f = fopen(full(path), "wb");
    bool ok = f != NULL;
    if (f) {
        stamp(when, sizeof when, "%Y-%m-%d %H:%M:%S");
        fprintf(f, "%s nx2upload %s, exported on the console. kaiHEN %s, helper %s.\n", when, sys_version(), sys_hen() ? "answers" : "does not answer", g_state == PLUG_RUNNING ? "runs" : "does not run");
        for (size_t i = 0; i < sizeof FILES / sizeof *FILES; i++) {
            char *b = slurp(FILES[i], 300 * 1024, NULL);
            fprintf(f, "\n==== %s%s\n", FILES[i], b ? "" : " (none)");
            if (b) write_wiped(f, b, users, n);
            free(b);
        }
        ok = !ferror(f);
        ok = !fclose(f) && ok;
        if (!ok) remove(full(path));
    }
    if (ok) snprintf(text, sizeof text, "Saved on the SD card as\n%s\nUser names and network addresses are taken out. Names of games and files are in it.", path);
    tell(ok ? "Logs exported" : "The logs were not exported", ok ? text : "The file could not be written. The SD card may be full.");
}
// ---- the saves of a game, in a table ----
#define CIV7 0x0100C3601518C000ull // its save starts kaiHEN: it is never changed
typedef struct { uint64_t size; int64_t made, saved; int files; } tree;
static void measure(const char *dir, int depth, tree *t) {
    DIR *d = opendir(dir);
    struct dirent *e;
    while (d && (e = readdir(d))) {
        char p[900];
        struct stat s;
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..") || snprintf(p, sizeof p, "%s/%s", dir, e->d_name) >= (int)sizeof p || stat(p, &s)) continue;
        if (S_ISDIR(s.st_mode)) { if (depth) measure(p, depth - 1, t); continue; }
        int64_t made = s.st_ctime && s.st_ctime < s.st_mtime ? (int64_t)s.st_ctime : (int64_t)s.st_mtime;
        if (!t->files++ || made < t->made) t->made = made;
        if ((int64_t)s.st_mtime > t->saved) t->saved = (int64_t)s.st_mtime;
        t->size += (uint64_t)s.st_size;
    }
    if (d) closedir(d);
}
// "28 Dec 21:40" where the console is, or "28 Dec 2025"
static void day(int64_t t, bool clock, char *o, size_t n) {
    int64_t here = 0;
    struct tm m, now;
    snprintf(o, n, "-");
    if (t < 1000000000) return;
    time_t utc = time(NULL), x = (time_t)t, y = utc;
    if (sys_local_time(&here)) { x += (time_t)((here - (int64_t)utc + (here > (int64_t)utc ? 450 : -450)) / 900 * 900); y = (time_t)here; }
    if (!gmtime_r(&x, &m) || !gmtime_r(&y, &now)) return;
    strftime(o, n, !clock || m.tm_year != now.tm_year ? "%d %b %Y" : "%d %b %H:%M", &m);
}
static const char *const BRERUN[] = {"/switch/nx2-brerun/contents", "/iz2s/modules/nx2-brerun/contents"};
static void key_dir(const char *key, char *o, size_t n) { // key: "/save", "/save-slots/0001", or "brerun:0:1" for BreRun's slot 1
    if (strncmp(key, "brerun:", 7)) folder_of(g_tab.id, key, o, n);
    else snprintf(o, n, "%s%s/%016llX/saves/direct/slot-%c", sys_root(), BRERUN[key[7] == '1'], (unsigned long long)g_tab.id, key[9]);
}
// When a game was played last: Companion notes each start, and a game that was started in another way has written its save.
#define PLAYED CONFIG "/played.txt" // lines of "0400000000030000 1791000000"
#define PLAYING CONFIG "/playing.txt" // the one game nx2-flow just started, so the helper times it
static void mark_played(void) {
    char *b = slurp(PLAYED, 256 * 1024, NULL);
    for (int i = 0; i < g_count; i++) {
        row *r = &g_rows[i];
        if (r->what != R_GAME || r->act == 3 || !r->when) continue;
        char p[700];
        tree t = {0};
        folder_of((uint64_t)r->when, "/save", p, sizeof p);
        measure(p, 6, &t);
        for (size_t k = 0; k < sizeof BRERUN / sizeof *BRERUN; k++) {
            snprintf(p, sizeof p, "%s%s/%016llX/saves/direct", sys_root(), BRERUN[k], (unsigned long long)r->when);
            measure(p, 6, &t);
        }
        r->played = t.saved;
        for (const char *l = b; l && *l; l = strchr(l, '\n') ? strchr(l, '\n') + 1 : NULL) {
            char *e;
            if (strtoull(l, &e, 16) == (uint64_t)r->when && *e == ' ' && strtoll(e, NULL, 10) > r->played) r->played = strtoll(e, NULL, 10);
        }
    }
    free(b);
}
static void note_played(uint64_t id) {
    time_t now = time(NULL);
    if (!id || now < 1000000000) return;
    char *b = slurp(PLAYED, 256 * 1024, NULL);
    make_home();
    FILE *f = fopen(full(PLAYED), "wb");
    if (f) {
        fprintf(f, "%016llX %lld\n", (unsigned long long)id, (long long)now);
        for (char *l = b; l && *l;) { // the other games stay
            char *end = strchr(l, '\n');
            if (end) *end = '\0';
            if (*l && strtoull(l, NULL, 16) != id) fprintf(f, "%s\n", l);
            l = end ? end + 1 : NULL;
        }
        fclose(f);
    }
    free(b);
    FILE *p = fopen(full(PLAYING), "wb"); // the helper reads this to time the session that just began
    if (p) { fprintf(p, "%016llX %lld\n", (unsigned long long)id, (long long)now); fclose(p); }
}
static void flow_row(const char *key, bool used) {
    char dir[600], who[64];
    tree t = {0};
    key_dir(key, dir, sizeof dir);
    measure(dir, 17, &t);
    if (!t.files) return; // games leave empty folders: those are no save
    who_get(dir, who, sizeof who);
    row *r = add(R_SAVE, -1, who[0] ? who : key[0] == 'b' ? "BreRun" : "Unknown user", "");
    if (!r) return;
    snprintf(r->path, sizeof r->path, "%s", key);
    if (key[0] == 'b' && !who[0]) snprintf(r->title, sizeof r->title, "Slot %c", key[9]);
    snprintf(r->ver, sizeof r->ver, key[0] == 'b' ? "BreRun" : "nx2-flow");
    r->size = t.size; r->made = t.made; r->when = t.saved; r->sw = -1; r->act = used;
}
static sys_save g_home[8]; // the console's own saves in the table
static int by_saved(const void *a, const void *b) { const row *x = a, *y = b; return x->when != y->when ? (x->when < y->when ? 1 : -1) : y->act - x->act; }
static void table_rows(void) {
    int unread = 0, n = sys_saves(g_tab.id, g_home, 8);
    flow_row("/save", true);
    char dir[600];
    folder_of(g_tab.id, SLOTS, dir, sizeof dir);
    DIR *d = opendir(dir);
    struct dirent *e;
    while (d && (e = readdir(d))) if (strlen(e->d_name) == 4 && strspn(e->d_name, "0123456789") == 4) { char k[40]; snprintf(k, sizeof k, SLOTS "/%.4s", e->d_name); flow_row(k, false); }
    if (d) closedir(d);
    for (int i = 0; i < 2; i++) for (int k = 1; k < 10; k++) { char w[16]; snprintf(w, sizeof w, "brerun:%d:%d", i, k); flow_row(w, false); }
    for (int i = 0; i < n; i++) { // the console also keeps an entry for a game that was only opened, or whose save was deleted
        uint32_t rc = sys_save_open(&g_home[i], dir, sizeof dir);
        bool any = !rc && has_files(dir);
        if (!rc) sys_save_close(); else unread++;
        if (!any) { note("save %d of %016llx is left out: %s (0x%x)", i + 1, (unsigned long long)g_tab.id, rc ? "it did not open" : "empty", (unsigned)rc); continue; }
        row *r = add(R_SAVE, -1, g_home[i].user, "");
        if (!r) break;
        snprintf(r->path, sizeof r->path, "home:%d", i);
        snprintf(r->ver, sizeof r->ver, "HOME");
        r->size = g_home[i].bytes; r->when = g_home[i].saved;
    }
    qsort(g_rows, (size_t)g_count, sizeof *g_rows, by_saved);
    for (int i = 0; i < g_count; i++) {
        row *r = &g_rows[i];
        char s[32];
        size_text(r->size, s, sizeof s);
        bool newest = !i && g_count > 1 && r->when;
        snprintf(r->text, sizeof r->text, "%s%s", s, r->act ? ",  last played" : newest ? ",  newest" : "");
        if (r->act || newest) r->tone = GOOD;
    }
    row *r = add(R_SAVE, -1, "Start without a save", g_count ? "The game begins anew. Your saves stay in this list." : unread ? "The console has a save that cannot be read now." : "There is no save of this game yet.");
    if (r) snprintf(r->path, sizeof r->path, "none");
}
static void table_open(uint64_t id, const char *title, const char *path) {
    g_tab.was = g_sel[g_page]; g_tab.top = g_top[g_page];
    g_tab.on = true; g_tab.id = id;
    snprintf(g_tab.title, sizeof g_tab.title, "%.95s", title);
    snprintf(g_tab.path, sizeof g_tab.path, "%s", path);
    g_sel[g_page] = g_top[g_page] = 0;
    g_ctl = -1; g_focus = 0;
    load();
}
static void table_close(void) { g_tab.on = false; g_ctl = -1; load(); g_sel[g_page] = g_tab.was < g_count ? g_tab.was : 0; g_top[g_page] = g_tab.top; }
static void ask_save(const char *path, const char *name) {
    uint64_t id = id_of(path);
    char t[96], p[512];
    snprintf(t, sizeof t, "%.95s", name);
    snprintf(p, sizeof p, "%s", path);
    if (id) { table_open(id, t, p); return; }
    ask("Play it without a save?", "The name of this file has no title ID, so its saves cannot be told apart. If the screen stays black, hold the power button.");
    choice("Play", D_PLAY); choice("Cancel", D_CLOSE);
    snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", p);
}
static void plugin_text(row *r) {
    int st = sys_plugin_state(r->path);
    r->act = st == PLUG_RUNNING;
    snprintf(r->text, sizeof r->text, "%s", st == PLUG_RUNNING ? "Running" : st == PLUG_CLOSING ? "Closing" : st == PLUG_STOPPED ? "Not running" : "State unknown");
    r->tone = r->act ? GOOD : DIM;
}
static int by_game(const void *a, const void *b) { // the game, then its updates and add-ons
    const row *x = a, *y = b;
    int c = by_title(a, b);
    return c ? c : (x->act == 3) != (y->act == 3) ? (x->act == 3) - (y->act == 3) : strcasecmp(x->path, y->path);
}
static int by_sort(const void *a, const void *b) {
    const row *x = a, *y = b;
    if (g_sort == 1 && x->size != y->size) return x->size < y->size ? 1 : -1;
    if (g_sort == 2 && x->when != y->when) return x->when < y->when ? 1 : -1;
    return by_title(a, b);
}
// The picture at the end of an .nro, small. One is read between two frames, so that the list opens at once.
#define ICON 50
#define ART 128 // in the grid
static bool grid(void);
static uint8_t *fit(uint8_t *px) { // ART to what the page shows. Takes px, may be NULL
    uint8_t *o = px && !grid() ? malloc(ICON * ICON * 4) : NULL;
    if (!o) { if (px && !grid()) { free(px); px = NULL; } return px; }
    for (int y = 0; y < ICON; y++) for (int x = 0; x < ICON; x++) {
        int x0 = x * ART / ICON, x1 = ((x + 1) * ART + ICON - 1) / ICON, y0 = y * ART / ICON, y1 = ((y + 1) * ART + ICON - 1) / ICON, n = (x1 - x0) * (y1 - y0), s[4] = {0};
        for (int j = y0; j < y1; j++) for (int i = x0; i < x1; i++) for (int c = 0; c < 4; c++) s[c] += px[(j * ART + i) * 4 + c];
        for (int c = 0; c < 4; c++) o[(y * ICON + x) * 4 + c] = (uint8_t)(s[c] / n);
    }
    free(px);
    return o;
}
static void read_icon(row *r) {
    uint8_t h[0x20], a[0x18], *b = NULL;
    uint32_t size = 0;
    uint64_t off, len;
    r->looked = true;
    FILE *f = fopen(full(r->path), "rb");
    if (!f) return;
    if (fread(h, 1, sizeof h, f) == sizeof h && !memcmp(h + 0x10, "NRO0", 4)) memcpy(&size, h + 0x18, 4);
    if (size && !fseek(f, (long)size, SEEK_SET) && fread(a, 1, sizeof a, f) == sizeof a && !memcmp(a, "ASET", 4)) {
        memcpy(&off, a + 8, 8);
        memcpy(&len, a + 16, 8);
        if (len && len <= 1 << 20 && off < 0x10000000 && (b = malloc((size_t)len)) && !fseek(f, (long)(size + off), SEEK_SET) && fread(b, 1, (size_t)len, f) == len &&
            (r->icon = malloc(ART * ART * 4)) && !jpeg_icon(b, (size_t)len, ART, r->icon)) { free(r->icon); r->icon = NULL; }
    }
    free(b);
    fclose(f);
    r->icon = fit(r->icon);
    if (r->icon) g_dirty = true;
}
// A game's icon: from the dump, else from the console. The rest show the first letter of their name.
static void game_icon(row *r) {
    uint64_t id = (uint64_t)r->when & ~0x1fffull; // the game's own ID, also for its updates
    bool nup = ends(r->path, ".nup");
    if (nup && !r->looked && !r->made) {
        FILE *f = fopen(full(r->path), "rb");
        if (f) { r->icon = fit(nup_look(f, ART, r->ver, sizeof r->ver)); fclose(f); note("%s: version %s", r->path, r->ver[0] ? r->ver : "unknown"); }
        r->made = 1; // read once
    }
    if (!r->icon && id) { r->looked = !cover_get(id, ART, g_state == PLUG_RUNNING, &r->icon); r->icon = fit(r->icon); }
    r->looked |= r->icon || !id;
    if (r->icon) g_dirty = true;
}
// ---- the trash: the same folders and records as on the computer (src/core/trash.ts), so both can put things back ----
#define TRASH CONFIG "/trash"
static bool in_switch(const char *p) { return !strncasecmp(p, "/switch/", 8) && p[8] && !strstr(p, "/../") && strcasecmp(p, "/switch/" HELPER) && strncasecmp(p, "/switch/" HELPER "/", sizeof "/switch/" HELPER "/" - 1); }
static const char *move_to_trash(const char *path) {
    static unsigned serial;
    char home[128], from[1400], to[700], p[160];
    struct stat s;
    snprintf(from, sizeof from, "%s", full(path));
    if (stat(from, &s)) return "It is no longer there.";
    long long now = (long long)time(NULL);
    if (now < 1000000000 || now > 9000000000) now = 1700000000;
    make_home();
    mkdir(full(TRASH), 0777);
    snprintf(home, sizeof home, TRASH "/%lld%03u-%06x", now, (unsigned)(sys_ms() % 1000), (unsigned)(sys_ms() * 2654435761u + serial++) & 0xffffff);
    if (mkdir(full(home), 0777)) return "The trash folder could not be made. The SD card may be full.";
    snprintf(p, sizeof p, "%s/info.json", home); // first, so that whatever happens next can be put back
    FILE *f = fopen(full(p), "wb");
    bool ok = f != NULL;
    if (f) {
        fprintf(f, "{\"at\":%lld000,\"items\":[{\"from\":\"", now);
        for (const char *c = path; *c; c++) { if (*c == '"' || *c == '\\') fputc('\\', f); fputc(*c, f); }
        if (S_ISDIR(s.st_mode)) fprintf(f, "\",\"dir\":true,\"size\":null}]}"); else fprintf(f, "\",\"dir\":false,\"size\":%llu}]}", (unsigned long long)s.st_size);
        ok = !ferror(f);
        ok = !fclose(f) && ok;
    }
    snprintf(p, sizeof p, "%s/0", home);
    ok = ok && !mkdir(full(p), 0777);
    snprintf(to, sizeof to, "%s/%.512s", p, base(path));
    if (ok && !rename(from, full(to))) return NULL;
    rmdir(full(p));
    snprintf(p, sizeof p, "%s/info.json", home);
    remove(full(p));
    rmdir(full(home));
    return "It could not be moved to the trash.";
}
// Where item n of a record came from. The record is written by this app or by the one on the computer.
static bool came_from(const char *id, int n, char *o, size_t cap) {
    char p[200];
    snprintf(p, sizeof p, TRASH "/%.40s/info.json", id);
    char *j = slurp(p, 1 << 20, NULL), *at = j;
    for (int i = 0; at && i <= n; i++) if ((at = strstr(at, "\"from\":\""))) at += 8;
    size_t k = 0;
    bool ok = at != NULL;
    for (; ok && *at && *at != '"'; at++) {
        if (*at == '\\' && (*++at != '"' && *at != '\\')) ok = false; // no such name can be on an SD card
        else if (k + 1 < cap) o[k++] = *at; else ok = false;
    }
    o[ok ? k : 0] = '\0';
    free(j);
    return ok && k;
}
static bool trash_parts(const char *path, char *id, int *n) { // ".../trash/<id>/<n>/<name>"
    return !strncmp(path, TRASH "/", sizeof TRASH) && sscanf(path + sizeof TRASH, "%20[0-9a-f-]/%d/", id, n) == 2 && strlen(id) == 20 && !strstr(path, "/../");
}
static void tidy_trash(const char *id) { // the record goes once nothing of it is left
    char p[200];
    snprintf(p, sizeof p, TRASH "/%.40s", id);
    DIR *d = opendir(full(p));
    struct dirent *e;
    bool empty = d != NULL;
    while (d && (e = readdir(d))) if (isdigit((unsigned char)e->d_name[0])) { char q[500]; snprintf(q, sizeof q, "%s/%.255s", p, e->d_name); if (rmdir(full(q))) empty = false; }
    if (d) closedir(d);
    if (!empty) return;
    snprintf(p, sizeof p, TRASH "/%.40s/info.json", id);
    remove(full(p));
    snprintf(p, sizeof p, TRASH "/%.40s", id);
    rmdir(full(p));
}
static const char *put_back(const char *path) {
    char id[24], to[512], dir[512], a[1400];
    int n = 0;
    struct stat s;
    if (!trash_parts(path, id, &n) || !came_from(id, n, to, sizeof to) || !in_switch(to)) return "There is no record of where it was.";
    if (!stat(full(to), &s)) return "Something with this name is there again.";
    snprintf(dir, sizeof dir, "%s", to);
    for (char *c = dir + 1; (c = strchr(c, '/')); c++) { *c = '\0'; mkdir(full(dir), 0777); *c = '/'; }
    snprintf(a, sizeof a, "%s", full(path));
    if (rename(a, full(to))) return "It could not be moved back.";
    tidy_trash(id);
    return NULL;
}
static const char *delete_for_good(const char *path) {
    char id[24] = "", a[1400];
    int n;
    struct stat s;
    bool trashed = trash_parts(path, id, &n);
    if (!trashed && !in_switch(path)) return "Only apps in /switch are deleted here.";
    snprintf(a, sizeof a, "%s", full(path));
    if (stat(a, &s)) return "It is no longer there.";
    if (S_ISDIR(s.st_mode) ? !clear_tree(a, 24) : remove(a) != 0) return "Not everything could be deleted.";
    if (trashed) tidy_trash(id);
    return NULL;
}
static void scan_trash(void) {
    DIR *d = opendir(full(TRASH));
    struct dirent *e;
    while (d && (e = readdir(d))) for (int n = 0; n < 64 && strlen(e->d_name) == 20; n++) {
        char p[200], from[512], q[512];
        snprintf(p, sizeof p, TRASH "/%.40s/%d", e->d_name, n);
        DIR *in = opendir(full(p));
        if (!in) { if (n) break; continue; }
        struct dirent *x;
        while ((x = readdir(in))) {
            struct stat s;
            if (!strcmp(x->d_name, ".") || !strcmp(x->d_name, "..") || !came_from(e->d_name, n, from, sizeof from) || !in_switch(from)) continue;
            if (snprintf(q, sizeof q, "%s/%s", p, x->d_name) >= (int)sizeof q || stat(full(q), &s)) continue;
            char t[200];
            snprintf(t, sizeof t, "%sFrom %.180s", S_ISDIR(s.st_mode) ? "Folder.  " : "", from);
            row *r = add(R_TRASHED, -1, x->d_name, t);
            if (!r) { g_apps_cut = true; continue; }
            snprintf(r->path, sizeof r->path, "%s", q);
            r->when = strtoll(e->d_name, NULL, 10);
        }
        closedir(in);
    }
    if (d) closedir(d);
}
static int by_age(const void *a, const void *b) { const row *x = a, *y = b; return x->when < y->when ? 1 : x->when > y->when ? -1 : by_title(a, b); }
// Does the folder hold another program or a game? Then it does not go as a whole.
static bool holds_other(const char *dir, const char *mine, int depth) {
    static const char *const KINDS[] = {".nro", ".nup", ".nsp", ".nsz", ".xci", ".xcz", ".wbfs", ".rvz", ".iso", ".gcm", ".wia", ".chd", ".cso"};
    DIR *d = opendir(full(dir));
    struct dirent *e;
    bool yes = !d;
    while (d && !yes && (e = readdir(d))) {
        char p[512];
        struct stat s;
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
        if (snprintf(p, sizeof p, "%s/%s", dir, e->d_name) >= (int)sizeof p || stat(full(p), &s)) { yes = true; break; }
        if (S_ISDIR(s.st_mode)) yes = !depth || holds_other(p, mine, depth - 1);
        else if (strcmp(p, mine)) for (size_t i = 0; i < sizeof KINDS / sizeof *KINDS; i++) yes |= ends(p, KINDS[i]);
    }
    if (d) closedir(d);
    return yes;
}
static bool own_folder(const char *path, char *o, size_t n) { // "/switch/app" for "/switch/app/app.nro"
    snprintf(o, n, "%s", path);
    char *c = strrchr(o, '/');
    if (c) *c = '\0';
    return in_switch(o) && !holds_other(o, path, 8);
}
static void ask_delete(const char *path) { // where to
    char q[96], t[512];
    snprintf(q, sizeof q, "Delete %.80s?", base(path));
    snprintf(t, sizeof t, "%.380s\nThe trash keeps it, and its space stays in use. Deleting for good cannot be undone.", path);
    ask(q, t);
    choice("Move to trash", D_TRASH); choice("Delete for good", D_GONE); choice("Cancel", D_CLOSE);
    snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", path);
}
// ---- the Store page (store.h) ----
static struct { bool held, moved, list, dialog, glide; int x, y, from; float pos, speed; uint64_t at; } g_finger; // touch, below
static int by_popular(const void *a, const void *b) { const row *x = a, *y = b; return x->size != y->size ? (x->size < y->size ? 1 : -1) : by_title(a, b); }
static void whole(char *t) { // takes away a letter that was cut at the end
    size_t n = strlen(t), k = n;
    while (k && (t[k - 1] & 0xc0) == 0x80) k--;
    if (!k || !(t[k - 1] & 0x80)) return;
    unsigned char c = (unsigned char)t[k - 1];
    if (n - k < (c >= 0xf0 ? 3u : c >= 0xe0 ? 2u : 1u)) t[k - 1] = '\0';
}
static bool holds(const char *s, const char *w) { size_t n = strlen(w); for (; *s; s++) if (!strncasecmp(s, w, n)) return true; return false; }
static bool found(const char *a, const char *b, const char *c) { // every word, anywhere
    char f[sizeof g_find], *rest = f;
    snprintf(f, sizeof f, "%s", g_find);
    for (char *w; (w = strsep(&rest, " "));) if (*w && !holds(a, w) && !holds(b, w) && !holds(c, w)) return false;
    return true;
}
static void store_card(bool keep) { // the lists, and what is on the card now
    store_load();
    scan("/switch", 1);
    for (int i = 0; i < g_count; i++) store_seen(g_rows[i].path, g_rows[i].ver);
    store_judge();
    g_fresh = 0;
    for (int i = 0; i < g_stores; i++) {
        const store_app *a = &g_store[i];
        g_fresh += a->update;
        for (int k = 0; keep && a->update && k < g_count; k++) if (!strcasecmp(g_rows[k].path, a->path)) { g_rows[k].act = 2; g_rows[k].id = (uint64_t)i; g_rows[k].made = store_waits(a->key); }
    }
    if (keep) return;
    g_count = 0;
    g_apps_cut = false;
}
static void store_rows(void) {
    g_count = 0;
    for (int i = 0; i < g_stores; i++) {
        const store_app *a = &g_store[i];
        char t[200];
        if (!found(a->title, a->author, a->about) || (g_filter == F_UPDATES && !a->update) || (g_kind && strcmp(KINDS[g_kind], a->category))) continue;
        snprintf(t, sizeof t, "%s%s%.120s", a->author, a->author[0] && a->about[0] ? ".  " : "", a->about);
        whole(t);
        for (char *c = t; *c; c++) if ((unsigned char)*c < 32) *c = ' ';
        row *r = add(R_STORE, -1, a->title, t);
        if (!r) { g_apps_cut = true; break; }
        r->id = (uint64_t)i;
        r->size = g_order == O_STARS ? a->stars : a->downloads;
        snprintf(r->ver, sizeof r->ver, "%.16s", a->version);
        snprintf(r->path, sizeof r->path, "%s", a->installed ? a->path : a->key);
        r->act = a->installed ? a->update ? 2 : 1 : 0;
        r->sw = -1;
        if (!a->installed || a->update) r->when = store_waits(a->key);
    }
    qsort(g_rows, (size_t)g_count, sizeof *g_rows, g_order == O_NAME ? by_title : by_popular);
}
static int by_app(const void *a, const void *b) { const row *x = a, *y = b; return x->sw != y->sw ? y->sw - x->sw : by_sort(a, b); }
static void apps_sift(void) { // what is not found goes behind the others, out of sight
    for (int i = 0; i < g_scanned; i++) g_rows[i].sw = found(g_rows[i].title, g_rows[i].text, "") ? -1 : -2;
    qsort(g_rows, (size_t)g_scanned, sizeof *g_rows, by_app);
    for (g_count = 0; g_count < g_scanned && g_rows[g_count].sw == -1;) g_count++;
}
static int by_shown(const void *a, const void *b) { const row *x = a, *y = b; return x->sw != y->sw ? y->sw - x->sw : g_games_by == G_PLAYED && x->played != y->played ? (x->played < y->played ? 1 : -1) : g_games_by == G_SIZE && x->size != y->size ? (x->size < y->size ? 1 : -1) : by_game(a, b); }
// The same for the games. The overlay's switch is the last row of the page: it waits behind all games while they are sorted.
static void games_sift(void) {
    static row spare;
    for (int i = 0; i < g_scanned; i++) if (g_rows[i].what == R_OVERLAY) { spare = g_rows[i]; g_rows[i] = g_rows[g_scanned]; g_rows[g_scanned] = spare; }
    for (int i = 0; i < g_scanned; i++) g_rows[i].sw = found(g_rows[i].title, g_rows[i].path, "") && (g_games == G_ALL || (g_rows[i].act == 3) == (g_games == G_PARTS)) ? -1 : -2;
    qsort(g_rows, (size_t)g_scanned, sizeof *g_rows, by_shown);
    for (g_count = 0; g_count < g_scanned && g_rows[g_count].sw == -1;) g_count++;
    if (!g_scanned || g_scanned >= ROWS_MAX) return;
    spare = g_rows[g_count]; g_rows[g_count] = g_rows[g_scanned]; g_rows[g_scanned] = spare;
    g_count++;
}
static void store_again(void) { // after a change of the filter
    if (g_page == P_GAMES) { g_sel[P_GAMES] = g_top[P_GAMES] = 0; g_ctl = -1; g_unseen = g_tapped; g_dirty = true; games_sift(); return; }
    if (g_page == P_APPS) { g_sel[P_APPS] = g_top[P_APPS] = 0; g_ctl = -1; g_unseen = g_tapped; g_dirty = true; apps_sift(); return; }
    for (int i = 0; i < ROWS_MAX; i++) { free(g_rows[i].icon); g_rows[i].icon = NULL; }
    g_sel[P_STORE] = g_top[P_STORE] = 0;
    g_ctl = -1;
    g_unseen = g_tapped;
    g_dirty = true;
    store_rows();
}
static void *live_work(void *a) { (void)a; g_live.why = store_fetch(&g_live.stop); g_live.done = true; return NULL; }
static void live_start(void) { // at most every half hour
    if (g_live.running || g_job.running || !g_net || (g_live.at && sys_ms() - g_live.at < (g_live.why ? 60000u : 1800000u))) return;
    pthread_attr_t at;
    pthread_attr_init(&at);
    pthread_attr_setstacksize(&at, 0x40000);
    g_live.stop = g_live.done = false;
    g_live.why = NULL;
    g_live.at = sys_ms();
    make_home();
    g_live.running = !pthread_create(&g_live.t, &at, live_work, NULL);
    pthread_attr_destroy(&at);
    g_dirty = true;
}
static void load(void);
static bool store_step(void) { // true: the rows are new
    static uint64_t next;
    static struct stat was[2];
    static bool known;
    if (g_live.running && g_live.done) {
        pthread_join(g_live.t, NULL);
        g_live.running = false;
        note(g_live.why ? "the store's newest list did not come: %s" : "the store's newest list is here%s", g_live.why ? g_live.why : "");
        g_dirty = true;
        if (!g_live.why && (g_page == P_STORE || (g_page == P_APPS && !g_mode))) { load(); return true; }
    }
    if ((g_page != P_STORE && (g_page != P_APPS || g_mode)) || g_dlg.open) return false;
    live_start();
    if (sys_ms() < next || g_finger.held || g_finger.glide) return false;
    next = sys_ms() + 2000;
    static const char *const FILES[2] = {CONFIG "/installed.json", CONFIG "/store.json"}; // the computer installed something, or sent a new list
    bool changed = false;
    for (int i = 0; i < 2; i++) {
        struct stat s;
        if (stat(full(FILES[i]), &s)) memset(&s, 0, sizeof s);
        if (s.st_mtime != was[i].st_mtime || s.st_size != was[i].st_size) changed = known;
        was[i] = s;
    }
    known = true;
    if (changed) load();
    return changed;
}
static const store_app *shop_at(const char *key) { for (int i = 0; i < g_stores; i++) if (!strcmp(g_store[i].key, key)) return &g_store[i]; return NULL; }
static void shop(const char *key) { // install or update; without the internet, or for an archive, the computer does it
    const store_app *a = shop_at(key);
    if (!a) return;
    if (store_waits(key)) { store_wait(key, false); load(); return; }
    if (!a->direct || !g_net) {
        make_home();
        if (!store_wait(key, true)) { tell("It could not be noted", "The SD card is full, or it cannot be written to."); return; }
        load();
        tell("Your computer installs it", !a->direct ? "This one comes as an archive or without a checksum. nx2upload on your computer installs it as soon as the console is connected to it." : "The console is offline. nx2upload on your computer installs it as soon as the console is connected to it.");
        return;
    }
    memset(&g_pick, 0, sizeof g_pick);
    snprintf(g_pick.key, sizeof g_pick.key, "%s", a->key);
    snprintf(g_pick.title, sizeof g_pick.title, "%s", a->title);
    snprintf(g_pick.path, sizeof g_pick.path, "%s", a->installed ? a->path : a->target);
    snprintf(g_pick.have, sizeof g_pick.have, "%s", a->installed ? a->have : "");
    snprintf(g_pick.tag, sizeof g_pick.tag, "%s", a->version);
    snprintf(g_pick.url, sizeof g_pick.url, "%s", a->url);
    snprintf(g_pick.sha, sizeof g_pick.sha, "%s", a->sha);
    snprintf(g_pick_from, sizeof g_pick_from, "%s", a->source);
    g_pick.size = a->size;
    make_home();
    web_job(WEB_SHOP, a->installed ? "update" : "");
}
static void shop_about(const char *key) {
    const store_app *a = shop_at(key);
    if (!a) return;
    char t[512], s[32];
    size_text(a->size, s, sizeof s);
    snprintf(t, sizeof t, "%.60s, %s%s%.30s%s%s.  %.330s", a->author, a->category, a->version[0] ? ", version " : "", a->version, a->size ? ", " : "", a->size ? s : "", a->about[0] ? a->about : "No description.");
    whole(t);
    ask(a->title, t);
    if (a->installed && !a->update) { choice("Open", D_LAUNCH); snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", a->path); }
    else { choice(store_waits(key) ? "Do not install" : a->update ? "Update" : "Install", D_SHOP); snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", key); }
    choice("Close", D_CLOSE);
    g_dlg.sel = 1;
}
static void load(void) { // the rows of a page
    for (int i = 0; i < ROWS_MAX; i++) { free(g_rows[i].icon); g_rows[i].icon = NULL; }
    g_count = 0;
    g_apps_cut = false;
    g_dirty = true;
    if (g_page == P_HOME) { home_files(); home_rows(); }
    if (g_tab.on) table_rows();
    else if (g_page == P_GAMES) {
        g_keys = is_file("/switch/prod.keys");
        g_compat = is_file("/nx2-flow/compat/compat0.nso.zst");
        covers_again();
        scan_all();
        mark_updates();
        mark_played();
        g_scanned = g_count;
        if (g_count) add(R_OVERLAY, is_file(OVERLAY), "Overlay in games", "+ and - for two seconds: speed, frame rate, CPU boost. Uses 13 MB of memory"); // always the last row
        games_sift();
    }
    if (g_page == P_APPS) {
        if (g_mode == A_TRASH) scan_trash(); else { store_card(true); g_scanned = g_count; apps_sift(); }
        if (g_mode) qsort(g_rows, (size_t)g_count, sizeof *g_rows, by_age);
    }
    if (g_page == P_STORE) { store_card(false); store_rows(); }
    if (g_page == P_PLUGINS) {
        updates_kaihen();
        DIR *d = opendir(full(PLUGINS));
        struct dirent *e;
        while (d && (e = readdir(d))) {
            char p[700];
            if (e->d_name[0] == '.' || strlen(e->d_name) > 63) continue;
            snprintf(p, sizeof p, PLUGINS "/%s/%s.nso", e->d_name, e->d_name);
            row *r = is_file(p) ? add(R_PLUGIN, auto_get(e->d_name), e->d_name, "") : NULL;
            if (r) { snprintf(r->path, sizeof r->path, "%s", e->d_name); plugin_text(r); }
        }
        if (d) closedir(d);
        qsort(g_rows, (size_t)g_count, sizeof *g_rows, by_title);
        row *r;
        if (sys_hen() && (r = add(R_RELOAD, -1, "Reload kaiHEN", "Starts new plugins and a new kaiHEN from the SD card, without a restart"))) snprintf(r->button, sizeof r->button, "Reload");
    }
    if (g_page == P_LOG) {
        free(g_log);
        g_log = slurp(CONFIG "/helper.log", 32768, NULL);
        g_log_lines = 0;
        for (char *p = g_log; p && *p; p++) g_log_lines += *p == '\n';
        g_top[P_LOG] = 1 << 20; // the end; draw() limits it
    }
    if (g_sel[g_page] >= g_count) g_sel[g_page] = g_count ? g_count - 1 : 0;
}
static float g_shift; // how many pixels of its first row a list that moves is past
static void open_page(int p) { if (p >= 0 && p < PAGES && p != g_page) { g_shift = 0; if (!g_hop) { g_find[0] = '\0'; g_typing = false; } if (g_tab.on) { g_tab.on = false; g_sel[g_page] = g_tab.was; g_top[g_page] = g_tab.top; } g_page = p; if (g_mode) g_sel[P_APPS] = g_was; g_mode = A_LIST; if (g_tapped) g_sel[p] = g_top[p] = 0; g_unseen = g_tapped && p != P_LOG; load(); } }
static bool shelf(void) { return g_page == P_STORE || (g_page == P_APPS && !g_mode); } // the two pages with filters and a search
static bool bar(void) { return shelf() || (g_page == P_GAMES && !g_tab.on); } // and the games, which look the same
static bool grid(void) { return g_grid && bar(); }
static int filter_now(void) { return g_page == P_GAMES ? g_games : g_page == P_APPS ? F_MINE : g_filter; }
static void filter_to(int f) { // Installed is the Apps page
    if (f == filter_now()) return;
    if (g_page == P_GAMES) { g_games = f; store_again(); return; }
    if (f != F_MINE) g_filter = f;
    int p = f == F_MINE ? P_APPS : P_STORE;
    if (p == g_page) { store_again(); return; }
    g_sel[p] = g_top[p] = 0;
    g_hop = true;
    open_page(p);
    g_hop = false;
    g_ctl = -1;
}
static void apps_mode(int m) { g_typing = false;  g_ctl = -1; if (!g_mode) g_was = g_sel[P_APPS]; g_mode = m; g_sel[P_APPS] = m ? 0 : g_was; g_top[P_APPS] = 0; load(); }

// ---- setting the console up from this one file ----
#define SELF_AT "/switch/" HELPER "/" HELPER ".nro"
#define SENT "NX2UPLOAD-TOKEN:" // and 64 hex digits at the very end: nx2upload adds them when it sends this app through NetLoader
static char g_sent[65];
static bool put_file(const char *path, const void *d, size_t n) { // written beside it and read back before it takes the place
    char to[1400], tmp[1410];
    snprintf(to, sizeof to, "%s", full(path));
    snprintf(tmp, sizeof tmp, "%s.new", to);
    FILE *f = fopen(tmp, "wb");
    bool ok = f && fwrite(d, 1, n, f) == n;
    if (f) ok = !fclose(f) && ok;
    if (ok && (f = fopen(tmp, "rb"))) {
        static uint8_t b[0x4000];
        size_t at = 0, got;
        while ((got = fread(b, 1, sizeof b, f)) > 0 && at + got <= n && !memcmp(b, (const uint8_t *)d + at, got)) at += got;
        ok = at == n && !got;
        fclose(f);
    } else ok = false;
    if (ok) { remove(to); ok = !rename(tmp, to); } // the SD card's rename replaces nothing
    if (!ok) { remove(tmp); note("cannot write %s", path); }
    return ok;
}
// This program's own file, without the token.
static uint8_t *own(size_t *n) {
    const char *self = sys_self();
    long len = 0;
    char *b = *self ? slurp(self, 32L << 20, &len) : NULL;
    *n = 0;
    if (!b || len < 0x1000 || memcmp(b + 0x10, "NRO0", 4)) { free(b); return NULL; }
    if (!memcmp(b + len - 80, SENT, 16) && strspn(b + len - 64, "0123456789abcdef") >= 64) { memcpy(g_sent, b + len - 64, 64); len -= 80; }
    *n = (size_t)len;
    return (uint8_t *)b;
}
// Copies this app to its place, and deletes the file it was started from when that is another one.
static bool settle(const uint8_t *b, size_t n) {
    mkdir(full("/switch"), 0777);
    mkdir(full("/switch/" HELPER), 0777);
    if (!put_file(SELF_AT, b, n)) return false;
    if (strcasecmp(sys_self(), SELF_AT)) { note("moved from %s", sys_self()); remove(full(sys_self())); }
    return true;
}
static void hex_of(const void *d, size_t n, char *o) { sha256_ctx c; uint8_t h[32]; sha256_init(&c); sha256_update(&c, d, n); sha256_final(&c, h); hex_encode(h, 32, o); }
static void make_token(void);
// Returns why it did not work, or NULL. The .nso goes last: kaiHEN starts nothing without it.
static const char *install_helper(void) {
    static const char FULL[] = "The SD card is full, or it cannot be written to.";
    struct stat st;
    size_t nh, nl, na;
    const uint8_t *helper = sys_pack(PACK_HELPER, &nh), *loader = sys_pack(PACK_LOADER, &nl);
    if (!helper) return "This copy of the app does not carry the helper.";
    if (stat(full("/kaihen"), &st) || !S_ISDIR(st.st_mode)) return "There is no kaihen folder on the SD card.";
    uint8_t *app = own(&na);
    if (!app) return "This app cannot read its own file.";
    bool ok = settle(app, na);
    char ha[65], hh[65], hl[65], j[600];
    hex_of(app, na, ha);
    free(app);
    hex_of(helper, nh, hh);
    make_home();
    mkdir(full(PLUGINS), 0777);
    mkdir(full(PLUGINS "/" HELPER), 0777);
    if (loader) ok = ok && put_file(LOADER, loader, nl);
    int m = snprintf(j, sizeof j, "{\"home\":\"" CONFIG "\",\"version\":\"%s\",\"sha256\":\"%s\",\"size\":%zu,\"app\":\"%s\",\"appSize\":%zu", sys_version(), hh, nh, ha, na);
    if (loader) { hex_of(loader, nl, hl); m += snprintf(j + m, sizeof j - (size_t)m, ",\"loader\":\"%s\",\"loaderSize\":%zu", hl, nl); }
    m += snprintf(j + m, sizeof j - (size_t)m, "}");
    static const char TOOLBOX[] = "{\n    \"auto_start\": true,\n    \"requires_reboot\": false,\n    \"load_priority\": 90\n}\n"; // plugin/toolbox.json
    if (!is_file(PLUGINS "/" HELPER "/toolbox.json")) ok = ok && put_file(PLUGINS "/" HELPER "/toolbox.json", TOOLBOX, sizeof TOOLBOX - 1);
    if (g_sent[0] && !g_there) ok = ok && put_file(CONFIG "/token", g_sent, 64); // set up anew, for the computer that sent this
    ok = ok && put_file(CONFIG "/helper.json", j, (size_t)m) && put_file(PLUGINS "/" HELPER "/" HELPER ".nso", helper, nh);
    if (!ok) return FULL;
    remove(full(PLUGINS "/" HELPER ".nso")); // kaiHEN would move an old one over the new file
    remove(full(CONFIG "/disable"));
    g_there = true;
    g_off = false;
    make_token();
    return NULL;
}
static bool older(const char *a, const char *b) {
    unsigned x[3] = {0}, y[3] = {0};
    sscanf(a, "%u.%u.%u", &x[0], &x[1], &x[2]);
    sscanf(b, "%u.%u.%u", &y[0], &y[1], &y[2]);
    for (int i = 0; i < 3; i++) if (x[i] != y[i]) return x[i] < y[i];
    return false;
}
static void offer(void) {
    char t[300];
    snprintf(t, sizeof t, g_there ? "Version %s is on the SD card, and this app brings %s." : "This lets nx2upload on your computer reach this console. It adds a plugin for kaiHEN and its files to the SD card, and starts it.", g_ver[0] ? g_ver : "unknown", sys_version());
    ask(g_there ? "Update the helper?" : "Set up this console?", t);
    choice(g_there ? "Update" : "Install", D_INSTALL); choice("Not now", D_CLOSE);
}
// At the start: what came with this file, and whether it brings something new.
static void arrived(void) {
    size_t n;
    if (!sys_pack(PACK_HELPER, &n) || !sys_hen()) return;
    if (!g_there || (g_ver[0] && older(g_ver, sys_version()))) { offer(); return; }
    uint8_t *b = own(&n);
    if (b && g_sent[0]) { // sent to a console that has all this already
        settle(b, n);
        char *t = slurp(CONFIG "/token", 100, NULL);
        if (t && strncmp(t, g_sent, 64)) tell("This console is already set up", "The computer that sent this app does not know this console yet. Undock the console and connect them with a USB cable once.");
        free(t);
    }
    free(b);
}

// ---- what a row does ----
static bool g_tile; // the answer to a tile's question
static void press(row *r);
static void size_text(uint64_t n, char *o, size_t cap);
static void act(int a, const char *arg) {
    static const char *const DOES[D_END] = {[D_START] = "start", [D_RESTART] = "restart", [D_STOP] = "stop", [D_AUTO] = "start with kaiHEN, change", [D_RELOAD] = "reload kaiHEN", [D_LAUNCH] = "open", [D_PLAY] = "play",
        [D_USE] = "play with the save", [D_DROP2] = "delete the save", [D_HOME0] = "copy to HOME", [D_HOME1] = "copy to HOME", [D_HOME2] = "copy to HOME", [D_HOME3] = "copy to HOME",
        [D_TRASH] = "move to the trash", [D_GONE] = "delete for good", [D_BACK] = "put back", [D_INSTALL] = "install the helper", [D_GET] = "update", [D_GETALL] = "update all apps", [D_SHOP] = "from the store"};
    if (a > D_CLOSE && a < D_END && DOES[a]) note("%s: %s", DOES[a], arg);
    g_dlg.open = false;
    g_dirty = true;
    if (a >= D_TILE && a <= D_TILE2) {
        int i = g_sel[g_page];
        if (!grid() || i >= g_count || strcmp(g_rows[i].path, arg)) return; // the list changed meanwhile
        g_ctl = a - D_TILE;
        g_tile = true;
        press(&g_rows[i]);
        g_tile = false;
        g_ctl = -1;
        return;
    }
    if (a == D_START) job(false, arg, ACT_START);
    if (a == D_RESTART) job(false, arg, ACT_RESTART);
    if (a == D_STOP) job(false, arg, ACT_STOP);
    if (a == D_RELOAD) job(true, "", 0);
    if (a == D_END) g_over = true;
    if (a == D_LOOK) { note("looks for updates on GitHub"); web_job(WEB_LOOK, ""); }
    if (a == D_GET || a == D_GETALL) web_job(WEB_GET, a == D_GET ? arg : "");
    if (a == D_SHOP) { char k[512]; snprintf(k, sizeof k, "%s", arg); shop(k); return; }
    if (a == D_ABOUT) { char k[512]; snprintf(k, sizeof k, "%s", arg); shop_about(k); return; }
    if (a == D_INSTALL) {
        bool was = g_there;
        const char *why = install_helper();
        note("%s", why ? why : "the helper is on the SD card");
        load();
        if (why) tell(was ? "It was not updated" : "It was not installed", why);
        else job(false, HELPER, g_state == PLUG_RUNNING ? ACT_RESTART : ACT_START);
    }
    if (a == D_AUTO) { if (!auto_set(arg, !auto_get(arg))) tell("This could not be saved", "The SD card is full, or the plugin's toolbox.json cannot be changed."); load(); }
    if (a == D_ASK) { char p[512], t[96]; snprintf(p, sizeof p, "%s", arg); snprintf(t, sizeof t, "%.95s", g_sel[P_GAMES] < g_count ? g_rows[g_sel[P_GAMES]].title : ""); ask_save(p, t); return; }
    if (a == D_USE) { // start the game with this row of the table
        char k[40], dir[600], old[600], path[512];
        const char *why;
        snprintf(k, sizeof k, "%.39s", arg);
        snprintf(path, sizeof path, "%s", g_tab.path);
        key_dir(k, dir, sizeof dir);
        if (!strcmp(k, "none")) why = set_aside(g_tab.id, old, sizeof old);
        else {
            why = !strncmp(k, "home:", 5) ? take_save(&g_home[atoi(k + 5) & 7]) : !strncmp(k, "brerun:", 7) ? copy_save(g_tab.id, dir) : strcmp(k, "/save") ? use_slot(g_tab.id, dir) : NULL;
            if (!why) why = backup_save(g_tab.id);
        }
        if (why) { load(); tell("The game was not started", why); return; }
        act(D_PLAY, path);
        return;
    }
    if (a == D_DROP) {
        bool home = !strncmp(arg, "home:", 5);
        char k[40], t[300];
        snprintf(k, sizeof k, "%.39s", arg);
        if (home) snprintf(t, sizeof t, "This is the console's own save of %.60s. The game starts from the beginning afterwards. A copy is kept, and Undo restore in nx2upload on your computer brings it back.", g_home[atoi(k + 5) & 7].user);
        else snprintf(t, sizeof t, "It moves to the folder save-backups of this game on the SD card, and leaves this list.");
        ask("Delete this save?", t);
        choice("Delete", D_DROP2); choice("Cancel", D_CLOSE);
        g_dlg.sel = 1;
        snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", k);
        return;
    }
    if (a == D_DROP2) {
        char k[40], dir[600], to[600];
        snprintf(k, sizeof k, "%.39s", arg);
        if (!strncmp(k, "home:", 5)) { save_job(ASK_CLEAR, g_home[atoi(k + 5) & 7].id, ""); return; }
        folder_of(g_tab.id, k, dir, sizeof dir);
        bool ok = backup_name(g_tab.id, BACKUPS, to, sizeof to) && move_save(dir, to);
        load();
        if (g_sel[g_page] >= g_count) g_sel[g_page] = g_count ? g_count - 1 : 0;
        if (!ok) tell("The save was not deleted", "It could not be moved on the SD card.");
        return;
    }
    if (a == D_HOME) { // whose save on HOME?
        char k[40];
        snprintf(k, sizeof k, "%.39s", arg);
        int n = sys_saves(g_tab.id, g_home, 8);
        if (!n) { tell("HOME has no save of this game", "Start the game once from the HOME Menu, so that the console makes one. Then copy yours."); return; }
        ask("Copy it to HOME?", "It replaces the console's own save of this user. That one is kept, and Undo restore in nx2upload on your computer brings it back.");
        for (int i = 0; i < n && i < 4; i++) choice(g_home[i].user, D_HOME0 + i);
        choice("Cancel", D_CLOSE);
        g_dlg.sel = g_dlg.count - 1;
        snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", k);
        return;
    }
    if (a >= D_HOME0 && a <= D_HOME3) {
        char p[600];
        key_dir(arg, p, sizeof p);
        save_job(ASK_FOLDER, g_home[a - D_HOME0].id, p + strlen(sys_root()));
        return;
    }
    if (a == D_PLAY && id_of(arg)) {
        char cfg[600];
        struct stat s;
        bool on = is_file(OVERLAY);
        folder_of(id_of(arg), "/game.cfg", cfg, sizeof cfg);
        if (on || !stat(cfg, &s)) cfg_set(id_of(arg), "overlay", on ? "on" : "off");
    }
    if (a == D_PLAY) { if (sys_play(arg)) { note_played(id_of(arg)); g_over = true; } else tell("It cannot be started from here", "Open this app from the homebrew menu to play a game with it."); }
    if (a == D_DELETE) {
        char p[512], dir[512], t[512];
        snprintf(p, sizeof p, "%s", arg);
        if (!own_folder(p, dir, sizeof dir)) { ask_delete(p); return; }
        snprintf(t, sizeof t, "%.300s\nIt has a folder of its own, which can hold its settings and saves.", p);
        ask("Delete the whole folder?", t);
        choice("Only the file", D_ONE); choice("Whole folder", D_FOLDER); choice("Cancel", D_CLOSE);
        snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", p);
    }
    if (a == D_ONE || a == D_FOLDER) {
        char p[512];
        snprintf(p, sizeof p, "%s", arg);
        if (a == D_FOLDER) *strrchr(p, '/') = '\0';
        ask_delete(p);
    }
    if (a == D_TRASH || a == D_GONE || a == D_BACK) {
        const char *why = a == D_TRASH ? in_switch(arg) ? move_to_trash(arg) : "Only apps in /switch are deleted here." : a == D_GONE ? delete_for_good(arg) : put_back(arg);
        note("%s", why ? why : "done");
        g_ctl = -1; // the next item must not have Delete chosen
        load();
        if (why) tell("That did not work", why);
    }
    if (a == D_LAUNCH) { if (sys_launch(arg)) g_over = true; else tell("It cannot be started from here", "Open this app from the homebrew menu to start other programs with it."); }
}
// What a row offers side by side: whether it starts with kaiHEN, then what can be done with it now.
// The same as on the computer. Buttons keep their places: Restart left, Stop or Start right.
typedef struct { const char *label; int act, slot; } control;
static int controls(const row *r, control *c) {
    int n = 0;
    bool self = !strcasecmp(r->path, HELPER);
    if (r->what == R_HELPER && r->act) { c[n++] = (control){"Restart", D_RESTART, 1}; c[n++] = (control){"Stop", D_STOP, 0}; }
    if (r->what == R_APP) { // an update stands before the two that are always there
        if (r->act == 2) c[n++] = (control){r->made ? "Waiting" : "Update", D_SHOP, 2};
        else if (update_of(r->path)) c[n++] = (control){"Update", D_GET, 2};
        c[n++] = (control){"Launch", D_LAUNCH, 1};
        c[n++] = (control){"Delete", D_DELETE, 0};
    }
    if (r->what == R_STORE) { c[n++] = r->act == 1 ? (control){"Open", D_LAUNCH, 0} : (control){r->when ? "Waiting" : r->act ? "Update" : "Install", D_SHOP, 0}; c[n++] = (control){"About", D_ABOUT, 1}; }
    if (r->what == R_SAVE) {
        bool none = !strcmp(r->path, "none"), home = !strncmp(r->path, "home:", 5);
        if (none) { c[n++] = (control){"Start", D_USE, 0}; return n; }
        c[n++] = (control){"Play", D_USE, 2};
        if (!home && g_tab.id != CIV7) c[n++] = (control){"To HOME", D_HOME, 1};
        if (r->path[0] != 'b' && !(home && g_tab.id == CIV7)) c[n++] = (control){"Delete", D_DROP, 0};
        return n;
    }
    if (r->what == R_TRASHED) { c[n++] = (control){"Put back", D_BACK, 1}; c[n++] = (control){"Delete", D_GONE, 0}; }
    if (r->what != R_PLUGIN) return n;
    c[n++] = (control){"With kaiHEN", D_AUTO, 2};
    if (r->act) c[n++] = (control){"Restart", D_RESTART, 1};
    if (!r->act) c[n++] = (control){"Start", D_START, 0};
    else if (!self) c[n++] = (control){"Stop", D_STOP, 0}; // the helper is stopped on Home
    return n;
}
static int buttons(const row *r, control *c) { return grid() && r->what != R_OVERLAY ? 0 : controls(r, c); } // a tile has none: it asks
static int chosen(const row *r) {
    control c[3];
    int n = controls(r, c), k = g_ctl < 0 ? n && (c[0].act == D_AUTO || (r->what == R_APP && n == 3)) : g_ctl; // not the switch, and not the update
    return k < n ? k : n - 1;
}
static void press(row *r) {
    char t[512];
    bool busy = g_st.activity != NX2D_IDLE;
    control c[3];
    int n = controls(r, c);
    if (n && grid() && !g_tile) { // what the buttons of the list do
        char name[96];
        snprintf(name, sizeof name, "%.90s", r->title);
        whole(name);
        ask(name, "");
        if (r->what == R_STORE) { const store_app *a = &g_store[r->id]; snprintf(g_dlg.text, sizeof g_dlg.text, "Version %.40s%s%.60s.  %.300s", a->version[0] ? a->version : "unknown", a->author[0] ? ", by " : "", a->author, a->about); whole(g_dlg.text); }
        else { char s[32]; size_text(r->size, s, sizeof s); snprintf(g_dlg.text, sizeof g_dlg.text, "%s%s%s%s.  %.400s", r->ver[0] ? "Version " : "", r->ver, r->ver[0] ? ", " : "", s, r->path); }
        for (int i = 0; i < n; i++) choice(c[i].label, D_TILE + i);
        choice("Cancel", D_CLOSE);
        g_ctl = -1;
        g_dlg.sel = chosen(r);
        snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", r->path);
        return;
    }
    if (n) {
        control k = c[chosen(r)];
        const char *name = r->what == R_HELPER ? HELPER : (r->what == R_STORE && k.act != D_LAUNCH) || k.act == D_SHOP ? g_store[r->id].key : r->path;
        bool helper = !strcasecmp(name, HELPER);
        if (busy && helper && (k.act == D_RESTART || k.act == D_STOP)) { // the only case with something to lose
            ask("A transfer is running", "It stops, and the computer can continue it afterwards.");
            choice(k.label, k.act);
            choice("Cancel", D_CLOSE);
            g_dlg.sel = 1;
            snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", name);
            return;
        }
        if (r->what == R_TRASHED && k.act == D_GONE) {
            char q[96];
            snprintf(q, sizeof q, "Delete %.60s for good?", r->title);
            ask(q, "This cannot be undone.");
            choice("Delete for good", D_GONE); choice("Cancel", D_CLOSE);
            g_dlg.sel = 1;
            snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", r->path);
            return;
        }
        if ((!helper || k.act != D_START) && k.act != D_LAUNCH) { char p[512]; snprintf(p, sizeof p, "%s", name); act(k.act, p); return; }
    }
    switch (r->what) {
    case R_PLUGIN: // only to start the helper, which has rules of its own
    case R_HELPER:
        if (g_off) { tell("The helper is turned off", "Delete the file " CONFIG "/disable to use it again."); break; }
        if (g_state != PLUG_RUNNING) {
            if (is_file(CONFIG "/starting")) { // the helper would skip this start, but the user asked for it
                char from[1400];
                snprintf(from, sizeof from, "%s", full(CONFIG "/starting"));
                remove(full(CONFIG "/skipped"));
                rename(from, full(CONFIG "/skipped"));
            }
            act(D_START, HELPER);
            break;
        }
        break;
    case R_AUTO: act(D_AUTO, HELPER); break;
    case R_INSTALL: offer(); break;
    case R_THEME:
        g_theme = (g_theme + 1) % 3;
        note("theme: %s", g_theme ? THEME_NAMES[g_theme] : "the console's");
        theme();
        home_rows();
        g_dirty = true;
        if (g_theme ? !put_file(THEME_FILE, THEME_NAMES[g_theme], strlen(THEME_NAMES[g_theme])) : remove(full(THEME_FILE)) && errno != ENOENT) tell("This could not be saved", "The theme stays until this app closes. The SD card may be full.");
        break;
    case R_OVERLAY: {
        make_home();
        FILE *f = is_file(OVERLAY) ? NULL : fopen(full(OVERLAY), "wb");
        if (f) fclose(f); else remove(full(OVERLAY));
        load();
        break;
    }
    case R_RELOAD:
        snprintf(t, sizeof t, "%sPlugins stop and start again, then this app closes to the HOME Menu. If it fails, restart the console and start kaiHEN as you always do.", busy ? "A transfer is running and will stop. " : "");
        ask("Reload kaiHEN?", t);
        choice("Reload", D_RELOAD); choice("Cancel", D_CLOSE);
        g_dlg.sel = 1;
        break;
    case R_STORE: snprintf(t, sizeof t, "%s", r->path); act(D_LAUNCH, t); break;
    case R_APP:
        if (r->tone != WARN) { snprintf(t, sizeof t, "%s", r->path); act(D_LAUNCH, t); break; }
        snprintf(t, sizeof t, "%s was made for Switch 1. Such programs can crash a Switch 2.", r->title);
        ask("Start it anyway?", t);
        choice("Start", D_LAUNCH); choice("Cancel", D_CLOSE);
        g_dlg.sel = 1;
        snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", r->path);
        break;
    case R_GAME: {
        unsigned mb = sys_memory_mb();
        if (r->act == 3) { tell("This is not the game itself", "It is an update or an add-on. Keep it in the same folder as the game, and choose Play next to the game."); break; }
        if (r->act == 1) { tell("This dump needs your keys", "NSP and XCI files are encrypted. Put prod.keys, dumped from your own console, in /switch on the SD card. A NUP file needs no keys."); break; }
        if (r->act == 2) { tell("This is a Switch 1 game", "The loader needs three files of your own console for it, in /nx2-flow/compat. nx2-flow takes them out once, opened over a Switch 1 game."); break; }
        if (!is_file(LOADER)) { tell("The game loader is missing", "Update the helper from nx2upload on your computer. It brings the loader along."); break; }
        bool low = mb && mb < 8000;
        if (!low) { ask_save(r->path, r->title); break; }
        snprintf(t, sizeof t, "This app was opened over a game with only %u MB of memory, so it will probably close again. Open the homebrew menu over a Switch 2 game instead.", mb);
        char q[96];
        snprintf(q, sizeof q, "Play %.80s?", r->title);
        ask(q, t);
        choice("Try anyway", D_ASK); choice("Cancel", D_CLOSE);
        g_dlg.sel = 1;
        snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", r->path);
        break;
    }
    default: break;
    }
}

// ---- layout ----
#define NAV_W 236
#define X0 (NAV_W + 36)
#define W0 (SCREEN_W - X0 - 36)
#define ROW_H 74
#define COLS 6
#define TILE_W 152
#define TILE_H 196
#define GAP 12
static int cols(void) { return grid() ? COLS : 1; }
static int pitch(void) { return grid() ? TILE_H + GAP : ROW_H; } // from one line of the list to the next
static int lines(int n) { return (n + cols() - 1) / cols(); }
static int list_y(void) { return grid() ? 140 : g_page == P_HOME ? 296 : g_tab.on ? 164 : g_page == P_APPS ? g_mode ? 124 : 164 : g_page == P_GAMES ? 164 : g_page == P_STORE ? 164 : 96; }
#define SORT_RECT ((rect){X0 + W0 - 296, 24, 172, 44})
#define LOOK_RECT ((rect){X0 + W0 - 480, 24, 172, 44})
#define KIND_RECT ((rect){X0 + W0 - 330, 24, 178, 44})
#define ORDER_RECT ((rect){X0 + W0 - 140, 24, 140, 44})
static rect filter_rect(int i) { static const int SHELF[FILTERS] = {64, 112, 212}, GAMES[FILTERS] = {64, 100, 220}; const int *W = g_page == P_GAMES ? GAMES : SHELF; int x = X0; for (int k = 0; k < i; k++) x += W[k] + 8; return (rect){x, 84, W[i], 40}; }
#define FIND_RECT ((rect){X0 + W0 - 330, 84, 282, 40})
#define VIEW_RECT ((rect){X0 + W0 - 40, 84, 40, 40})
#define STOP_RECT ((rect){SCREEN_W / 2 - 90, 438, 180, 52})
#define TRASH_RECT ((rect){X0 + W0 - 112, 24, 112, 44})
#define STRIP_H 58
#define NEW_H 92
static bool anew(int i) { return i >= 0 && i < g_count && g_rows[i].what == R_SAVE && !strcmp(g_rows[i].path, "none"); } // "Start without a save", apart from the saves
static bool strip(int i) { return anew(i) || (i >= 0 && i < g_count && g_rows[i].what == R_OVERLAY); } // a setting of the page, below its list
static int listed(void) { return g_count - strip(g_count - 1); }
#define KEYS_Y 408
// The height of the list. It shows the beginning of the row that follows, so that no gap looks like its end.
static int room(void) { return (g_typing ? KEYS_Y : SCREEN_H - 64) - list_y() - (anew(g_count - 1) ? NEW_H : strip(g_count - 1) ? STRIP_H : 0); }
static int below(void) { return g_top[g_page] + ((int)g_shift + room() + pitch() - 1) / pitch() * cols(); } // the first row that is out of sight
static rect row_rect(int i) {
    if (grid() && !strip(i)) return (rect){X0 + i % COLS * (TILE_W + GAP), list_y() + (i / COLS - g_top[g_page] / COLS) * pitch() - (int)g_shift, TILE_W, TILE_H};
    if (anew(i)) { int h = listed() * ROW_H; return (rect){X0, h ? list_y() + (h < room() ? h : room()) + 16 : 124, W0, 68}; }
    return strip(i) ? (rect){X0, SCREEN_H - 64 - STRIP_H + 6, W0, STRIP_H - 6} : (rect){X0, list_y() + (i - g_top[g_page]) * ROW_H - (int)g_shift, W0, ROW_H - 8};
}
// Apps and Store have icons as buttons; what the chosen one does stands at the bottom of the screen. 0: a button with words.
static int ctl_icon(const row *r, const control *c) {
    if (r->what != R_APP && r->what != R_STORE) return 0;
    switch (c->act) {
    case D_LAUNCH: return I_PLAY;
    case D_DELETE: return I_TRASH;
    case D_ABOUT: return I_INFO;
    case D_GET: return I_UPDATE;
    case D_SHOP: return c->label[0] == 'W' ? I_CLOCK : c->label[0] == 'U' ? I_UPDATE : I_DOWNLOAD;
    }
    return 0;
}
#define CTL_W 52
#define CTLS_W(n) ((n) * CTL_W + ((n) - 1) * 8) // so many icons beside each other
static rect ctl_rect(rect b, const row *r, const control *c) {
    if (ctl_icon(r, c)) return (rect){b.x + b.w - 22 - CTLS_W(c->slot + 1), b.y + 10, CTL_W, b.h - 20};
    int right = b.x + b.w - 22 - 124 * (c->slot > 1 ? 2 : c->slot);
    return c->act == D_AUTO ? (rect){right - 12 - 170, b.y, 170, b.h} : (rect){right - 112, b.y + 14, 112, b.h - 28};
}
static rect nav_rect(int i) { return (rect){14, i < P_PLUGINS ? 96 + i * 56 : SCREEN_H - 58 - (PAGES - i) * 56, NAV_W - 28, 48}; } // kaiHEN and Log at the bottom
static rect dlg_rect(void) { return (rect){240, 190, 800, 330}; }
static rect btn_rect(int i) { rect d = dlg_rect(); int w = (d.w - 60 - 16 * (g_dlg.count - 1)) / g_dlg.count; return (rect){d.x + 30 + i * (w + 16), d.y + d.h - 86, w, 56}; }
static bool in_rect(rect r, int x, int y) { return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h; }
#define LOG_LINES 27
#define EXPORT_RECT ((rect){X0 + W0 - 148, 24, 160, 48})

// ---- the keyboard ----
static const char KEYS[] = "1234567890qwertyuiopasdfghjkl-zxcvbnm._+";
enum { K_CLEAR = 40, K_SPACE, K_DELETE, K_DONE, K_ALL };
static rect key_rect(int k) {
    int w = (W0 - 9 * 8) / 10;
    if (k < 40) return (rect){X0 + k % 10 * (w + 8), KEYS_Y + 8 + k / 10 * 48, w, 42};
    static const int FROM[] = {0, 2, 6, 8, 10};
    int c = k - 40;
    return (rect){X0 + FROM[c] * (w + 8), KEYS_Y + 8 + 4 * 48, (FROM[c + 1] - FROM[c]) * (w + 8) - 8, 42};
}
static void type(sys_input *in, bool tap) {
    static const int DOWN[] = {40, 40, 41, 41, 41, 41, 42, 42, 43, 43}, UP[] = {30, 33, 36, 38};
    int k = g_key, hit = in->keys & KEY_A ? k : -1;
    size_t n = strlen(g_find);
    if (in->keys & KEY_LEFT && k % 10 && k != K_CLEAR) k--;
    if (in->keys & KEY_RIGHT && (k < 40 ? k % 10 < 9 : k < K_DONE)) k++;
    if (in->keys & KEY_UP) k = k >= 40 ? UP[k - 40] : k >= 10 ? k - 10 : k;
    if (in->keys & KEY_DOWN) k = k < 30 ? k + 10 : k < 40 ? DOWN[k - 30] : k;
    for (int i = 0; tap && i < K_ALL; i++) if (in_rect(key_rect(i), in->x, in->y)) hit = k = i;
    g_key = k;
    if (in->keys & KEY_B) hit = n ? K_DELETE : K_DONE;
    if (in->keys & (KEY_Y | KEY_PLUS) || (tap && hit < 0 && in->y < KEYS_Y)) hit = K_DONE;
    if (hit < 0) return;
    if (hit == K_DONE) { g_typing = false; return; }
    if (hit == K_CLEAR) g_find[0] = '\0';
    else if (hit == K_DELETE) { if (n) g_find[n - 1] = '\0'; }
    else if (n + 1 < sizeof g_find && (hit != K_SPACE || (n && g_find[n - 1] != ' '))) { g_find[n] = hit == K_SPACE ? ' ' : KEYS[hit]; g_find[n + 1] = '\0'; }
    store_again();
}
static void draw_keys(void) {
    static const char *const MORE[] = {"Clear", "Space", "Delete", "Done"};
    gfx_fill((rect){X0 - 12, KEYS_Y - 4, SCREEN_W - X0 + 12, SCREEN_H - KEYS_Y - 56}, BG);
    for (int k = 0; k < K_ALL; k++) {
        rect r = key_rect(k);
        char t[2] = {k < 40 ? KEYS[k] : 0, 0};
        gfx_round(r, 8, k == g_key ? ACCENT : LINE);
        gfx_center(r.x + r.w / 2, r.y + r.h / 2, k < 40 ? 22 : 18, k == g_key ? ON : INK, 0, k < 40 ? t : MORE[k - 40]);
    }
}

// ---- touch ----
// A finger that stays in place chooses what is below it when it leaves. One that moves takes the
// list along, and the list glides on for a moment, to the start of a row.
static float unit(void) { return g_page == P_LOG ? 21 : (float)pitch(); }
static float list_pos(void) { return (float)(g_page == P_LOG ? g_top[g_page] : g_top[g_page] / cols()) * unit() + g_shift; }
static float list_end(void) { int h = g_page == P_LOG ? (g_log_lines - LOG_LINES) * 21 : lines(listed()) * pitch() - room(); return h > 0 ? (float)h : 0; }
static void list_to(float p) {
    if (p < 0) p = 0;
    if (p > list_end()) p = list_end();
    int line = (int)(p / unit());
    g_top[g_page] = g_page == P_LOG ? line : line * cols();
    g_shift = g_page == P_LOG ? 0 : p - (float)line * unit();
    g_dirty = true;
    if (g_page == P_LOG || strip(g_sel[g_page])) return;
    int first = (line + (g_shift > 0)) * cols(), last = ((int)p + room()) / pitch() * cols() - 1, *sel = &g_sel[g_page], was = *sel; // the chosen row stays in view
    while (*sel > last && *sel >= cols()) *sel -= cols(); // in its column
    while (*sel < first) *sel += cols();
    if (*sel >= listed()) *sel = listed() ? listed() - 1 : 0;
    if (*sel != was) g_ctl = -1;
}
static bool touch(sys_input *in) { // true: a tap, at in->x, in->y
    uint64_t now = sys_ms();
    float dt = (float)(now - g_finger.at);
    g_finger.at = now;
    if (in->keys && (g_finger.held || g_finger.glide)) { g_finger.moved = true; g_finger.list = g_finger.glide = false; g_dirty = true; }
    if (in->touch && !g_finger.held) {
        g_finger.moved = g_finger.glide; // it stops a list that glides, no more
        g_finger.held = true;
        g_finger.dialog = g_dlg.open;
        g_finger.list = !g_dlg.open && in->x >= X0 && in->y >= (g_page == P_LOG ? 88 : list_y()) && (!g_typing || in->y < KEYS_Y);
        g_finger.glide = false;
        g_finger.speed = 0;
        g_finger.x = in->x;
        g_finger.y = g_finger.from = in->y;
        g_finger.pos = list_pos();
    } else if (in->touch) {
        if (!g_finger.moved && (abs(in->x - g_finger.x) > 16 || abs(in->y - g_finger.from) > 16)) { g_finger.moved = true; g_finger.from = g_finger.y = in->y; }
        if (g_finger.moved && g_finger.list && !g_dlg.open) {
            if (dt > 0) g_finger.speed = g_finger.speed * .6f + (float)(g_finger.y - in->y) / dt * .4f;
            if (g_focus && g_page != P_LOG) { g_focus = 0; g_dirty = true; } // the buttons go on from there
            if (in->y != g_finger.y) g_unseen = g_page != P_LOG, list_to(g_finger.pos + (float)(g_finger.from - in->y));
        }
        g_finger.y = in->y;
    } else if (g_finger.held) {
        g_finger.held = false;
        g_finger.glide = g_finger.list && g_finger.moved;
        in->x = g_finger.x;
        in->y = g_finger.from;
        return !g_finger.moved && g_finger.dialog == g_dlg.open;
    } else if (g_finger.glide) {
        if (dt > 50) dt = 50;
        float p = list_pos(), to = p + g_finger.speed * dt;
        g_finger.speed *= expf(-dt / 325);
        if (fabsf(g_finger.speed) < .15f || to <= 0 || to >= list_end()) {
            g_finger.speed = 0;
            float row = roundf(p / unit()) * unit(), rest = row - p;
            if (to <= 0 || to >= list_end()) row = to <= 0 ? 0 : list_end(), rest = row - p;
            to = p + rest * (dt < 40 ? dt / 60 : .7f);
            if (fabsf(rest) < 1.5f) { to = row; g_finger.glide = false; }
        }
        list_to(to);
    }
    return false;
}

// Opening the app is enough to start the helper. Not after a start that did not finish: then the
// user decides, so that a helper that crashes the console cannot do it again each time.
// ---- "open this" from the computer: src/core/open.ts ----
#define REQUEST "/config/" HELPER "/open.txt"
static uint64_t g_asked;
static void refuse(const char *why) {
    FILE *f = fopen(full(REQUEST), "wb");
    if (f) { fprintf(f, "!%s", why); fclose(f); }
    note("the computer's request was refused: %s", why);
}
// true: this program ends and the app that was asked for starts.
static bool requested(bool first) {
    struct stat s;
    if (stat(full(REQUEST), &s) || !S_ISREG(s.st_mode)) return false;
    char p[700] = "";
    FILE *f = fopen(full(REQUEST), "rb");
    size_t n = f ? fread(p, 1, sizeof p - 1, f) : 0;
    if (f) fclose(f);
    p[n] = 0;
    if (!n || p[0] == '!') return false;
    char *end = strchr(p, '\n');
    if (!end) { if (n == sizeof p - 1) refuse("The path is too long."); return false; } // else still being written
    *end = 0;
    size_t len = strlen(p);
    if (first) { refuse("nx2upload Companion was only just opened. Try again."); return false; } // may be an old one
    if (p[0] != '/' || len < 6 || strcasecmp(p + len - 4, ".nro") || strstr(p, "/../") || strchr(p, '"')) { refuse("This file cannot be opened."); return false; }
    if (!is_file(p)) { refuse("The file is not on the SD card."); return false; }
    if (remove(full(REQUEST))) { note("the request cannot be deleted, so it is left alone"); return false; } // or it would open again and again
    note("open, from the computer: %s", p);
    if (sys_launch(p)) return true;
    refuse("Open nx2upload Companion from the homebrew menu to start other programs with it.");
    return false;
}
// The helper serves nobody without an access token. nx2upload on the computer writes one when it
// installs the helper; after an install from this app's own file there may be none, so this app makes it. The
// computer gets it over the USB cable. One that is there is never replaced.
static void make_token(void) {
    struct stat st;
    if (!sys_hen() || !g_there || !stat(full(CONFIG "/token"), &st) || errno != ENOENT) return;
    if (!stat(full(CONFIG "/token"), &st) || errno != ENOENT) return; // the helper moved the folder just then
    uint8_t r[32];
    char t[65];
    sys_random(r, sizeof r);
    for (int i = 0; i < 32; i++) snprintf(t + 2 * i, 3, "%02x", r[i]);
    if (g_sent[0]) memcpy(t, g_sent, sizeof t); // the computer that sent this app knows it
    make_home();
    FILE *f = fopen(full(CONFIG "/token"), "wb");
    bool ok = f && fwrite(t, 1, 64, f) == 64;
    if (f) ok = !fclose(f) && ok;
    if (!ok) remove(full(CONFIG "/token"));
    note(ok ? "made an access token for the helper" : "cannot write an access token for the helper");
    if (ok && g_state == PLUG_RUNNING) act(D_RESTART, HELPER); // it reads the token when it starts
}
// This app's own file. The computer can replace it while the app is open: what is on the screen is then the old one.
// Its version may be the same, as with test builds, so the file itself is compared.
#define OWN "/switch/" HELPER "/" HELPER ".nro"
static struct stat g_own;
static bool own_changed(void) {
    struct stat s;
    return g_own.st_size && !stat(full(OWN), &s) && s.st_size && (s.st_size != g_own.st_size || s.st_mtime != g_own.st_mtime);
}
void app_start(void) {
    theme_read();
    view_read();
    theme();
    updates_repair();
    if (stat(full(OWN), &g_own)) memset(&g_own, 0, sizeof g_own);
    requested(true);
    refresh();
    load();
    note("---- app %s (%s) starts, kaiHEN %s, helper %s", sys_version(), NX2D_BUILD, sys_hen() ? "answers" : "does not answer", g_state == PLUG_RUNNING ? "runs" : g_there ? "does not run" : "is not installed");
    make_token();
    arrived();
    g_focus = g_there; // on the menu, but on the row that installs the helper while there is none
    if (!g_dlg.open && sys_hen() && g_there && g_state == PLUG_STOPPED && !g_off && !g_skipped) act(D_START, HELPER);
    sys_usb(true, usb_says);
}
void app_end(void) { // an update on its way is given up; what is on the card stays
    live_end();
    covers_end();
    if (!g_job.running || !g_job.web) return;
    g_up_job.stop = true;
    pthread_join(g_job.t, NULL);
    g_job.running = false;
}
bool app_must_stay(void) { return g_job.running && g_job.reload; }
bool app_ends_home(void) { return g_dead; }
bool app_dirty(void) { return g_dirty; }

static void view_turn(void) { // grid or list, for all three pages; the chosen one stays in sight
    g_grid = !g_grid;
    if (g_grid ? !put_file(VIEW_FILE, "grid", 4) : remove(full(VIEW_FILE)) && errno != ENOENT) note("the view could not be saved");
    for (int i = 0; i < ROWS_MAX; i++) { // pictures of the other size
        free(g_rows[i].icon); g_rows[i].icon = NULL; g_rows[i].looked = false;
        if (g_rows[i].what == R_GAME) g_rows[i].made = 0;
    }
    for (int p = 0; p < PAGES; p++) if (p != P_LOG) g_top[p] = 0;
    g_ctl = -1;
    g_shift = 0;
    g_unseen = g_tapped;
    g_dirty = true;
}
bool app_step(sys_input in) {
    theme();
    job_check();
    if (!g_dead) usb_log();
    if (!g_job.running && !g_dead && sys_ms() >= g_next) {
        bool fresh = g_next == 0;
        refresh();
        if (g_page == P_HOME) { if (fresh) home_files(); home_rows(); if (g_sel[P_HOME] >= g_count) g_sel[P_HOME] = g_count - 1; }
        if (g_page == P_PLUGINS) for (int i = 0; i < g_count; i++) if (g_rows[i].what == R_PLUGIN) { row o = g_rows[i]; plugin_text(&g_rows[i]); if (strcmp(o.text, g_rows[i].text)) g_dirty = true; }
    }
    if (!g_job.running && !g_dead) store_step();
    bool tap = touch(&in);
    if (tap || in.keys) g_tapped = tap;
    if (in.keys || tap) g_dirty = true;
    if (g_job.running) {
        if (g_job.web && (in.keys & KEY_B || (tap && in_rect(STOP_RECT, in.x, in.y)))) g_up_job.stop = true;
        return true;
    }
    if (!g_dead && !g_restarted && sys_ms() >= g_asked) { g_asked = sys_ms() + 500; if (requested(false)) return false; }
    // It should open its port again by itself. When it does not, a restart does, and nothing can be lost: it lets nobody in.
    static uint64_t helped;
    if (!g_dead && !g_dlg.open && g_state == PLUG_RUNNING && !g_st.activity && usb_refused() > 5000 && (!helped || sys_ms() - helped > 60000)) {
        helped = sys_ms();
        note("the helper runs but refuses connections: it is restarted");
        act(D_RESTART, HELPER);
        return true;
    }
    bool offered = g_dlg.open && !strcmp(g_dlg.arg, OWN);
    if (g_restarted && (!g_dlg.open || offered)) { // the end of an update from the computer: on with the new app
        g_restarted = false;
        if (own_changed()) {
            note("a new app is on the card: it opens");
            if (sys_launch(OWN)) return false;
            tell("nx2upload Companion was updated", "Close this app and open it again to use the new version.");
        } else load();
    }
    static uint64_t looks;
    static int seen;
    if (!g_dlg.open && !g_dead && !g_st.activity && seen < 3 && sys_ms() >= looks) {
        looks = sys_ms() + 1500;
        seen = own_changed() ? seen + 1 : 0;
        if (seen == 3) { // for some seconds: nothing is being copied any more. Asked once.
            note("a new app is on the card");
            ask("A new nx2upload Companion is on the SD card", "This one is still the old one. Open the new one now?");
            choice("Open it", D_LAUNCH); choice("Later", D_CLOSE);
            snprintf(g_dlg.arg, sizeof g_dlg.arg, "%s", OWN);
        }
    }
    if (g_dlg.open) {
        if (in.keys & KEY_LEFT && g_dlg.sel) g_dlg.sel--;
        if (in.keys & KEY_RIGHT && g_dlg.sel + 1 < g_dlg.count) g_dlg.sel++;
        int hit = in.keys & KEY_A ? g_dlg.sel : -1;
        for (int i = 0; tap && i < g_dlg.count; i++) if (in_rect(btn_rect(i), in.x, in.y)) hit = i;
        dialog d = g_dlg;
        if (hit >= 0) act(d.act[hit], d.arg);
        else if (in.keys & KEY_B) act(g_dead ? D_END : D_CLOSE, "");
        return !g_over;
    }
    if (in.keys & KEY_PLUS && !g_typing) return false;
    if (g_tab.on && (in.keys & KEY_B || (tap && in_rect(TRASH_RECT, in.x, in.y)))) { table_close(); return true; }
    if (g_typing) { type(&in, tap); if (!g_typing) g_unseen = g_tapped; return true; }
    if (bar()) {
        int f = in.keys & KEY_ZR ? (filter_now() + 1) % FILTERS : in.keys & KEY_ZL ? (filter_now() + FILTERS - 1) % FILTERS : -1;
        for (int i = 0; tap && i < FILTERS; i++) if (in_rect(filter_rect(i), in.x, in.y)) f = i;
        if (f >= 0) { filter_to(f); return true; }
        if (in.keys & KEY_STICK_L || (tap && in_rect(VIEW_RECT, in.x, in.y))) { view_turn(); return true; }
        if (in.keys & KEY_Y || (tap && in_rect(FIND_RECT, in.x, in.y))) { g_typing = true; g_focus = 0; g_shift = 0; return true; }
        if (in.keys & KEY_B && g_find[0]) { g_find[0] = '\0'; store_again(); return true; }
    }
    if (g_page == P_APPS) {
        bool x = in.keys & KEY_X || (tap && in_rect(SORT_RECT, in.x, in.y)), y = in.keys & (g_mode ? KEY_Y : KEY_STICK) || (tap && in_rect(TRASH_RECT, in.x, in.y));
        if (g_mode && (in.keys & KEY_B || y)) { apps_mode(A_LIST); return true; }
        if (!g_mode && x) { g_sort = (g_sort + 1) % 3; g_sel[P_APPS] = g_top[P_APPS] = 0; load(); return true; }
        if (!g_mode && y) { apps_mode(A_TRASH); return true; }
        if (!g_mode && (in.keys & KEY_MINUS || (tap && in_rect(LOOK_RECT, in.x, in.y)))) {
            static bool told;
            if (told) { act(D_LOOK, ""); return true; }
            told = true;
            ask("Look for updates on the internet?", "This app then asks GitHub about the apps that nx2upload installed, and nobody else. The console itself can reach Nintendo while it is online, unless your network blocks that. You can also stay offline and update from your computer.");
            choice("Look", D_LOOK); choice("Cancel", D_CLOSE);
            return true;
        }
    }
    if (g_page == P_GAMES && !g_tab.on && (in.keys & KEY_X || (tap && in_rect(ORDER_RECT, in.x, in.y)))) { g_games_by = (g_games_by + 1) % G_ORDERS; store_again(); return true; }
    if (g_page == P_STORE) {
        if (in.keys & KEY_X || (tap && in_rect(ORDER_RECT, in.x, in.y))) { g_order = (g_order + 1) % ORDERS; store_again(); return true; }
        if (in.keys & KEY_MINUS || (tap && in_rect(KIND_RECT, in.x, in.y))) { g_kind = (g_kind + 1) % (int)(sizeof KINDS / sizeof *KINDS); store_again(); return true; }
    }
    if (in.keys & KEY_L) open_page(g_page - 1);
    if (in.keys & KEY_R) open_page(g_page + 1);
    if (tap) g_unseen = g_page != P_LOG; // until it hits a row, below
    if (g_unseen && in.keys & (KEY_A | KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT)) { // the first press only shows where the buttons are
        g_unseen = false;
        in.keys &= ~(unsigned)(KEY_A | KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT);
    }
    control c[3];
    int was = g_page * ROWS_MAX + g_sel[g_page], have = g_page != P_LOG && g_sel[g_page] < g_count ? buttons(&g_rows[g_sel[g_page]], c) : 0, at = have ? chosen(&g_rows[g_sel[g_page]]) : 0;
    if (!g_focus && grid() && !strip(g_sel[g_page])) { // through the tiles; from the first column to the pages
        int *s = &g_sel[g_page];
        if (in.keys & KEY_RIGHT && *s % COLS < COLS - 1 && *s + 1 < listed()) ++*s;
        if (in.keys & KEY_LEFT && *s % COLS) { --*s; in.keys &= ~(unsigned)KEY_LEFT; }
        if (in.keys & KEY_DOWN) *s = *s + COLS < listed() ? *s + COLS : *s / COLS < lines(listed()) - 1 ? listed() - 1 : listed() < g_count ? g_count - 1 : *s;
        if (in.keys & KEY_UP && *s >= COLS) *s -= COLS;
        in.keys &= ~(unsigned)(KEY_UP | KEY_DOWN);
    }
    if (!g_focus && in.keys & KEY_RIGHT && at + 1 < have) g_ctl = at + 1;
    if (!g_focus && in.keys & KEY_LEFT && at > 0) { g_ctl = at - 1; in.keys &= ~(unsigned)KEY_LEFT; }
    if (in.keys & KEY_LEFT) g_focus = 1;
    if (in.keys & KEY_RIGHT || (g_focus && in.keys & KEY_A)) { g_focus = 0; in.keys &= ~(unsigned)KEY_A; }
    int step = in.keys & KEY_UP ? -1 : in.keys & KEY_DOWN ? 1 : 0;
    if (g_focus) { if (step) open_page(g_page + step); }
    else if (g_page == P_LOG) g_top[P_LOG] += step * 5;
    else if (step && g_sel[g_page] + step >= 0 && g_sel[g_page] + step < g_count) g_sel[g_page] += step;
    for (int i = 0; tap && i < PAGES; i++) if (in_rect(nav_rect(i), in.x, in.y)) { open_page(i); g_focus = 0; tap = false; }
    if (g_page == P_LOG) { if ((in.keys & KEY_A && !g_focus) || (tap && in_rect(EXPORT_RECT, in.x, in.y))) export_logs(); return true; }
    int sel = g_sel[g_page];
    for (int i = 0; tap && i < g_count; i++) if ((strip(i) || (i >= g_top[g_page] && i < below() && in.y >= list_y() && in.y < list_y() + room())) && in_rect(row_rect(i), in.x, in.y)) {
        g_sel[g_page] = sel = i;
        g_focus = 0;
        g_unseen = false;
        int m = buttons(&g_rows[i], c);
        if (!m) in.keys |= KEY_A;
        for (int j = 0; j < m; j++) { rect k = ctl_rect(row_rect(i), &g_rows[i], &c[j]); if (in.x >= k.x - 4 && in.x < k.x + k.w + 4) { was = g_page * ROWS_MAX + i; g_ctl = j; in.keys |= KEY_A; } }
    }
    if (was != g_page * ROWS_MAX + sel) g_ctl = -1;
    float pos = list_pos(), to = pos; // the chosen row is seen whole
    if (!strip(sel) && to < (float)((sel / cols() + 1) * pitch() - room())) to = (float)((sel / cols() + 1) * pitch() - room());
    if (!strip(sel) && to > (float)(sel / cols() * pitch())) to = (float)(sel / cols() * pitch());
    if (to > list_end()) to = list_end();
    if (to != pos) list_to(to);
    if (in.keys & KEY_A && sel < g_count) press(&g_rows[sel]);
    else if ((g_page == P_APPS || g_page == P_STORE) && !g_finger.held && !g_finger.glide) for (int i = g_top[g_page]; i < g_count && i < below(); i++) if ((g_rows[i].what == R_APP || g_rows[i].what == R_STORE) && !g_rows[i].looked) {
        row *r = &g_rows[i];
        if (r->what == R_STORE && (r->icon = fit(store_icon(&g_store[r->id], ART)))) { r->looked = true; g_dirty = true; }
        else if (r->what == R_APP || r->act) read_icon(r); else r->looked = true;
        break;
    }
    if (g_page == P_GAMES && !g_tab.on && !g_dlg.open && !(in.keys & KEY_A) && !g_finger.held && !g_finger.glide) for (int i = g_top[g_page]; i < g_count && i < below(); i++) if (g_rows[i].what == R_GAME && !g_rows[i].looked) {
        bool first = !g_rows[i].made;
        game_icon(&g_rows[i]);
        g_rows[i].made = 1;
        if (first) break; // one file between two frames; the console's answers cost nothing
    }
    return !g_over;
}

static void size_text(uint64_t n, char *o, size_t cap) {
    if (n >= 1000000000) snprintf(o, cap, "%.2f GB", (double)n / 1e9);
    else if (n >= 1000000) snprintf(o, cap, "%.1f MB", (double)n / 1e6);
    else snprintf(o, cap, "%u KB", (unsigned)((n + 999) / 1000));
}
static float hint(float x, const char *key, const char *text) {
    int w = (int)gfx_width(key, 17) + 16;
    if (w < 28) w = 28;
    gfx_round((rect){(int)x, SCREEN_H - 43, w, 28}, 14, LINE);
    gfx_center((int)x + w / 2, SCREEN_H - 29, 17, INK, 0, key);
    gfx_text(x + (float)w + 9, SCREEN_H - 29, 18, DIM, 0, text);
    return x + (float)w + 9 + gfx_width(text, 18) + (g_page == P_APPS && !g_mode ? 20 : 30); // the page with the most of them
}
static void draw_home(void) {
    rect c = {X0, 96, W0, 180};
    char t[200];
    gfx_round(c, 12, CARD);
    if (g_st.activity) {
        static const char *const WHAT[] = {"", "Receiving", "Sending", "Checking", "Copying"};
        char a[32], b[32], s[32];
        double p = g_st.total ? (double)g_st.done / (double)g_st.total : 0;
        if (p > 1) p = 1;
        snprintf(t, sizeof t, "%s%s", WHAT[g_st.activity <= 4 ? g_st.activity : 0], g_st.activity > 2 ? "" : usb_state() == USB_LINKED ? " via USB cable" : " via network");
        gfx_text((float)c.x + 26, c.y + 36, 20, ACCENT_INK, 0, t);
        snprintf(t, sizeof t, "%d%%", (int)(p * 100));
        gfx_text((float)(c.x + c.w - 26) - gfx_width(t, 30), c.y + 40, 30, INK, 0, t);
        gfx_text((float)c.x + 26, c.y + 74, 26, INK, c.w - 52, base(g_file));
        gfx_round((rect){c.x + 26, c.y + 106, c.w - 52, 12}, 6, LINE);
        if (p > .01) gfx_round((rect){c.x + 26, c.y + 106, (int)((c.w - 52) * p), 12}, 6, ACCENT);
        size_text(g_st.done, a, sizeof a);
        size_text(g_st.total, b, sizeof b);
        size_text((uint64_t)g_rate, s, sizeof s);
        if (g_rate > 0) {
            unsigned left = (unsigned)((double)(g_st.total - (g_st.done < g_st.total ? g_st.done : g_st.total)) / g_rate) + 1;
            if (left < 90) snprintf(t, sizeof t, "%s of %s   %s/s   %u seconds left", a, b, s, left);
            else snprintf(t, sizeof t, "%s of %s   %s/s   %u minutes left", a, b, s, (left + 30) / 60);
        } else snprintf(t, sizeof t, "%s of %s", a, b);
        gfx_text((float)c.x + 26, c.y + 146, 19, DIM, c.w - 52, t);
        return;
    }
    // One card for both ways in: the cable when it is linked, else the network.
    bool up = g_state == PLUG_RUNNING, used = g_has_st && g_st.clients;
    int usb = usb_state();
    const char *state, *head, *more;
    if (!up) {
        state = "Not ready"; head = "The helper is not running";
        more = g_there ? "Start it below." : "Install it below.";
    } else if (usb == USB_LINKED) {
        state = "Ready"; head = "Connected via USB cable"; more = "Keep this app open while you use the cable.";
    } else if (usb == USB_CABLE) {
        state = "USB cable plugged in"; head = "Open nx2upload on your computer"; more = "It connects by itself. Keep this app open while you use the cable.";
    } else if (g_net) {
        state = used ? "Connected via network" : "Ready to connect"; head = g_addr;
        more = used ? "You can close this app. The connection stays." : "nx2upload on your computer finds this address by itself. Or undock and connect a USB cable at the bottom.";
    } else {
        state = "Not connected"; head = "Connect a USB cable or Wi-Fi";
        more = usb == USB_FAILED ? "The USB port is not available, see the Log page. For Wi-Fi, turn airplane mode off." : "Cable: undock, and use the port at the bottom. Wi-Fi: turn airplane mode off.";
    }
    gfx_round((rect){c.x + 28, c.y + 30, 12, 12}, 6, up && (g_net || usb >= USB_CABLE) ? GOOD : WARN);
    gfx_text((float)c.x + 52, c.y + 36, 20, DIM, 0, state);
    gfx_text((float)c.x + 26, c.y + 90, head == g_addr ? 50 : 34, INK, c.w - 52, head);
    gfx_text((float)c.x + 26, c.y + 142, 19, DIM, c.w - 52, more);
}
static void many(uint64_t n, char *o, size_t cap) { // 950, 1.4K, 52K, 1.2M. Not known: a dash
    if (!n) snprintf(o, cap, "\xe2\x80\x93");
    else if (n < 1000) snprintf(o, cap, "%d", (int)n);
    else { bool m = n >= 999500; double v = (double)n / (m ? 1e6 : 1e3); snprintf(o, cap, v < 9.95 ? "%.1f%c" : "%.0f%c", v, m ? 'M' : 'K'); }
}
static void letter(const row *r, rect p, int size) { // instead of a picture
    char s[8];
    size_t k = 1;
    while ((r->title[k] & 0xc0) == 0x80 && k < 4) k++;
    snprintf(s, sizeof s, "%.*s", (int)k, r->title);
    gfx_round(p, 8, LINE);
    gfx_center(p.x + p.w / 2, p.y + p.h / 2, size, DIM, 0, s);
}
static void draw_tile(const row *r, rect b, bool on) {
    int x = b.x + (b.w - ART) / 2;
    char s[64], n[24];
    uint32_t tone = DIM;
    if (on) gfx_round((rect){b.x - 3, b.y - 3, b.w + 6, b.h + 6}, 12, ACCENT);
    gfx_round(b, 10, on ? LIT : CARD);
    if (r->icon) gfx_image(x, b.y + 12, ART, ART, r->icon); else letter(r, (rect){x, b.y + 12, ART, ART}, 48);
    gfx_text((float)x, b.y + 157, 17, INK, ART, r->title);
    size_text(r->size, n, sizeof n);
    const update *u = r->what == R_APP ? update_of(r->path) : NULL;
    if (u || r->act == 2) { snprintf(s, sizeof s, r->when && r->what == R_STORE ? "Waiting" : "Update"); tone = ACCENT_INK; }
    else if (r->what == R_STORE && r->act) { snprintf(s, sizeof s, "Installed"); tone = GOOD; }
    else snprintf(s, sizeof s, "%s", r->ver[0] ? r->ver : r->what == R_STORE ? "" : n);
    gfx_text((float)x, b.y + 179, 15, tone, ART, s);
}
static void draw_rows(void) {
    int all = listed();
    bool more = list_end() > 0;
    if (more) gfx_clip(list_y() - (grid() ? 4 : 0), list_y() + room()); // a tile has its frame around it
    for (int i = g_top[g_page]; i < all && i < below(); i++) {
        row *r = &g_rows[i];
        rect b = row_rect(i);
        bool on = !g_focus && !g_unseen && !g_typing && i == g_sel[g_page];
        if (grid()) { draw_tile(r, b, on); continue; }
        gfx_round(b, 10, on ? LIT : CARD);
        if (on) gfx_round((rect){b.x, b.y + 12, 4, b.h - 24}, 2, ACCENT);
        int right = b.x + b.w - 22;
        control c[3];
        int m = controls(r, c), pick = on ? chosen(r) : -1;
        for (int j = 0; j < m; j++) {
            rect k = ctl_rect(b, r, &c[j]);
            int mid = k.y + k.h / 2;
            if (c[j].act != D_AUTO) {
                gfx_round(k, 8, j == pick ? ACCENT : LINE);
                int icon = ctl_icon(r, &c[j]);
                if (icon) gfx_icon(k.x + k.w / 2 - 12, mid - 12, 24, j == pick ? ON : icon == I_UPDATE ? ACCENT_INK : INK, ICONS[icon].at, ICONS[icon].count);
                else gfx_center(k.x + k.w / 2, mid, 19, j == pick ? ON : INK, 0, c[j].label);
            } else {
                if (j == pick) { gfx_round((rect){k.x + k.w - 58, mid - 19, 62, 38}, 19, INK); gfx_round((rect){k.x + k.w - 56, mid - 17, 58, 34}, 17, LIT); }
                gfx_round((rect){k.x + k.w - 54, mid - 15, 54, 30}, 15, r->sw ? ACCENT : LINE);
                gfx_round((rect){r->sw ? k.x + k.w - 27 : k.x + k.w - 51, mid - 12, 24, 24}, 12, RGB(255, 255, 255));
                gfx_text((float)k.x, mid, 17, j == pick ? INK : DIM, 0, c[j].label);
            }
            if (k.x - 16 < right) right = k.x - 16;
        }
        if (r->what == R_APP) right = b.x + b.w - 22 - CTLS_W(3) - 16; // the columns stay in line without an update
        if (r->button[0]) {
            int w = r->what == R_GAME ? 112 : (int)gfx_width(r->button, 19) + 36; // games: one width, for the columns
            gfx_round((rect){right - w, b.y + 14, w, b.h - 28}, 8, on ? ACCENT : LINE);
            gfx_center(right - w / 2, b.y + b.h / 2, 19, on ? ON : INK, 0, r->button);
            right -= w + 16;
        }
        if (r->sw >= 0 && !m) {
            gfx_round((rect){right - 54, b.y + b.h / 2 - 15, 54, 30}, 15, r->sw ? ACCENT : LINE);
            gfx_round((rect){r->sw ? right - 27 : right - 51, b.y + b.h / 2 - 12, 24, 24}, 12, RGB(255, 255, 255));
            right -= 70;
        }
        int x = b.x + 22;
        const char *mark = "";
        if (r->what == R_APP || r->what == R_STORE || r->what == R_GAME) { // name, version and size in columns
            char s[32];
            x = b.x + 12;
            if (r->icon) gfx_image(x, b.y + (b.h - ICON) / 2, ICON, ICON, r->icon);
            else letter(r, (rect){x, b.y + (b.h - ICON) / 2, ICON, ICON}, 24);
            x += ICON + 14;
            if (r->what == R_STORE) {
                const store_app *a = &g_store[r->id];
                mark = r->act == 2 ? "Update" : r->act ? "Installed" : "";
                many(a->stars, s, sizeof s);
                gfx_text((float)right - gfx_width(s, 18), b.y + b.h / 2, 18, DIM, 0, s);
                many(a->downloads, s, sizeof s);
                gfx_text((float)right - 88 - gfx_width(s, 18), b.y + b.h / 2, 18, DIM, 0, s);
                gfx_text((float)right - 292, b.y + b.h / 2, 18, r->act == 2 ? ACCENT_INK : DIM, 108, r->ver);
                right -= 304;
            } else if (r->what == R_APP) {
            size_text(r->size, s, sizeof s);
            gfx_text((float)right - gfx_width(s, 18), b.y + b.h / 2, 18, DIM, 0, s);
            const update *u = update_of(r->path);
            gfx_text((float)right - 194, b.y + b.h / 2, 18, u || r->act == 2 ? ACCENT_INK : DIM, 96, r->act == 2 ? g_store[r->id].version : u ? u->tag : r->ver);
            right -= 206;
            } else {
                size_text(r->size, s, sizeof s);
                gfx_text((float)right - gfx_width(s, 18), b.y + b.h / 2, 18, DIM, 0, s);
                gfx_text((float)right - 194, b.y + b.h / 2, 18, DIM, 96, r->ver);
                if (r->played) day(r->played, true, s, sizeof s); else snprintf(s, sizeof s, "\xe2\x80\x93");
                gfx_text((float)right - 334, b.y + b.h / 2, 18, DIM, 130, s);
                right -= 346;
            }
        }
        if (r->what == R_SAVE && r->ver[0]) { // user and size, origin, created, last saved
            char s[32];
            int e = b.x + b.w - 22 - 372;
            day(r->when, true, s, sizeof s);
            gfx_text((float)e - 126, b.y + b.h / 2, 16, INK, 126, s);
            day(r->made, false, s, sizeof s);
            gfx_text((float)e - 246, b.y + b.h / 2, 16, DIM, 116, s);
            gfx_text((float)e - 336, b.y + b.h / 2, 16, DIM, 86, r->ver);
            right = e - 344;
        }
        int badge = mark[0] ? (int)gfx_width(mark, 15) + 18 : 0, room_for = right - x - (badge ? badge + 10 : 0);
        gfx_text((float)x, b.y + 21, 22, INK, room_for, r->title);
        if (badge) { // beside the name, as on the computer
            int w = (int)gfx_width(r->title, 22);
            rect p = {x + (w < room_for ? w : room_for) + 10, b.y + 10, badge, 22};
            gfx_round(p, 11, LINE);
            gfx_center(p.x + p.w / 2, p.y + p.h / 2, 15, r->act == 2 ? ACCENT_INK : GOOD, 0, mark);
        }
        gfx_text((float)x, b.y + 47, 17, r->tone, right - x, r->text);
    }
    gfx_clip(0, SCREEN_H);
    if (g_page == P_GAMES && !g_tab.on && g_scanned && !all) gfx_text(X0, list_y() + 30, 20, DIM, W0, "No game matches.");
    if (!g_count) gfx_text(X0, list_y() + 30, 20, DIM, W0, g_page == P_STORE ? !g_stores ? g_live.running ? "Loading the list" : "There is no list yet. Connect the console to the internet, or to nx2upload on your computer." : g_filter == F_UPDATES && !g_fresh ? "Everything is up to date." : "No app matches." : g_page == P_APPS ? g_mode == A_TRASH ? "No app is in the trash." : g_mode ? "This folder is empty." : g_find[0] ? "No app matches." : "No homebrew was found in /switch." : g_tab.on ? "There is no save of this game." : g_page == P_GAMES ? "No NUP, NSP or XCI was found. Send one to /games from your computer." : "No plugins were found.");
    if (anew(all)) { // an outline and a plus: not one of the saves
        row *r = &g_rows[all];
        rect b = row_rect(all);
        bool on = !g_focus && !g_unseen && all == g_sel[g_page];
        control c[3];
        controls(r, c);
        rect k = ctl_rect(b, r, &c[0]);
        int mid = b.y + b.h / 2;
        gfx_round(b, 10, on ? ACCENT : LINE);
        gfx_round((rect){b.x + 2, b.y + 2, b.w - 4, b.h - 4}, 8, on ? LIT : BG);
        gfx_round((rect){b.x + 20, mid - 18, 36, 36}, 18, on ? ACCENT : LINE);
        gfx_fill((rect){b.x + 30, mid - 1, 16, 2}, on ? ON : INK);
        gfx_fill((rect){b.x + 37, mid - 8, 2, 16}, on ? ON : INK);
        gfx_text((float)b.x + 72, b.y + 22, 21, INK, k.x - b.x - 88, r->title);
        gfx_text((float)b.x + 72, b.y + 47, 17, DIM, k.x - b.x - 88, r->text);
        gfx_round(k, 8, on ? ACCENT : LINE);
        gfx_center(k.x + k.w / 2, k.y + k.h / 2, 19, on ? ON : INK, 0, c[0].label);
    } else if (all < g_count) {
        row *r = &g_rows[all];
        rect b = row_rect(all);
        bool on = !g_focus && !g_unseen && all == g_sel[g_page];
        int mid = b.y + b.h / 2, right = b.x + b.w;
        gfx_round((rect){b.x, b.y, b.w, 1}, 0, LINE);
        gfx_round((rect){right - 44, mid - 12, 44, 24}, 12, r->sw ? ACCENT : LINE);
        gfx_round((rect){r->sw ? right - 22 : right - 42, mid - 10, 20, 20}, 10, RGB(255, 255, 255));
        gfx_text((float)b.x, mid, 18, on ? ACCENT_INK : INK, 0, r->title);
        gfx_text((float)b.x + gfx_width(r->title, 18) + 18, mid, 16, DIM, right - 64 - b.x - (int)gfx_width(r->title, 18) - 18, r->text);
        if (on) gfx_round((rect){b.x, b.y, (int)gfx_width(r->title, 18), 3}, 1, ACCENT);
    }
    if (more) {
        int h = room() - 8, k = h * room() / (lines(all) * pitch());
        gfx_round((rect){SCREEN_W - 22, list_y() + (int)((float)(h - k) * list_pos() / list_end()), 5, k}, 2, LINE);
    }
}
static void draw_log(void) {
    int last = g_log_lines - LOG_LINES, *top = &g_top[P_LOG], i = 0;
    if (*top > last) *top = last;
    if (*top < 0) *top = 0;
    if (!g_log || !*g_log) { gfx_text(X0, 126, 20, DIM, W0, "The helper has not written a log yet."); return; }
    gfx_round((rect){X0 - 12, 88, W0 + 24, SCREEN_H - 88 - 60}, 10, CARD);
    char line[400];
    for (char *p = g_log; *p; i++) {
        size_t n = strcspn(p, "\n");
        if (i >= *top && i < *top + LOG_LINES) {
            snprintf(line, sizeof line, "%.*s", (int)(n < sizeof line ? n : sizeof line - 1), p);
            gfx_text(X0 + 4, 106 + (i - *top) * 21, 16, strstr(line, "error") || strstr(line, "cannot") ? WARN : INK, W0 - 8, line);
        }
        p += n + (p[n] == '\n');
    }
}
void app_draw(uint32_t *px, size_t stride) {
    g_dirty = false;
    gfx_frame(px, stride);
    gfx_fill((rect){0, 0, SCREEN_W, SCREEN_H}, BG);
    gfx_fill((rect){0, 0, NAV_W, SCREEN_H}, SIDE);
    gfx_image(26, 28, LOGO_SIZE, LOGO_SIZE, LOGO);
    gfx_text(26 + LOGO_SIZE + 12, 39, 21, INK, NAV_W - 26 - LOGO_SIZE - 20, "nx2upload");
    gfx_text(26 + LOGO_SIZE + 12, 61, 16, DIM, NAV_W - 26 - LOGO_SIZE - 20, "Companion");
    gfx_fill((rect){24, nav_rect(P_PLUGINS).y - 9, NAV_W - 48, 1}, LINE);
    for (int i = 0; i < PAGES; i++) {
        rect r = nav_rect(i);
        if (i == g_page) gfx_round(r, 9, LIT);
        if (i == g_page && g_focus) gfx_round((rect){r.x, r.y + 10, 4, r.h - 20}, 2, ACCENT);
        gfx_icon(r.x + 16, r.y + r.h / 2 - 12, 24, i == g_page ? ACCENT_INK : DIM, ICONS[i].at, ICONS[i].count);
        gfx_text((float)r.x + 52, r.y + r.h / 2, 21, i == g_page ? ACCENT_INK : INK, 0, TITLES[i]);
    }
    { char t[60]; snprintf(t, sizeof t, "Version %.20s%s%.12s", sys_version(), *SHOWN_BUILD ? "  " : "", SHOWN_BUILD); gfx_text(30, SCREEN_H - 29, 16, DIM, 0, t); }
    gfx_text(X0, g_tab.on ? 40 : 48, 28, INK, g_tab.on ? W0 - 130 : 0, g_tab.on ? g_tab.title : TITLES[g_page]);
    if (g_page == P_PLUGINS) { // which kaiHEN this is
        const kaihen_build *b = &g_kaihen;
        char s[220], owner[64] = "";
        if (b->repo[0]) snprintf(owner, sizeof owner, "%.*s", (int)strcspn(b->repo, "/"), b->repo);
        if (b->newest[0]) snprintf(s, sizeof s, "%.38s by %.60s.  %.38s is out: update it on your computer.", b->tag, owner, b->newest);
        else if (owner[0]) snprintf(s, sizeof s, "%.38s by %.60s", b->tag, owner);
        else snprintf(s, sizeof s, "%.38s", b->version[0] ? b->version : "Unknown version");
        float x = X0 + gfx_width(TITLES[P_PLUGINS], 28) + 18;
        gfx_text(x, 51, 18, b->newest[0] ? ACCENT_INK : DIM, (int)(X0 + W0 - x), s);
    }
    if (g_tab.on) {
        int e = X0 + W0 - 22 - 372;
        int saves = listed();
        char t[120];
        if (saves) snprintf(t, sizeof t, "Choose the save to play.  %d save%s, and a copy is kept before the game starts.", saves, saves == 1 ? "" : "s");
        else snprintf(t, sizeof t, "There is no save to choose.");
        gfx_text(X0, 74, 18, DIM, W0 - 130, t);
        gfx_fill((rect){X0, 104, W0, 1}, LINE);
        if (saves) {
            gfx_text(X0 + 22, 138, 16, DIM, 0, "User");
            gfx_text((float)e - 336, 138, 16, DIM, 0, "Origin");
            gfx_text((float)e - 246, 138, 16, DIM, 0, "Created");
            gfx_text((float)e - 126, 138, 16, DIM, 0, "Last saved");
        }
        gfx_round(TRASH_RECT, 9, LINE);
        gfx_center(TRASH_RECT.x + TRASH_RECT.w / 2, TRASH_RECT.y + TRASH_RECT.h / 2, 18, INK, 0, "Back");
    }
    if (g_page == P_APPS) {
        static const char *const SORTS[] = {"Sort: name", "Sort: size", "Sort: newest"};
        if (g_apps_cut) gfx_text(X0 + 90, 50, 17, WARN, W0 - 580, "Only the first 1024 are listed");
        if (!g_mode) {
            gfx_round(SORT_RECT, 9, LINE);
            gfx_center(SORT_RECT.x + SORT_RECT.w / 2, SORT_RECT.y + SORT_RECT.h / 2, 18, INK, 0, SORTS[g_sort]);
            gfx_round(LOOK_RECT, 9, LINE);
            gfx_center(LOOK_RECT.x + LOOK_RECT.w / 2, LOOK_RECT.y + LOOK_RECT.h / 2, 18, INK, 0, "Look for updates");
            if (g_count && !grid()) { int e = X0 + W0 - 22 - CTLS_W(3) - 16; gfx_text(X0 + 76, 146, 16, DIM, 0, "App"); gfx_text((float)e - 194, 146, 16, DIM, 0, "Version"); gfx_text((float)e - gfx_width("Size", 16), 146, 16, DIM, 0, "Size"); }
        } else gfx_text(X0, 98, 17, DIM, W0, "Deleted apps. Other deleted files are in the trash on your computer.");
        gfx_round(TRASH_RECT, 9, LINE);
        gfx_center(TRASH_RECT.x + TRASH_RECT.w / 2, TRASH_RECT.y + TRASH_RECT.h / 2, 18, INK, 0, g_mode ? "Back" : "Trash");
    }
    if (g_page == P_GAMES && !g_tab.on) {
        gfx_round(ORDER_RECT, 9, LINE);
        gfx_center(ORDER_RECT.x + ORDER_RECT.w / 2, ORDER_RECT.y + ORDER_RECT.h / 2, 18, INK, 0, g_games_by == G_PLAYED ? "Sort: played" : g_games_by == G_SIZE ? "Sort: size" : "Sort: name");
        if (listed() && !grid()) { int e = X0 + W0 - 22 - 112 - 16; gfx_text(X0 + 76, 146, 16, DIM, 0, "Game"); gfx_text((float)e - 334, 146, 16, DIM, 0, "Last played"); gfx_text((float)e - 194, 146, 16, DIM, 0, "Version"); gfx_text((float)e - gfx_width("Size", 16), 146, 16, DIM, 0, "Size"); }
    }
    if (bar()) {
        static const char *const SHELF[FILTERS] = {"All", "Installed", "Updates Pending"}, *const GAMES[FILTERS] = {"All", "Games", "Updates and add-ons"};
        const char *const *SHOW = g_page == P_GAMES ? GAMES : SHELF;
        char t[120];
        for (int i = 0; i < FILTERS; i++) {
            rect f = filter_rect(i);
            gfx_round(f, 9, i == filter_now() ? ACCENT : LINE);
            if (g_page != P_GAMES && i == F_UPDATES && g_fresh) snprintf(t, sizeof t, "%s  %d", SHOW[i], g_fresh); else snprintf(t, sizeof t, "%s", SHOW[i]);
            gfx_center(f.x + f.w / 2, f.y + f.h / 2, 18, i == filter_now() ? ON : INK, 0, t);
        }
        rect f = FIND_RECT;
        gfx_round(f, 9, g_typing ? ACCENT : LINE);
        gfx_round((rect){f.x + 2, f.y + 2, f.w - 4, f.h - 4}, 7, CARD);
        snprintf(t, sizeof t, "%s%s", g_find[0] || g_typing ? g_find : g_page == P_GAMES ? "Search games" : "Search apps", g_typing ? "|" : "");
        gfx_text((float)f.x + 16, f.y + f.h / 2, 18, g_find[0] || g_typing ? INK : DIM, f.w - 32, t);
        int other = g_grid ? I_LIST : P_APPS; // what it changes to
        gfx_round(VIEW_RECT, 9, LINE);
        gfx_icon(VIEW_RECT.x + 8, VIEW_RECT.y + 8, 24, INK, ICONS[other].at, ICONS[other].count);
    }
    if (g_page == P_STORE) {
        char t[120], d[32];
        gfx_round(KIND_RECT, 9, LINE);
        gfx_center(KIND_RECT.x + KIND_RECT.w / 2, KIND_RECT.y + KIND_RECT.h / 2, 18, INK, 0, KINDS[g_kind]);
        gfx_round(ORDER_RECT, 9, LINE);
        gfx_center(ORDER_RECT.x + ORDER_RECT.w / 2, ORDER_RECT.y + ORDER_RECT.h / 2, 18, INK, 0, g_order == O_NAME ? "Sort: name" : g_order == O_STARS ? "Sort: stars" : "Sort: popular");
        if (g_count && !grid()) {
            int e = X0 + W0 - 22 - CTLS_W(2) - 16;
            gfx_text(X0 + 76, 146, 16, DIM, 0, "App");
            gfx_text((float)e - 292, 146, 16, DIM, 0, "Version");
            gfx_text((float)e - 88 - gfx_width("Downloads", 16), 146, 16, DIM, 0, "Downloads");
            gfx_text((float)e - gfx_width("Stars", 16), 146, 16, DIM, 0, "Stars");
        }
        if (g_stores) {
            day(g_store_at, false, d, sizeof d);
            bool newest = g_net && g_live.at && !g_live.why; // nothing to say about it then
            snprintf(t, sizeof t, "%d app%s%s%s", g_count, g_count == 1 ? "" : "s", g_live.running ? ".  Loading the newest list" : newest ? "" : ".  Saved list, ", g_live.running || newest ? "" : d);
            gfx_text(X0 + 92, 50, 17, DIM, W0 - 330 - 110, t);
        }
    }
    if (g_page == P_HOME) draw_home();
    if (g_page == P_LOG) draw_log(); else draw_rows();
    if (g_typing) draw_keys();
    float x = X0;
    if (g_typing) x = hint(hint(hint(x, "A", "Type"), "B", "Delete"), "Y", "Done");
    else if (g_page != P_LOG && g_count) {
        const row *r = &g_rows[g_sel[g_page]];
        control c[3];
        int m = g_focus || g_unseen ? 0 : buttons(r, c), k = m ? chosen(r) : 0;
        x = hint(x, "A", m && ctl_icon(r, &c[k]) ? c[k].label : "Choose");
    }
    if (bar() && !g_typing) {
        x = hint(hint(hint(x, "Y", "Search"), "X", "Sort"), "LS", g_grid ? "List" : "Grid");
        if (g_page == P_APPS) x = hint(hint(x, "-", "Updates"), "RS", "Trash"); else if (g_page == P_STORE) x = hint(x, "-", "Category");
        x = hint(hint(x, "ZL", "") - 34, "ZR", "Filter");
    }
    if ((g_page == P_APPS && g_mode) || g_tab.on) x = hint(x, "B", "Back");
    if (g_page == P_LOG) {
        gfx_round(EXPORT_RECT, 9, ACCENT);
        gfx_center(EXPORT_RECT.x + EXPORT_RECT.w / 2, EXPORT_RECT.y + EXPORT_RECT.h / 2, 20, ON, EXPORT_RECT.w - 16, "Export logs");
        x = hint(hint(x, "A", "Export logs"), "Up / Down", "Scroll");
    }
    if (!g_typing) {
        x = hint(x, "L", "");
        x = hint(x - 34, "R", "Page");
        hint(x, "+", "Close");
    }
    if (g_job.running) {
        gfx_shade(150);
        rect d = dlg_rect();
        gfx_round(d, 16, CARD);
        char t[700];
        if (g_job.web) { // it can take long, so it shows how far it is and can be stopped
            uint64_t done = g_up_job.done, total = g_up_job.total;
            int at = g_up_job.at, of = g_up_job.of;
            double p = g_job.web == WEB_LOOK ? (of ? (double)at / of : 0) : total ? (double)done / (double)total : 0;
            gfx_center(d.x + d.w / 2, d.y + 70, 30, INK, d.w - 60, g_up_job.stop ? "Stopping" : g_job.web == WEB_LOOK ? "Asking GitHub" : g_job.web == WEB_SHOP && !g_job.name[0] ? "Installing" : "Updating");
            snprintf(t, sizeof t, "%d of %d", at < of ? at + 1 : of, of);
            gfx_center(d.x + d.w / 2, d.y + 118, 20, DIM, d.w - 60, of ? t : "Connecting");
            gfx_round((rect){d.x + 60, d.y + 160, d.w - 120, 12}, 6, LINE);
            if (p > .01) gfx_round((rect){d.x + 60, d.y + 160, (int)((d.w - 120) * (p > 1 ? 1 : p)), 12}, 6, ACCENT);
            gfx_round(STOP_RECT, 9, LINE);
            gfx_center(STOP_RECT.x + STOP_RECT.w / 2, STOP_RECT.y + STOP_RECT.h / 2, 20, INK, 0, "Stop");
        } else {
            snprintf(t, sizeof t, g_job.save ? (g_job.act == ASK_CLEAR ? "Deleting the save" : "Copying the save to HOME") : g_job.reload ? "Reloading kaiHEN" : g_job.act == ACT_STOP ? "Stopping %s" : g_job.act == ACT_RESTART ? "Restarting %s" : "Starting %s", g_job.name);
            gfx_center(d.x + d.w / 2, d.y + 110, 30, INK, d.w - 60, t);
            gfx_center(d.x + d.w / 2, d.y + 160, 20, DIM, d.w - 60, g_job.reload ? "This can take a minute. Do not turn the console off." : "This takes a few seconds.");
            for (int i = 0; i < 3; i++) gfx_round((rect){d.x + d.w / 2 - 34 + i * 28, d.y + 220, 12, 12}, 6, (int)(sys_ms() / 300 % 3) == i ? ACCENT : LINE);
        }
    } else if (g_dlg.open) {
        gfx_shade(150);
        rect d = dlg_rect();
        gfx_round(d, 16, CARD);
        gfx_text((float)d.x + 30, d.y + 48, 29, INK, d.w - 60, g_dlg.title);
        gfx_wrap(d.x + 30, d.y + 86, d.w - 60, 21, DIM, g_dlg.text);
        for (int i = 0; i < g_dlg.count; i++) {
            rect b = btn_rect(i);
            gfx_round(b, 10, i == g_dlg.sel ? ACCENT : LINE);
            gfx_center(b.x + b.w / 2, b.y + b.h / 2, 21, i == g_dlg.sel ? ON : INK, b.w - 20, g_dlg.b[i]);
        }
    }
}
