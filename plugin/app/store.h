// SPDX-License-Identifier: GPL-3.0-or-later
// The list of the Store page: what nx2upload on the computer put on the card, and over it the newest public list
// from GitHub (theeteempire/allnrostore-catalog) when the console is online. Both stay on the card.
#pragma once
#include <stdbool.h>
#include <stdint.h>
typedef struct {
    char key[256], title[96], author[64], about[404], category[12], version[40], url[500], sha[65], target[300], source[40];
    char path[512], have[40];                    // of the copy that is on the card
    const char *pic;                             // a small JPEG as base64, in the list's text; NULL: none
    uint64_t size, downloads, stars;             // 0: not known
    bool direct, installed, update;              // direct: this app can install it. Else the computer has to
} store_app;
extern store_app *g_store;
extern int g_stores;
extern int64_t g_store_at;                       // when the newest list came, seconds since 1970; 0: there is none
void store_load(void);                           // from the card
void store_seen(const char *path, const char *version); // a program on the card, after store_load
void store_judge(void);                          // after the last one: what is installed, and what is older than the list's
uint8_t *store_icon(const store_app *a, int size); // RGBA to free, or NULL
const char *store_fetch(volatile bool *stop);    // the newest list, onto the card. On a thread of its own
bool store_waits(const char *key);               // chosen here for the computer to install
bool store_wait(const char *key, bool on);
