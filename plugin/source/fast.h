// SPDX-License-Identifier: GPL-3.0-or-later
// Faster transfers over the network, with SW2Transfer's server (fast/sw2.h). It is on while the file
// FAST_FILE exists; its text is the password. It needs far more memory than the helper itself, so
// the memory and the sockets for it are set up at the start or not at all.
#pragma once
#include <stdbool.h>
#include <stddef.h>

#define FAST_FILE NX2D_CONFIG_DIR "/fast"
#define FAST_MARK NX2D_CONFIG_DIR "/fast.starting" // there while it is not known to run well
#define FAST_PORT 6967

bool nx2d_fast_wanted(void);
// Before the first step that they change: puts the mark that a run which ends early leaves behind.
bool nx2d_fast_mark(void);
void nx2d_fast_unmark(void);              // reads FAST_FILE; before the sockets
void nx2d_fast_refused(const char *why);  // it cannot run this time
void nx2d_fast_serve(volatile bool *quit); // a thread of its own, when the helper runs well
bool nx2d_fast_on(void);
bool nx2d_fast_moving(void);
void nx2d_fast_let_go(void); // before the helper opens, moves or deletes a file
bool nx2d_fast_holds(const char *path);
int nx2d_fast_port(void);
const char *nx2d_fast_state(void); // off, starting, on, waiting, failed
