// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include "sys.h"
void app_start(void);
bool app_step(sys_input in);                       // false: the program should end
void app_end(void);                                // before the program closes
bool app_must_stay(void);                          // a reload runs: do not close now
bool app_ends_home(void);                          // true: end to the HOME Menu, not to the menu it came from
bool app_dirty(void);                              // something changed since the last drawing
void app_draw(uint32_t *pixels, size_t stride);
