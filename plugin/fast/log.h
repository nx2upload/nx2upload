// SPDX-License-Identifier: GPL-3.0-or-later
// Comes before SW2Transfer's net.cpp, whose only use of fopen is its log: see sw2.cpp.
#pragma once
#include <stdio.h>
FILE *sw2_fopen(const char *path, const char *mode);
#define fopen(path, mode) sw2_fopen(path, mode)
