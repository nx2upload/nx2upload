// SPDX-License-Identifier: GPL-3.0-or-later
// nx2d-host <folder> [port] [ssh port]: the console server on a computer, for tests.
#ifndef __SWITCH__
#include "fast.h"
#include "platform.h"
#include "platform_host.h"
#include "server.h"
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>

static volatile bool g_quit;
static void on_signal(int s) { (void)s; g_quit = true; }

int main(int argc, char **argv) {
    if (argc < 2) return fprintf(stderr, "usage: %s <folder> [port] [ssh port]\n", argv[0]), 2;
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    signal(SIGPIPE, SIG_IGN);
    plat_host_root(argv[1]);
    if (!nx2d_guard_begin()) return puts("guard: not starting"), 3;
    if (!getenv("NX2D_HOLD_GUARD")) nx2d_guard_ok();
    if (nx2d_fast_wanted() && !plat_grow()) nx2d_fast_refused("the console has too little free memory");
    nx2d_serve(argc > 2 ? atoi(argv[2]) : NX2D_PORT, argc > 3 ? atoi(argv[3]) : 0, &g_quit);
    return 0;
}
#endif
