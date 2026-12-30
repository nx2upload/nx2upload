// SPDX-License-Identifier: GPL-3.0-or-later
// A small HTTPS client for GitHub, and for nothing else.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
typedef struct {
    bool (*take)(void *ctx, const void *data, size_t n); // false ends it
    void *ctx;
    volatile bool *stop;                                 // set from another thread: give up soon
    int status;                                          // what the server answered
    uint64_t length;                                     // of the body, 0: not said
} https_get_t;
// Follows redirects. NULL when the whole body arrived with status 200, else why not.
const char *https_get(const char *url, https_get_t *g);
bool https_ours(const char *host); // GitHub's own names
