// SPDX-License-Identifier: GPL-3.0-or-later
// kaiHEN plugin entry. It signals "ready" before touching the SD card or the network, so
// that it cannot hold up kaiHEN's start, and it exits cleanly when HEN asks it to.
#ifdef __SWITCH__
#include "fast.h"
#include "platform.h"
#include "platform_switch.h"
#include "server.h"
#include <kaihen/plugin.h>
#include <string.h>
#include <switch.h>

#define HEALTHY_AFTER_NS 30000000000ULL

u32 __nx_applet_type = AppletType_None;
u32 __nx_fs_num_sessions = 5; // four threads of SW2Transfer use the card at once
void __appInit(void) {}
void __appExit(void) {}

static volatile bool g_quit;
static Handle g_exit_event = INVALID_HANDLE;

// Answers the app on the console (status.h). Read-only: starting and stopping goes through HEN.
static Result answer(u32 id, const void *in, size_t in_size, void *out, size_t *out_size, void *ctx) {
    (void)ctx;
    if (id == NX2D_IPC_STATUS) {
        nx2d_status s;
        nx2d_status_get(&s);
        memcpy(out, &s, *out_size = sizeof s);
        return 0;
    }
    if (id == NX2D_IPC_NAME && in_size >= sizeof(u32)) {
        static char name[1024]; // one worker thread calls this
        u32 at;
        memcpy(&at, in, sizeof at);
        memset(name, 0, sizeof name);
        nx2d_status_name(name, sizeof name);
        if (at > sizeof name - 64) return KAIHEN_RESULT_UNKNOWN_COMMAND;
        memcpy(out, name + at, *out_size = 64);
        return 0;
    }
    return KAIHEN_RESULT_UNKNOWN_COMMAND;
}

// Clears the crash guard once nx2d has run for a while, then waits for HEN's exit request.
static void watch(void *arg) {
    (void)arg;
    Result rc = svcWaitSynchronizationSingle(g_exit_event, HEALTHY_AFTER_NS);
    nx2d_guard_ok();
    nx2d_log(R_FAILED(rc) ? "30 seconds without a problem" : "kaiHEN asked the helper to close");
    if (R_FAILED(rc)) svcWaitSynchronizationSingle(g_exit_event, UINT64_MAX);
    g_quit = true;
}

static Result sockets_init(bool fast) {
    SocketInitConfig cfg = {
        .tcp_tx_buf_size = 0x10000, .tcp_rx_buf_size = 0x10000,
        .tcp_tx_buf_max_size = 0x40000, .tcp_rx_buf_max_size = 0x40000,
        .udp_tx_buf_size = 0x2400, .udp_rx_buf_size = 0xA500,
        .sb_efficiency = 2, .num_bsd_sessions = 8, .bsd_service_type = BsdServiceType_Auto,
    };
    if (fast) { // as SW2Transfer's plugin sets them up, with sessions for both servers
        cfg.tcp_tx_buf_size = cfg.tcp_rx_buf_size = 0x40000;
        cfg.tcp_tx_buf_max_size = cfg.tcp_rx_buf_max_size = 0x100000;
        cfg.sb_efficiency = 16;
        cfg.num_bsd_sessions = 14;
    }
    return socketInitialize(&cfg);
}

// The console may keep the network's memory for a while, for example when a connection was cut off
// in the middle: 15 seconds have been seen. kaiHEN waits 5 for the helper to end, and then does not
// start it again. So this waits 2, and the rest ends with the process.
static void network_exit(void *arg) { (void)arg; socketExit(); }
static void network_close(void) {
    static Thread t;
    static u8 stack[0x4000] __attribute__((aligned(0x1000))); // malloc's part may be full
    if (R_FAILED(threadCreate(&t, network_exit, NULL, stack, sizeof stack, 0x2C, -2))) return;
    if (R_FAILED(threadStart(&t))) { threadClose(&t); return; }
    if (R_FAILED(waitSingle(waiterForThread(&t), 2000000000ULL))) { nx2d_log("the network takes long to close, the helper ends without it"); return; }
    threadClose(&t);
    nx2d_log("network closed");
}

// The helper's real work: the SD card, the network and the serve loop, plus wolfSSL's deep TLS
// call chains. kaiHEN 1.0.0 runs a plugin's main() on an 8 KiB stack (earlier builds gave more),
// too small for this, so the body runs on a thread of its own with a large stack. main() keeps
// only kaiHEN's own light init, which is meant for that small stack. This works the same on every
// kaiHEN: it needs no 1.0.0-only API. The thread writes its result back through its argument.
static void body(void *arg) {
    Result rc = 0;
    static Thread watcher;
    if (R_SUCCEEDED(rc = fsInitialize())) {
        if (R_SUCCEEDED(rc = plat_switch_open_sd())) {
            if (nx2d_guard_begin()) {
                rc = threadCreate(&watcher, watch, NULL, NULL, 0x4000, 0x2C, -2);
                if (R_SUCCEEDED(rc) && R_FAILED(rc = threadStart(&watcher))) threadClose(&watcher);
                if (R_SUCCEEDED(rc)) {
                    bool fast = nx2d_fast_wanted();
                    if (fast && !nx2d_fast_mark()) { nx2d_fast_refused("the SD card cannot be written"); fast = false; }
                    if (fast) nx2d_log("more memory and larger network buffers for faster transfers");
                    if (fast && !plat_grow()) { nx2d_fast_refused("the console has too little free memory"); nx2d_fast_unmark(); fast = false; }
                    rc = sockets_init(fast);
                    if (fast && R_FAILED(rc)) { nx2d_fast_refused("the network did not get its memory"); nx2d_fast_unmark(); rc = sockets_init(false); }
                    if (R_SUCCEEDED(rc)) {
                        nx2d_log("sockets ready");
                        nx2d_serve(NX2D_PORT, NX2D_SSH_PORT, &g_quit);
                        if (fast) nx2d_fast_unmark(); // it was asked to close
                        network_close();
                    } else {
                        nx2d_log("sockets failed: 0x%x", rc);
                    }
                    threadWaitForExit(&watcher); // until HEN asks: the guard still gets cleared
                    threadClose(&watcher);
                } else {
                    nx2d_log("no watcher thread: 0x%x", rc);
                    nx2d_guard_ok();
                }
            }
            nx2d_log("---- ends");
            plat_switch_close_sd();
        }
        fsExit();
    }
    *(Result *)arg = rc;
}

int main(void) {
    Handle ready, control;
    static PluginService service;
    static Thread work;
    Result rc = pluginRuntimeInitializeWithService(&ready, &control);
    if (R_FAILED(rc)) return rc;
    rc = pluginServiceStart(&service, control, answer, NULL);
    bool served = R_SUCCEEDED(rc);
    if (served) rc = pluginServiceAcceptExit(&service, &g_exit_event);
    svcSignalEvent(ready);

    Result body_rc = rc;
    if (R_SUCCEEDED(rc)) {
        Result trc = threadCreate(&work, body, &body_rc, NULL, 0x20000, 0x2C, -2);
        if (R_SUCCEEDED(trc) && R_SUCCEEDED(trc = threadStart(&work))) {
            threadWaitForExit(&work);
            threadClose(&work);
        } else {
            nx2d_log("no work thread: 0x%x", trc);
            body_rc = trc;
        }
    }
    if (served) pluginServiceStop(&service);
    pluginRuntimeExit();
    return R_FAILED(rc) ? rc : body_rc;
}
#endif
