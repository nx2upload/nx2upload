// SPDX-License-Identifier: GPL-3.0-or-later
// Backs up and restores the save data of games (docs/SAFETY.md, "Save data").
//
// Both go through an archive on the SD card, which the computer fetches or sends like any other
// file: "NX2SAVE1", then for each entry: type (1 folder, 2 file), path length (2 bytes), size
// (8 bytes), path, data. Then type 0 and the SHA-256 of all before it. Little endian.
#pragma once
#include "titles.h"

#define SAVES_DIR "/switch/nx2upload/data/saves"

char *saves_list(void); // JSON; free() it. NULL = no answer from the system
title_error saves_backup(uint64_t save_id, const char *archive);
// Copies the present save to SAVES_DIR/before-<id>.nxs first, and puts it back when a step fails.
title_error saves_restore(uint64_t save_id, const char *archive);
// Empties a save, as a restore of nothing: with the same copy first, so that it can be undone.
title_error saves_clear(uint64_t save_id);
// The saves on the card of games that nx2-flow and BreRun play, as a JSON list; free() it.
char *saves_card(void);
// Replaces a save with one of those, of the same game.
title_error saves_from(uint64_t save_id, const char *folder);
