// SPDX-License-Identifier: GPL-3.0-or-later
// kaiHEN plugin entry. It signals "ready" before touching the SD card or the network, so
// that it cannot hold up kaiHEN's start, and it exits cleanly when HEN asks it to.
#ifdef __SWITCH__
#include "platform_switch.h"
#include "server.h"
#include <kaihen/plugin.h>
#include <string.h>
#include <switch.h>

#define HEALTHY_AFTER_NS 30000000000ULL

u32 __nx_applet_type = AppletType_None;
u32 __nx_fs_num_sessions = 3;
void __appInit(void) {}
void __appExit(void) {}

// Sockets (1 MiB pool), sessions, listings and two SSH sessions. Transfer buffers are not in here.
static u8 g_heap[0x300000] __attribute__((aligned(0x1000)));
void __libnx_initheap(void) {
    extern char *fake_heap_start, *fake_heap_end;
    fake_heap_start = (char *)g_heap;
    fake_heap_end = (char *)g_heap + sizeof g_heap;
}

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

static Result sockets_init(void) {
    const SocketInitConfig cfg = {
        .tcp_tx_buf_size = 0x10000, .tcp_rx_buf_size = 0x10000,
        .tcp_tx_buf_max_size = 0x40000, .tcp_rx_buf_max_size = 0x40000,
        .udp_tx_buf_size = 0x2400, .udp_rx_buf_size = 0xA500,
        .sb_efficiency = 2, .num_bsd_sessions = 8, .bsd_service_type = BsdServiceType_Auto,
    };
    return socketInitialize(&cfg);
}

int main(void) {
    Handle ready, control;
    static PluginService service;
    static Thread watcher;
    Result rc = pluginRuntimeInitializeWithService(&ready, &control);
    if (R_FAILED(rc)) return rc;
    rc = pluginServiceStart(&service, control, answer, NULL);
    bool served = R_SUCCEEDED(rc);
    if (served) rc = pluginServiceAcceptExit(&service, &g_exit_event);
    svcSignalEvent(ready);

    if (R_SUCCEEDED(rc) && R_SUCCEEDED(rc = fsInitialize())) {
        if (R_SUCCEEDED(rc = plat_switch_open_sd())) {
            if (nx2d_guard_begin()) {
                rc = threadCreate(&watcher, watch, NULL, NULL, 0x4000, 0x2C, -2);
                if (R_SUCCEEDED(rc) && R_FAILED(rc = threadStart(&watcher))) threadClose(&watcher);
                if (R_SUCCEEDED(rc)) {
                    if (R_SUCCEEDED(rc = sockets_init())) {
                        nx2d_log("sockets ready");
                        nx2d_serve(NX2D_PORT, NX2D_SSH_PORT, &g_quit);
                        socketExit();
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
    if (served) pluginServiceStop(&service);
    pluginRuntimeExit();
    return rc;
}
#endif
