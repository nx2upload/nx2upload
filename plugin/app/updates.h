// SPDX-License-Identifier: GPL-3.0-or-later
// Updates of apps from GitHub, without a computer. It asks only when the user wants it to.
#pragma once
#include <stdbool.h>
#include <stdint.h>
enum { UP_CURRENT, UP_READY, UP_COMPUTER, UP_UNKNOWN }; // COMPUTER: there is one, but only nx2upload on the computer can install it
typedef struct { char repo[128], key[256], title[96], path[512], have[40], tag[40], url[700], sha[65]; uint64_t size; int state; } update;
#define UPDATES_MAX 64
extern update g_up[UPDATES_MAX];
extern int g_ups;
typedef struct { volatile bool stop; volatile int at, of; volatile uint64_t done, total; } update_job;
extern update_job g_up_job;
// kaiHEN itself: what is on the card, and what is newer. repo is empty when the computer has not said which fork it is.
typedef struct { char version[40], repo[128], tag[40], published[24], newest[40]; } kaihen_build;
extern kaihen_build g_kaihen;
void updates_kaihen(void);
// Both run on a thread of their own. NULL when it worked, else why not.
const char *updates_look(void);
const char *updates_get(const char *path); // path "": all that are ready
void updates_repair(void);                 // after a replacement that was cut off
const char *updates_install(update *u, const char *source); // key, title, path, have, tag, url, sha and size are set
char *updates_fetch(const char *url, volatile bool *stop, const char **why); // a text of at most 4 MB, to free
char *updates_read(const char *path);      // a whole file as text, to free
