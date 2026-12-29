// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include "status.h"
#include <stddef.h>
#include <stdbool.h>

#ifndef NX2D_VERSION // from the file VERSION, through the Makefile
#error "NX2D_VERSION is not set"
#endif
#define NX2D_PORT 28290
#define NX2D_OLD_DIR "/config" "/nx2upload" // before 0.1.3
#define NX2D_HOME "/switch/nx2upload"
#define NX2D_CONFIG_DIR "/switch/nx2upload/data"

// Reads the access token, then serves until *quit is set. Retries the network for as long
// as it is down. Uses threads of its own for clients and discovery.
// ssh_port 0 = no SSH. SSH starts after nx2d_guard_ok() only.
void nx2d_serve(int port, int ssh_port, volatile bool *quit);

// When the network goes away, the console can drop a listening socket without telling poll().
// This knocks at a port of this console: true = nothing listens there any more. *from is the
// port that the knock came from, for nx2d_accept() to turn it away.
#define NX2D_KNOCK_MS 3000
bool nx2d_shut(int port, uint16_t *from);
void nx2d_listener(int fd); // makes it one that never keeps its thread waiting
// Closes a connection. While the helper ends, without waiting for the other side: the console keeps the
// memory of the network until every connection is through, and kaiHEN does not start the helper again
// when that takes too long.
void nx2d_close(int fd, bool ending);
int nx2d_accept(int listener, uint16_t knock); // -1: nobody, or the knock

// The log: the last 8 KiB in memory, and on the SD card in NX2D_CONFIG_DIR/helper.log, where it
// survives a crash. Each line is flushed. At 256 KiB the file becomes helper.old.log.
// nx2d_guard_begin() opens it.
void nx2d_log(const char *fmt, ...) __attribute__((format(printf, 1, 2)));

// Crash guard. Returns false when nx2d must not run: the user disabled it, or the last
// start ended before nx2d_guard_ok() (that start is skipped once, then tried again).
bool nx2d_guard_begin(void);
void nx2d_guard_ok(void);

// SSH and SFTP on this port, for as long as NX2D_CONFIG_DIR/authorized_keys exists (ssh.c).
#define NX2D_SSH_PORT 2022
void nx2d_ssh_serve(int port, volatile bool *quit);
const char *nx2d_ssh_fingerprint(void); // "" while SSH is off

// For the app on the console. Both may be called from any thread once the server runs.
void nx2d_status_get(nx2d_status *out);
void nx2d_status_name(char *out, size_t cap); // the file that is being transferred
