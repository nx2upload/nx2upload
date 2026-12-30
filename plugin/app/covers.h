// SPDX-License-Identifier: GPL-3.0-or-later
// The icons of games, small, as RGBA. Free them.
#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
uint8_t *nup_icon(FILE *f, int size); // from the dump itself: a NUP is not encrypted. NULL: it has none
// From the console, which knows the games that are on it. true: it is not known yet, so ask again. ask: only while the helper runs.
bool cover_get(uint64_t id, int size, bool ask, uint8_t **out);
void covers_again(void); // tries anew what the console did not have
void covers_end(void);
