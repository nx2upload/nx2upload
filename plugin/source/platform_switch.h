#pragma once
#include <switch.h>
Result plat_switch_open_sd(void);
void plat_switch_close_sd(void);
Result plat_switch_control(u64 app, u8 **out, size_t *got); // to be freed: // name and icon from the game's own control data
Result plat_switch_version(void); // tells the library which firmware runs; services need it
