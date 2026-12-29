// SPDX-License-Identifier: GPL-3.0-or-later
// SW2Transfer's server (github.com/Rodpad/SW2Transfer, GPL-3.0) inside the helper. Its files
// are in vendor/sw2transfer and compiled unchanged; sw2.cpp is all that joins them to the helper. fast.c decides when it runs.
#pragma once
#include <stdbool.h>
#ifdef __cplusplus
extern "C" {
#endif
// root: what the C library needs before a path on the SD card. False: it does not start.
bool sw2_open(const char *root, const char *password, int port);
// Call it four times a second. It opens its port, and opens it again when the network took it away.
void sw2_tick(void);
bool sw2_serving(void);
bool sw2_ended(void);  // the SW2Transfer app on the console asked it to stop
bool sw2_moving(void); // files are on their way
void sw2_close(void);  // afterwards nothing of it is open on the SD card
// It keeps files open for a moment after a transfer, and the console then lets nobody else have them.
void sw2_let_go(void);
bool sw2_holds(const char *path); // a connection still uses this file
#ifdef __cplusplus
}
#endif
