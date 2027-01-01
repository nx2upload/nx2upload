#pragma once
#include <stdint.h>
// nx2-flow play time. The console's own play record does not count a game that nx2-flow started
// through the loader, so the helper times those sessions itself: Companion writes a launch marker,
// the helper times the game until it leaves the foreground, and the minutes are added on top of the
// console's own count. Everything lives under /switch/nx2upload/data; nothing system is touched.

void playtime_tick(void);                  // call often from the server loop; times the running game
uint64_t playtime_seconds(uint64_t app);   // nx2-flow seconds counted for this title, live part included
int64_t playtime_last(uint64_t app);       // unix time Companion last started this title through nx2-flow, 0 if never
