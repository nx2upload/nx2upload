// SPDX-License-Identifier: GPL-3.0-or-later
// Installs of the user's own dumps to the HOME Menu (docs/SAFETY.md, "Installed games").
//
// The computer sends each content of an NSP. It goes into a placeholder, which the system does
// not use for anything, and its SHA-256 must match its name. titles_commit() then makes the
// title: a record of every step is on the SD card before the step is taken, and a step that
// fails is undone together with those before it.
#pragma once
#include "platform.h"

#define TITLES_DIR "/switch/nx2upload/data/titles"

typedef struct { int err; uint32_t rc; const char *what; } title_error; // err 0 = done; rc = the system's code

void titles_init(void); // once, before the others
// One install at a time. owner identifies the connection that runs it.
title_error titles_begin(const void *owner, int storage, uint64_t bytes, const char *label);
// Between open and close, write is called from one thread with the content in order.
title_error titles_content_open(const void *owner, const uint8_t id[16], uint64_t size, bool *have);
title_error titles_content_write(const void *data, size_t n);
title_error titles_content_close(bool complete);
title_error titles_ticket(const void *owner, const uint8_t *tik, size_t tik_len, const uint8_t *cert, size_t cert_len);
// meta: the content ID of the content list (.cnmt.nca). out: what was installed, as JSON.
title_error titles_commit(const void *owner, const uint8_t meta[16], char *out, size_t cap);
// Ends the install and deletes everything that no installed title uses. Harmless without one.
void titles_abort(const void *owner);
bool titles_busy(void);

// Titles that this helper installed, as a JSON array; free() the text. NULL = no memory.
char *titles_list(void);
// Removes one of them, or what is left of an install that was cut off.
title_error titles_remove(uint64_t id);
