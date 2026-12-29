// SPDX-License-Identifier: GPL-3.0-or-later
// Draws into a 32-bit frame: boxes, text with the console's own font, nothing else.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define RGB(r, g, b) (0xff000000u | (uint32_t)(b) << 16 | (uint32_t)(g) << 8 | (uint32_t)(r))
typedef struct { int x, y, w, h; } rect;

bool gfx_font(const void *ttf);
void gfx_frame(uint32_t *pixels, size_t stride); // stride in pixels
void gfx_clip(int top, int bottom); // nothing is drawn above or below. 0, SCREEN_H: the whole frame
void gfx_fill(rect r, uint32_t color);
void gfx_round(rect r, int radius, uint32_t color);
void gfx_image(int x, int y, int w, int h, const unsigned char *rgba);
// Lines from x, y to x, y, in hundredths of a 24 px grid, drawn size px wide with round ends.
void gfx_icon(int x, int y, int size, uint32_t color, const short *lines, int count);
void gfx_shade(unsigned alpha); // darkens the whole frame
float gfx_width(const char *s, int size);
// y is the middle of the line. Text that does not fit in max ends with "...". max 0: no limit.
void gfx_text(float x, int y, int size, uint32_t color, int max, const char *s);
void gfx_center(int x, int y, int size, uint32_t color, int max, const char *s);
// Breaks at spaces. Returns the height used.
int gfx_wrap(int x, int y, int w, int size, uint32_t color, const char *s);
