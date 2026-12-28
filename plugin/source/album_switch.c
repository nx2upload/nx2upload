// SPDX-License-Identifier: GPL-3.0-or-later
// The console's album (screenshots and clips in its own storage, and on the card) through caps:a, for server.c.
// Deleting is the same call that the console's own Album makes.
#ifdef __SWITCH__
#include "platform.h"
#include "server.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <switch.h>

static void hex(const void *p, size_t n, char *out) { static const char d[] = "0123456789abcdef"; const uint8_t *b = p; for (size_t i = 0; i < n; i++) { out[2 * i] = d[b[i] >> 4]; out[2 * i + 1] = d[b[i] & 15]; } out[2 * n] = 0; }
static int unhex1(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; }

uint32_t plat_album_list(char **json) {
    *json = NULL;
    Result rc = capsaInitialize();
    if (R_FAILED(rc)) { nx2d_log("album: no access to the album (0x%x)", rc); return rc; }
    size_t cap = 4096, len = 0;
    char *s = malloc(cap);
    if (!s) { capsaExit(); return MAKERESULT(Module_Libnx, LibnxError_OutOfMemory); }
    s[len++] = '[';
    for (int st = CapsAlbumStorage_Nand; st <= CapsAlbumStorage_Sd && R_SUCCEEDED(rc); st++) {
        u64 count = 0, got = 0;
        if (R_FAILED(capsaGetAlbumFileCount((CapsAlbumStorage)st, &count)) || !count) continue;   // (no card, or nothing on it)
        CapsAlbumEntry *e = calloc(count, sizeof *e);
        if (!e) { rc = MAKERESULT(Module_Libnx, LibnxError_OutOfMemory); break; }
        rc = capsaGetAlbumFileList((CapsAlbumStorage)st, &got, e, count);
        for (u64 i = 0; R_SUCCEEDED(rc) && i < got; i++) {
            char id[2 * sizeof e[i].file_id + 1], row[256];
            hex(&e[i].file_id, sizeof e[i].file_id, id);
            const CapsAlbumFileDateTime *t = &e[i].file_id.datetime;
            int n = snprintf(row, sizeof row, "%s{\"id\":\"%s\",\"app\":\"%016llx\",\"t\":\"%04u%02u%02u%02u%02u%02u%02u\",\"video\":%s,\"size\":%llu,\"card\":%s}",
                len > 1 ? "," : "", id, (unsigned long long)e[i].file_id.application_id, t->year, t->month, t->day, t->hour, t->minute, t->second, t->id,
                e[i].file_id.content == CapsContentType_Screenshot ? "false" : "true", (unsigned long long)e[i].size, st == CapsAlbumStorage_Sd ? "true" : "false");
            if (len + (size_t)n + 2 > cap) { char *m = realloc(s, cap = (cap + (size_t)n) * 2); if (!m) { rc = MAKERESULT(Module_Libnx, LibnxError_OutOfMemory); break; } s = m; }
            memcpy(s + len, row, (size_t)n); len += (size_t)n;
        }
        free(e);
    }
    capsaExit();
    if (R_FAILED(rc)) { nx2d_log("album: the list failed (0x%x)", rc); free(s); return rc; }
    s[len++] = ']'; s[len] = 0;
    *json = s;
    return 0;
}

static bool file_id(const char *id, CapsAlbumFileId *f) {
    uint8_t *b = (uint8_t *)f;
    if (strlen(id) != 2 * sizeof *f) return false;
    for (size_t i = 0; i < sizeof *f; i++) { int h = unhex1(id[2 * i]), l = unhex1(id[2 * i + 1]); if (h < 0 || l < 0) return false; b[i] = (uint8_t)(h << 4 | l); }
    return true;
}
uint32_t plat_album_delete(const char *id) {
    CapsAlbumFileId f;
    if (!file_id(id, &f)) return MAKERESULT(Module_Libnx, LibnxError_BadInput);
    Result rc = capsaInitialize();
    if (R_FAILED(rc)) return rc;
    rc = capsaDeleteAlbumFile(&f);
    capsaExit();
    nx2d_log("album: %s is deleted (0x%x)", id, rc);
    return rc;
}

// id: the file's id as plat_album_list gives it. A clip is read in pieces of whole 256 KiB blocks (the service's
// rule); a screenshot whole. total: the capture's size.
uint32_t plat_album_read(const char *id, uint64_t off, uint64_t want, void **out, size_t *n, uint64_t *total) {
    *out = NULL; *n = 0; *total = 0;
    CapsAlbumFileId f;
    if (!file_id(id, &f)) return MAKERESULT(Module_Libnx, LibnxError_BadInput);
    Result rc = capsaInitialize();
    if (R_FAILED(rc)) return rc;
    if (f.content == CapsContentType_Screenshot) {
        u64 size = 0, got = 0;
        if (R_SUCCEEDED(rc = capsaGetAlbumFileSize(&f, &size))) {
            void *d = size && size <= 32u << 20 ? malloc(size) : NULL;
            if (!d) rc = MAKERESULT(Module_Libnx, LibnxError_OutOfMemory);
            else if (R_FAILED(rc = capsaLoadAlbumFile(&f, &got, d, size))) free(d);
            else { *out = d; *n = got; *total = got; }
        }
    } else {
        const u64 BLOCK = 0x40000;
        u64 s = 0, size = 0, got = 0;
        if (off % BLOCK || !want || want > 16 * BLOCK) { capsaExit(); return MAKERESULT(Module_Libnx, LibnxError_BadInput); }
        if (R_SUCCEEDED(rc = capsaOpenAlbumMovieStream(&s, &f))) {
            if (R_SUCCEEDED(rc = capsaGetAlbumMovieStreamSize(s, &size))) {
                *total = size;
                u64 left = off < size ? size - off : 0, len = want < left ? want : left, room = (len + BLOCK - 1) / BLOCK * BLOCK;
                void *d = room ? malloc(room) : NULL;
                if (len && !d) rc = MAKERESULT(Module_Libnx, LibnxError_OutOfMemory);
                else if (len && R_FAILED(rc = capsaReadMovieDataFromAlbumMovieReadStream(s, (s64)off, d, room, &got))) free(d);
                else { *out = d; *n = len; }
            }
            capsaCloseAlbumMovieStream(s);
        }
    }
    capsaExit();
    if (R_FAILED(rc)) nx2d_log("album: cannot read %s (0x%x)", id, rc);
    return rc;
}
#endif
