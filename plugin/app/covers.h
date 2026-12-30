// SPDX-License-Identifier: GPL-3.0-or-later
// The icons of games, small, as RGBA. Free them.
#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
// From the dump itself: a NUP is not encrypted. The icon, or NULL. ver gets the version that players see, the newest when an update
// is in the file too, and stays as it is when there is none.
uint8_t *nup_look(FILE *f, int size, char *ver, size_t cap);
// From the console, which knows the games that are on it. true: it is not known yet, so ask again. ask: only while the helper runs.
bool cover_get(uint64_t id, int size, bool ask, uint8_t **out);
void covers_again(void); // tries anew what the console did not have
void covers_end(void);
