// SPDX-License-Identifier: GPL-3.0-or-later
// Changes to the console's own saves. The helper makes them, with the same code and the same copy
// beforehand as for the computer: this app only asks it to (source/saves.c).
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
enum { ASK_CLEAR = 5, ASK_FOLDER }; // SAVE_CLEAR and SAVE_FOLDER in source/server.c
// Waits for the end. NULL when it is done, else the reason. folder: "/nx2-flow/<title ID>/..." or "".
const char *ask_helper(int port, int what, uint64_t save, const char *folder);
// The icon that the console has for a game, a JPEG with zeros behind it; free() it. NULL: none. up becomes false when the helper does not answer.
uint8_t *helper_icon(int port, uint64_t app, size_t *n, bool *up);
