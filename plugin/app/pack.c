// SPDX-License-Identifier: GPL-3.0-or-later
// The files that this app carries, so that one .nro sets a console up: the helper, and nx2-flow's
// game loader (unchanged). app.c writes them to the SD card. On a computer, tests name the files.
#include "sys.h"
#include <stdio.h>
#include <stdlib.h>
#ifdef __SWITCH__
#define CARRY(name, file) \
    __asm__(".pushsection .rodata." #name ",\"a\",%progbits\n.balign 16\n.global " #name "\n" #name ":\n.incbin \"" file "\"\n.global " #name "_end\n" #name "_end:\n.byte 0\n.popsection\n"); \
    extern const uint8_t name[], name##_end[];
CARRY(pack_helper, "nx2upload.nso")
CARRY(pack_loader, "nx2-game.nro")
const uint8_t *sys_pack(int which, size_t *n) {
    const uint8_t *a = which == PACK_HELPER ? pack_helper : pack_loader, *b = which == PACK_HELPER ? pack_helper_end : pack_loader_end;
    *n = (size_t)(b - a);
    return a;
}
#else
const uint8_t *sys_pack(int which, size_t *n) {
    static uint8_t *kept[2];
    static size_t size[2];
    const char *p = getenv(which == PACK_HELPER ? "PACK_HELPER" : "PACK_LOADER");
    FILE *f = kept[which] || !p ? NULL : fopen(p, "rb");
    if (f) {
        fseek(f, 0, SEEK_END);
        size[which] = (size_t)ftell(f);
        rewind(f);
        if ((kept[which] = malloc(size[which] + 1)) && fread(kept[which], 1, size[which], f) != size[which]) size[which] = 0;
        fclose(f);
    }
    *n = size[which];
    return kept[which];
}
#endif
