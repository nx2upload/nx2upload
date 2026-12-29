// SPDX-License-Identifier: GPL-3.0-or-later
// Comes before SW2Transfer's net.cpp, whose only use of fopen is its log: see sw2.cpp.
#pragma once
#include <cstdio> // at first, as it has "#undef fopen": without this the log becomes a file on the card that stays open
FILE *sw2_fopen(const char *path, const char *mode);
#define fopen(path, mode) sw2_fopen(path, mode)
