// SPDX-License-Identifier: GPL-3.0-or-later
// nx2app-host <folder> <font.ttf> <out folder> <script>: the console app on a computer. It runs
// the real helper in the same program, so that its status is the real one. The script has one
// letter per step: u d l r a b x y L R + - are buttons, . waits 100 ms, w waits for the end of a job,
// c changes the console's theme, t<x>,<y>; taps, s saves the screen as a numbered .ppm, = prints what the program did.
#ifndef __SWITCH__
#include "../source/fast.h"
#include "../source/platform.h"
#include "../source/platform_host.h"
#include "../source/server.h"
#include "app.h"
#include "gfx.h"
#include "usb.h"
#include <arpa/inet.h>
#include <fcntl.h>
#include <time.h>
#include <errno.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

static char g_root[512], g_launch[1024];
static volatile bool g_quit;
static plat_thread *g_helper;
static char g_running[512] = "|"; // |name|name|
static int g_port;
static uint64_t g_since; // a real helper starts at 0 each time, this one is a thread of the same program

const char *sys_root(void) { return g_root; }
void sys_random(void *o, size_t n) { plat_random(o, n); }
const char *sys_version(void) { return getenv("APP_VERSION") ? getenv("APP_VERSION") : NX2D_VERSION; }
uint64_t sys_ms(void) { return plat_now_ms(); }
bool sys_local_time(int64_t *o) { return plat_local_time(o); }
int sys_users(char (*o)[33], int max) { if (max < 2) return 0; strcpy(o[0], "Ann"); strcpy(o[1], "Zoë"); return 2; }
bool sys_address(char *o, size_t n) { if (getenv("NO_NET")) return false; snprintf(o, n, "192.168.1.20"); return true; }
const char *sys_self(void) { return getenv("SELF") ? getenv("SELF") : ""; }
const char *sys_plugin_step(void) { return "reading the plugin's file"; }
static bool g_light;
bool sys_light(void) { return g_light; }
bool sys_hen(void) { return !getenv("NO_HEN"); }
static void serve(void *a) { (void)a; if (nx2d_guard_begin()) { nx2d_guard_ok(); nx2d_fast_wanted(); nx2d_serve(g_port, 0, &g_quit); } }
int sys_plugin_state(const char *n) { char k[80]; snprintf(k, sizeof k, "|%s|", n); return strstr(g_running, k) ? PLUG_RUNNING : PLUG_STOPPED; }
uint32_t sys_plugin_action(const char *n, int act, bool *still) {
    char k[80], *p;
    *still = false;
    snprintf(k, sizeof k, "|%s|", n);
    plat_sleep_ms(300);
    if (getenv("PLUGIN_FAILS")) return 0x1234;
    static bool failed; // PLUGIN_ONCE: the first action ends with this result
    if (getenv("PLUGIN_ONCE") && !failed) { failed = true; return (uint32_t)strtoul(getenv("PLUGIN_ONCE"), NULL, 16); }
    printf("action %s %d\n", n, act);
    bool helper = !strcmp(n, "nx2upload");
    if (act != ACT_START && (p = strstr(g_running, k))) {
        memmove(p, p + strlen(n) + 1, strlen(p + strlen(n) + 1) + 1);
        if (helper && g_helper) { g_quit = true; plat_thread_join(g_helper); g_helper = NULL; }
    }
    if (act != ACT_STOP) {
        snprintf(g_running + strlen(g_running), sizeof g_running - strlen(g_running), "%s|", n);
        if (helper) { g_quit = false; g_since = plat_now_ms(); g_helper = plat_thread_start(serve, NULL); plat_sleep_ms(300); }
    }
    return 0;
}
bool sys_helper_status(nx2d_status *o) { if (!g_helper) return false; nx2d_status_get(o); o->uptime_ms = plat_now_ms() - g_since; return true; }
void sys_helper_file(char *o, size_t n) { nx2d_status_name(o, n); }
bool sys_reload(char *t, size_t n, bool *dead) {
    plat_sleep_ms(500);
    *dead = !getenv("RELOAD_REFUSED");
    printf("reload\n");
    snprintf(t, n, *dead ? "2 plugins started." : "kaiHEN is busy. Nothing was changed. Try again.");
    return *dead;
}
int sys_web_port(void) { return getenv("WEB_PORT") ? atoi(getenv("WEB_PORT")) : 0; }
const char *sys_web_root(void) { return getenv("WEB_ROOT"); } // PEM
bool sys_switch2_program(const void *p, size_t n) { return n > 8 && memmem(p, n, "OUN0", 4); }
bool sys_launch(const char *p) { snprintf(g_launch, sizeof g_launch, "%s", p); return true; }

bool sys_play(const char *p) { snprintf(g_launch, sizeof g_launch, "game %s", p); return true; }
// The stand-in's console saves: <folder>/.console/<title ID>/<user>/
#include <dirent.h>
int sys_saves(uint64_t app, sys_save *out, int max) {
    char p[700];
    struct dirent *e;
    int n = 0;
    snprintf(p, sizeof p, "%s/.console/%016llx", g_root, (unsigned long long)app);
    DIR *d = opendir(p);
    while (d && n < max && (e = readdir(d))) {
        if (e->d_name[0] == '.') continue;
        memset(&out[n], 0, sizeof out[n]);
        out[n].app = app;
        out[n].bytes = 1 << 20;
        out[n].saved = 1790000000 + n * 86400;
        snprintf(p, sizeof p, "%s/.console/%016llx/.%s", g_root, (unsigned long long)app, e->d_name); // its save ID
        FILE *f = fopen(p, "r");
        unsigned long long id = 0;
        if (f) { if (fscanf(f, "%llx", &id) != 1) id = 0; fclose(f); }
        out[n].id = id;
        snprintf(out[n++].user, sizeof out[0].user, "%.32s", e->d_name);
    }
    if (d) closedir(d);
    return n;
}
int sys_helper_port(void) { return g_port; }
uint32_t sys_save_open(const sys_save *s, char *folder, size_t cap) {
    static int calls;
    if (getenv("SAVE_FAILS") && ++calls >= atoi(getenv("SAVE_FAILS"))) return 0x1234; // from that call on
    snprintf(folder, cap, "%s/.console/%016llx/%s", g_root, (unsigned long long)s->app, s->user);
    return 0;
}
void sys_save_close(void) {}
void sys_usb(bool on, void (*say)(const char *)) { if (on) usb_start(g_port, say); else usb_stop(); }
unsigned sys_memory_mb(void) { return getenv("MEMORY") ? (unsigned)atoi(getenv("MEMORY")) : 9100; }

static uint32_t g_px[SCREEN_W * SCREEN_H];
// For tests: the helper's listening socket is gone and poll() does not say so, which is what the
// console does when its network goes away.
static void lose_port(int sig) {
    if (sig != SIGUSR1) lose_port(SIGUSR1);
    for (int fd = 3; fd < 200; fd++) {
        struct sockaddr_in a = {0};
        socklen_t n = sizeof a, m = sizeof(int);
        int on = 0, u;
        int kind = 0, z;
        socklen_t k = sizeof kind;
        if (sig != SIGUSR1) { // and the discovery socket always has something, which cannot be read
            if (!getsockopt(fd, SOL_SOCKET, SO_TYPE, &kind, &k) && kind == SOCK_DGRAM && !getsockname(fd, (struct sockaddr *)&a, &n) && ntohs(a.sin_port) == g_port && (z = open("/dev/zero", O_RDONLY)) >= 0) { dup2(z, fd); close(z); }
            continue;
        }
        if (getsockopt(fd, SOL_SOCKET, SO_ACCEPTCONN, &on, &m) || !on || getsockname(fd, (struct sockaddr *)&a, &n) || ntohs(a.sin_port) != g_port) continue;
        if ((u = socket(AF_INET, SOCK_DGRAM, 0)) >= 0) { dup2(u, fd); close(u); }
    }
}
// A signal does not cut it short.
static void rest(void) { struct timespec t = {.tv_nsec = 100000000}; while (nanosleep(&t, &t) < 0 && errno == EINTR) {} }
static void frame(void) { struct timespec t = {.tv_nsec = 16000000}; while (nanosleep(&t, &t) < 0 && errno == EINTR) {} }
int main(int argc, char **argv) {
    if (argc < 5) return 2;
    snprintf(g_root, sizeof g_root, "%s", argv[1]);
    plat_host_root(argv[1]);
    signal(SIGPIPE, SIG_IGN);
    signal(SIGUSR1, lose_port);
    signal(SIGUSR2, lose_port);
    g_port = getenv("PORT") ? atoi(getenv("PORT")) : 28699;
    if (getenv("RUNNING")) snprintf(g_running, sizeof g_running, "%s", getenv("RUNNING"));
    FILE *f = fopen(argv[2], "rb");
    if (!f) return 3;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    rewind(f);
    void *font = malloc((size_t)n);
    if (fread(font, 1, (size_t)n, f) != (size_t)n || !gfx_font(font)) return 4;
    fclose(f);
    g_light = getenv("LIGHT") != NULL;
    app_start();
    int shot = 0;
    bool on = true;
    for (const char *s = argv[4]; *s && on; s++) {
        sys_input in = {0};
        switch (*s) {
        case 'u': in.keys = KEY_UP; break;
        case 'd': in.keys = KEY_DOWN; break;
        case 'l': in.keys = KEY_LEFT; break;
        case 'r': in.keys = KEY_RIGHT; break;
        case 'a': in.keys = KEY_A; break;
        case 'b': in.keys = KEY_B; break;
        case 'L': in.keys = KEY_L; break;
        case 'R': in.keys = KEY_R; break;
        case '+': in.keys = KEY_PLUS; break;
        case '-': in.keys = KEY_MINUS; break;
        case 'x': in.keys = KEY_X; break;
        case 'y': in.keys = KEY_Y; break;
        case 'Z': in.keys = KEY_ZL; break;
        case 'z': in.keys = KEY_ZR; break;
        case 'T': in.keys = KEY_STICK; break;
        case 'G': in.keys = KEY_STICK_L; break;
        case 't': in.touch = true; in.x = (int)strtol(s + 1, (char **)&s, 10); in.y = (int)strtol(s + 1, (char **)&s, 10); s--; on = app_step(in) && on; in.touch = false; break;
        case 'm': { // a finger from x, y1 to y2, lifted there: m600 600 200
            in.touch = true;
            in.x = (int)strtol(s + 1, (char **)&s, 10);
            int from = (int)strtol(s + 1, (char **)&s, 10), to = (int)strtol(s + 1, (char **)&s, 10);
            s--; // the loop goes on to the next one
            for (int i = 0; i <= 10; i++) { in.y = from + (to - from) * i / 10; on = app_step(in) && on; frame(); }
            in.touch = false;
            for (int i = 0; i < 90; i++) { on = app_step(in) && on; frame(); }
            break;
        }
        case 'c': g_light = !g_light; break;
        case '.': rest(); break;
        case 'w': for (int i = 0; i < 14; i++) { rest(); on = app_step(in) && on; } break;
        default: break;
        }
        on = app_step(in);
        app_draw(g_px, SCREEN_W);
        if (*s == 's') {
            char p[600];
            snprintf(p, sizeof p, "%s/%02d.ppm", argv[3], ++shot);
            if ((f = fopen(p, "wb"))) {
                fprintf(f, "P6 %d %d 255\n", SCREEN_W, SCREEN_H);
                for (size_t i = 0; i < SCREEN_W * SCREEN_H; i++) fwrite(&g_px[i], 1, 3, f);
                fclose(f);
            }
        }
    }
    app_end();
    printf("ended %d home %d launch %s\n", !on, app_ends_home(), g_launch);
    fflush(stdout); // the check for leaks at the end can drop what is still held back
    sys_usb(false, NULL);
    if (g_helper) { g_quit = true; plat_thread_join(g_helper); }
    free(font);
    return 0;
}
#endif
