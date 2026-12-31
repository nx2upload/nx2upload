// SPDX-License-Identifier: GPL-3.0-or-later
// The console app's entry and its system calls. It opens the SD card only, through the C library.
#ifdef __SWITCH__
#include "app.h"
#include "gfx.h"
#include "usb.h"
#include "../source/server.h"
#include <kaihen.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <switch.h>

extern u32 __nx_applet_exit_mode; // 1: ends to the HOME Menu, not to the program loader
static Service g_hen, g_helper;
static bool g_has_hen, g_has_helper, g_nifm;
static volatile bool g_closing; // the console wants to close this program

const char *sys_root(void) { return "sdmc:"; }
void sys_random(void *o, size_t n) { randomGet(o, n); }
const char *sys_version(void) { return NX2D_VERSION; }
static char g_self[700];
const char *sys_self(void) { return g_self; }
// Only read. Without an answer the app stays dark.
static bool g_has_set;
bool sys_light(void) {
    static bool light;
    static uint64_t next;
    ColorSetId id;
    if (!g_has_set || sys_ms() < next) return light;
    next = sys_ms() + 1000;
    if (R_SUCCEEDED(setsysGetColorSetId(&id))) light = id == ColorSetId_Light;
    return light;
}
uint64_t sys_ms(void) { return armTicksToNs(armGetSystemTick()) / 1000000; }
bool sys_local_time(int64_t *o) {
    u64 t = 0;
    TimeCalendarTime c;
    TimeCalendarAdditionalInfo i = {0};
    if (R_FAILED(timeGetCurrentTime(TimeType_Default, &t)) || !t) return false;
    if (R_FAILED(timeToCalendarTimeWithMyRule(t, &c, &i))) i.offset = 0;
    *o = (int64_t)t + i.offset;
    return true;
}
bool sys_hen(void) { return g_has_hen; }
bool sys_address(char *o, size_t n) {
    u32 ip = 0;
    if (!g_nifm || R_FAILED(nifmGetCurrentIpAddress(&ip)) || !ip) return false;
    snprintf(o, n, "%u.%u.%u.%u", ip & 255, ip >> 8 & 255, ip >> 16 & 255, ip >> 24);
    return true;
}
static HenPluginName named(const char *s) { HenPluginName n = {0}; strncpy(n.name, s, sizeof n.name - 1); return n; }

int sys_plugin_state(const char *name) {
    HenPluginName n = named(name);
    HenPluginProcess p = {0};
    if (!g_has_hen || R_FAILED(henGetPluginProcess(&g_hen, &n, &p))) return PLUG_UNKNOWN;
    return p.state == HenPluginState_Running ? PLUG_RUNNING : p.state == HenPluginState_Closing ? PLUG_CLOSING : p.state == HenPluginState_Stopped ? PLUG_STOPPED : PLUG_UNKNOWN;
}
static void helper_close(void) { if (g_has_helper) serviceClose(&g_helper); g_has_helper = false; }

static u32 g_step;
const char *sys_plugin_step(void) {
    static const char *const S[] = {"asking kaiHEN", "opening the process manager", "reading the plugin's file", "stopping the old one", "loading it", "giving the loader back", "starting it", "handing over its services", "waiting for it to be ready", "finishing"};
    return S[g_step < sizeof S / sizeof *S ? g_step : 0];
}
uint32_t sys_plugin_action(const char *name, int action, bool *still) {
    HenPluginName n = named(name);
    HenPluginActionStatus s = {0};
    *still = false;
    g_step = HenPluginStage_None;
    if (!g_has_hen) return MAKERESULT(Module_Libnx, LibnxError_NotInitialized);
    if (!strcmp(name, "nx2upload")) helper_close();
    Result rc = henRunPluginAction(&g_hen, &n, (HenPluginAction)action);
    if (R_FAILED(rc)) return rc;
    for (int i = 0; i < 600; i++) { // HEN's own limits are shorter than a minute
        svcSleepThread(100000000);
        if (R_FAILED(rc = henGetPluginActionStatus(&g_hen, &s))) return rc;
        g_step = s.stage;
        if (s.phase != HenPluginActionPhase_Finished) continue;
        *still = s.result == KAIHEN_RESULT_PLUGIN_STILL_RUNNING;
        return *still ? 0 : s.result;
    }
    return MAKERESULT(Module_Libnx, LibnxError_Timeout);
}

// The session is kept, and opened again when the helper was restarted from elsewhere.
static Result helper_ask(u32 id, const void *in, size_t in_size, void *out) {
    HenPluginName n = named("nx2upload");
    Result rc = MAKERESULT(Module_Libnx, LibnxError_NotFound);
    for (int i = 0; i < 2 && g_has_hen; i++) {
        if (!g_has_helper) {
            if (R_FAILED(rc = henOpenPlugin(&g_hen, &n, &g_helper))) return rc;
            g_has_helper = true;
        }
        typedef struct { u8 b[64]; } block;
        u32 at = 0;
        if (in) memcpy(&at, in, in_size);
        rc = in ? serviceDispatchInOut(&g_helper, id, at, *(block *)out) : serviceDispatchOut(&g_helper, id, *(block *)out);
        if (R_SUCCEEDED(rc) || rc == KAIHEN_RESULT_UNKNOWN_COMMAND) return rc;
        helper_close();
    }
    return rc;
}
bool sys_helper_status(nx2d_status *o) { return R_SUCCEEDED(helper_ask(NX2D_IPC_STATUS, NULL, 0, o)) && o->magic == NX2D_STATUS_MAGIC; }
void sys_helper_file(char *o, size_t cap) {
    o[0] = '\0';
    for (u32 at = 0; at + 64 < cap; at += 64) {
        u8 part[64];
        if (R_FAILED(helper_ask(NX2D_IPC_NAME, &at, sizeof at, part))) return;
        memcpy(o + at, part, 64);
        o[at + 64] = '\0';
        if (memchr(part, 0, 64)) return;
    }
}

// kaiHEN's own procedure (hen/README.md, "Reloading HEN"). Until HEN changes something it can be
// withdrawn; this program does so when HEN stays busy, or when the console closes the program.
bool sys_reload(char *t, size_t cap, bool *dead) {
    *dead = false;
    if (!g_has_hen) { snprintf(t, cap, "kaiHEN does not answer. Restart the console."); return false; }
    helper_close();
    Service next = {0};
    Result rc = henReloadFromApplication(&g_hen, &next);
    if (rc == KAIHEN_RESULT_UNKNOWN_COMMAND) { snprintf(t, cap, "This kaiHEN cannot reload itself. Restart the console instead."); return false; }
    if (R_FAILED(rc)) { snprintf(t, cap, "kaiHEN cannot reload now (0x%x). Nothing was changed.", rc); return false; }
    HenReloadStatus s = {0};
    u64 t0 = sys_ms();
    bool asked = false;
    while (R_SUCCEEDED(henGetReloadStatus(&g_hen, &s))) { // answers until the old HEN has ended
        if (s.phase == HenReloadPhase_None || s.phase == HenReloadPhase_Failed) {
            svcCloseHandle(next.session);
            snprintf(t, cap, asked ? "kaiHEN was busy, so the reload was withdrawn. Nothing was changed." : "The reload failed at step %u (0x%x). The kaiHEN from before still runs.", s.stage, s.result);
            return false;
        }
        if (!asked && (g_closing || (s.phase == HenReloadPhase_Waiting && sys_ms() - t0 > 20000))) { asked = true; henCancelReload(&g_hen); }
        svcSleepThread(50000000);
    }
    // From here on only the new HEN answers, and this program's other sessions are gone.
    *dead = true;
    g_has_hen = false;
    while (R_SUCCEEDED(rc = henGetReloadStatus(&next, &s)) && s.phase != HenReloadPhase_Finished && s.phase != HenReloadPhase_Failed) svcSleepThread(50000000);
    HenLayeredFsStatus fs = {0};
    if (R_SUCCEEDED(rc) && s.phase == HenReloadPhase_Finished) rc = henGetLayeredFsStatus(&next, &fs);
    if (R_FAILED(rc) || s.phase != HenReloadPhase_Finished) { snprintf(t, cap, "The new kaiHEN does not answer (0x%x). Restart the console.", R_FAILED(rc) ? rc : s.result); return false; }
    bool mods = fs.phase == HenLayeredFsPhase_Ready || (fs.phase == HenLayeredFsPhase_Disabled && fs.disabled_reason == HenLayeredFsDisabledReason_UserSwitch);
    char extra[48] = "";
    if (s.plugins_failed) snprintf(extra, sizeof extra, ", %u failed", s.plugins_failed);
    snprintf(t, cap, "%u %s started%s.%s%s", s.plugins_started, s.plugins_started == 1 ? "plugin" : "plugins", extra, mods ? "" : " Mods are off until the console restarts.",
             s.stage == HenReloadStage_ReplaceRo || R_FAILED(s.result) ? " One step failed: restart the console when you can." : "");
    return true;
}
bool sys_switch2_program(const void *p, size_t n) { NroOunceInfo i; return nroGetOunceInfo(p, n, &i) && i.platform == NroPlatform_Switch2; }
bool sys_launch(const char *path) {
    char file[1100], args[1110];
    if (!envHasNextLoad()) return false;
    snprintf(file, sizeof file, "sdmc:%s", path);
    snprintf(args, sizeof args, "\"%s\"", file);
    return R_SUCCEEDED(envSetNextLoad(file, args));
}

// The loader's own arguments, from nx2-flow's docs/layout.md: the game, what to open afterwards, who asks.
bool sys_play(const char *game) {
    char args[1400];
    if (!envHasNextLoad() || strchr(game, '"')) return false;
    int n = snprintf(args, sizeof args, "\"sdmc:" LOADER "\" \"sdmc:%s\" \"menu=sdmc:/switch/nx2upload/nx2upload.nro\" \"by=nx2upload " NX2D_VERSION "\"", game);
    return n < (int)sizeof args && R_SUCCEEDED(envSetNextLoad("sdmc:" LOADER, args));
}
int sys_saves(uint64_t app, sys_save *out, int max) {
    FsSaveDataInfoReader r;
    FsSaveDataInfo b;
    s64 got = 0;
    int n = 0;
    if (!app || R_FAILED(fsOpenSaveDataInfoReader(&r, FsSaveDataSpaceId_User))) return 0;
    while (n < max && R_SUCCEEDED(fsSaveDataInfoReaderRead(&r, &b, 1, &got)) && got == 1) {
        if (b.application_id != app || b.save_data_type != FsSaveDataType_Account || b.save_data_index || b.save_data_rank) continue;
        memset(&out[n], 0, sizeof out[n]);
        out[n].app = app;
        out[n].id = b.save_data_id;
        out[n].bytes = b.size;
        FsSaveDataExtraData x;
        memset(&x, 0, sizeof x);
        if (R_SUCCEEDED(fsReadSaveDataFileSystemExtraDataBySaveDataSpaceId(&x, sizeof x, FsSaveDataSpaceId_User, b.save_data_id)) && x.timestamp > 1000000000 && x.timestamp < 9000000000) out[n].saved = (int64_t)x.timestamp;
        memcpy(out[n++].uid, &b.uid, 16);
    }
    fsSaveDataInfoReaderClose(&r);
    bool names = n && (R_SUCCEEDED(accountInitialize(AccountServiceType_System)) || R_SUCCEEDED(accountInitialize(AccountServiceType_Application)));
    for (int i = 0; i < n; i++) {
        AccountUid u;
        AccountProfile p;
        AccountProfileBase base;
        memcpy(&u, out[i].uid, 16);
        snprintf(out[i].user, sizeof out[i].user, "User %d", i + 1);
        if (!names || R_FAILED(accountGetProfile(&p, u))) continue;
        if (R_SUCCEEDED(accountProfileGet(&p, NULL, &base)) && base.nickname[0]) snprintf(out[i].user, sizeof out[i].user, "%.32s", base.nickname);
        accountProfileClose(&p);
    }
    if (names) accountExit();
    return n;
}
int sys_helper_port(void) { return NX2D_PORT; }
int sys_users(char (*o)[33], int max) {
    AccountUid u[ACC_USER_LIST_SIZE];
    s32 got = 0;
    int n = 0;
    if (R_FAILED(accountInitialize(AccountServiceType_System)) && R_FAILED(accountInitialize(AccountServiceType_Application))) return 0;
    if (R_FAILED(accountListAllUsers(u, ACC_USER_LIST_SIZE, &got))) got = 0;
    for (s32 i = 0; i < got && n < max; i++) {
        AccountProfile p;
        AccountProfileBase base;
        if (R_FAILED(accountGetProfile(&p, u[i]))) continue;
        if (R_SUCCEEDED(accountProfileGet(&p, NULL, &base)) && base.nickname[0]) snprintf(o[n++], 33, "%.32s", base.nickname);
        accountProfileClose(&p);
    }
    accountExit();
    return n;
}
uint32_t sys_save_open(const sys_save *s, char *folder, size_t cap) {
    FsFileSystem fs;
    FsSaveDataAttribute a;
    memset(&a, 0, sizeof a);
    a.application_id = s->app;
    memcpy(&a.uid, s->uid, 16);
    a.save_data_type = FsSaveDataType_Account;
    Result rc = fsOpenReadOnlySaveDataFileSystem(&fs, FsSaveDataSpaceId_User, &a);
    if (R_FAILED(rc)) return rc;
    if (fsdevMountDevice("nx2save", fs) == -1) return MAKERESULT(Module_Libnx, LibnxError_OutOfMemory); // it closes fs itself
    snprintf(folder, cap, "nx2save:");
    return 0;
}
void sys_save_close(void) { fsdevUnmountDevice("nx2save"); }
unsigned sys_memory_mb(void) {
    u64 n = 0;
    return R_SUCCEEDED(svcGetInfo(&n, InfoType_TotalMemorySize, CUR_PROCESS_HANDLE, 0)) ? (unsigned)(n >> 20) : 0;
}

// Loopback only, so the pool is small next to what an app has. With less memory, smaller buffers.
void sys_usb(bool on, void (*say)(const char *)) {
    static bool sockets;
    if (!on) {
        usb_stop();
        if (sockets) socketExit();
        sockets = false;
        return;
    }
    for (u32 max = 0x100000; !sockets && max >= 0x20000; max >>= 1) {
        SocketInitConfig c = *socketGetDefaultInitConfig();
        c.tcp_tx_buf_size = c.tcp_rx_buf_size = 0x20000;
        c.tcp_tx_buf_max_size = c.tcp_rx_buf_max_size = max;
        c.sb_efficiency = 8;
        c.num_bsd_sessions = 12; // each connection has two threads that wait in a call
        sockets = R_SUCCEEDED(socketInitialize(&c));
    }
    if (sockets) usb_start(28290, say); else say("USB: no memory for connections to the helper");
}

int nx2d_rand_seed(unsigned char *out, unsigned n) { randomGet(out, n); return 0; } // for wolfSSL
int sys_web_port(void) { return 0; }
const char *sys_web_root(void) { return NULL; }

static unsigned keys_of(u64 d) {
    return (d & HidNpadButton_AnyUp ? KEY_UP : 0) | (d & HidNpadButton_AnyDown ? KEY_DOWN : 0) | (d & HidNpadButton_AnyLeft ? KEY_LEFT : 0) |
           (d & HidNpadButton_AnyRight ? KEY_RIGHT : 0) | (d & HidNpadButton_A ? KEY_A : 0) | (d & HidNpadButton_B ? KEY_B : 0) |
           (d & HidNpadButton_ZL ? KEY_ZL : 0) | (d & HidNpadButton_ZR ? KEY_ZR : 0) | (d & HidNpadButton_StickR ? KEY_STICK : 0) | (d & HidNpadButton_StickL ? KEY_STICK_L : 0) | (d & HidNpadButton_L ? KEY_L : 0) | (d & HidNpadButton_R ? KEY_R : 0) | (d & HidNpadButton_Plus ? KEY_PLUS : 0) | (d & HidNpadButton_X ? KEY_X : 0) | (d & HidNpadButton_Y ? KEY_Y : 0) | (d & HidNpadButton_Minus ? KEY_MINUS : 0);
}
static void run(Framebuffer *fb) {
    PadState pad;
    padConfigureInput(1, HidNpadStyleSet_NpadStandard);
    padInitializeDefault(&pad);
    hidInitializeTouchScreen();
    padUpdate(&pad); // buttons that are still held from starting this program do not count
    bool touched = true /* since before the start: it does not count */, blocked = false, awake = false;
    app_start();
    for (;;) {
        if (!appletMainLoop()) g_closing = true;
        if (g_closing && !app_must_stay()) { __nx_applet_exit_mode = 1; break; }
        padUpdate(&pad);
        HidTouchScreenState t = {0};
        hidGetTouchScreenStates(&t, 1);
        sys_input in = {.keys = keys_of(padGetButtonsDown(&pad)), .touch = t.count && !touched, .x = (int)t.touches[0].x, .y = (int)t.touches[0].y};
        if (!t.count) touched = false;
        bool on = app_step(in);
        if (app_must_stay() != blocked) { // HOME must not end this program in the middle of a reload
            blocked = !blocked;
            if (blocked) appletBeginBlockingHomeButton(0); else appletEndBlockingHomeButton();
        }
        if (awake != (blocked || usb_state() == USB_LINKED)) appletSetAutoSleepDisabled(awake = !awake);
        if (!on) { if (app_ends_home()) __nx_applet_exit_mode = 1; break; }
        if (!app_dirty()) { svcSleepThread(16000000); continue; }
        u32 stride = 0;
        u32 *px = framebufferBegin(fb, &stride);
        app_draw(px, stride / sizeof *px);
        framebufferEnd(fb);
    }
    app_end();
    if (blocked) appletEndBlockingHomeButton();
    if (awake) appletSetAutoSleepDisabled(false);
    sys_usb(false, NULL);
}
int main(int argc, char **argv) {
    const char *self = argc > 0 && argv && argv[0] ? argv[0] : "";
    if (!strncmp(self, "sdmc:/", 6)) snprintf(g_self, sizeof g_self, "%s", self + 5);
    Service ro;
    Framebuffer fb = {0};
    PlFontData font = {0};
    // Everything is opened before anything runs: a reload ends the service manager's session.
    g_has_hen = R_SUCCEEDED(kaihenGetRoSession(&ro)) && R_SUCCEEDED(kaihenOpenHomebrewSession(&ro, &g_hen));
    g_has_set = R_SUCCEEDED(setsysInitialize());
    g_nifm = R_SUCCEEDED(nifmInitialize(NifmServiceType_User));
    if (R_SUCCEEDED(plInitialize(PlServiceType_User))) {
        if (R_SUCCEEDED(plGetSharedFontByType(&font, PlSharedFontType_Standard)) && gfx_font(font.address) &&
            R_SUCCEEDED(framebufferCreate(&fb, nwindowGetDefault(), SCREEN_W, SCREEN_H, PIXEL_FORMAT_RGBA_8888, 2))) {
            framebufferMakeLinear(&fb);
            run(&fb);
            framebufferClose(&fb);
        }
        plExit();
    }
    helper_close();
    if (g_has_set) setsysExit();
    if (g_nifm) nifmExit();
    if (g_has_hen) serviceClose(&g_hen);
    return 0;
}
#endif
