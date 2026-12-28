// SPDX-License-Identifier: GPL-3.0-or-later
// Reads the icons of homebrew programs: baseline JPEG, the kind that the toolchains write.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
// Decodes and shrinks (or enlarges) to size x size RGBA. false: another kind of file, or a broken one.
bool jpeg_icon(const uint8_t *data, size_t n, int size, uint8_t *rgba);
