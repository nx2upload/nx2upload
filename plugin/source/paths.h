// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include "server.h"
#include <stdbool.h>

#define PATH_CAP 768 // FS_MAX_PATH is 0x301
#define TOKEN_FILE NX2D_CONFIG_DIR "/token"
#define SSH_HOST_KEY NX2D_CONFIG_DIR "/ssh_host_key"
#define FAST_KEYS NX2D_CONFIG_DIR "/fast.json" // what SW2Transfer keeps of its password, and its signing key
#define SSH_KEYS NX2D_CONFIG_DIR "/authorized_keys"

bool sd_path(const char *in, char out[PATH_CAP]); // false = refused
bool writable(const char *path);
bool removable(const char *path);
bool is_secret(const char *path);
void nx2d_move_home(void); // before anything else on the card. Moves only: nothing is deleted
extern const char *g_moved; // what it did, for the log
int make_dirs(const char *path, bool parents_only); // 0 or errno
