// SPDX-License-Identifier: GPL-3.0-or-later
// Save data through FS, for saves.c. Only saves of games are listed, and only a listed save is opened.
#ifdef __SWITCH__
#include "platform.h"
#include "platform_switch.h"
#include "server.h"
#include <stdlib.h>
#include <string.h>
#include <switch.h>

struct plat_save { FsFileSystem fs; };
struct plat_save_dir { FsDir d; FsDirectoryEntry e; };
typedef struct { char s[FS_MAX_PATH]; } fs_path; // FS reads this many bytes, whatever the length
static fs_path P(const char *p) { fs_path r; memset(&r, 0, sizeof r); memcpy(r.s, p, strnlen(p, sizeof r.s - 1)); return r; }

static void names(plat_save_info *l, int n) {
    Result rc = accountInitialize(AccountServiceType_System);
    if (R_FAILED(rc)) { nx2d_log("save: no user names (0x%x)", rc); return; }
    for (int i = 0; i < n; i++) {
        if (l[i].type != PLAT_SAVE_USER) continue;
        int k = 0;
        while (k < i && memcmp(l[k].uid, l[i].uid, 16)) k++;
        if (k < i) { memcpy(l[i].user, l[k].user, sizeof l[i].user); continue; }
        AccountUid u;
        AccountProfile p;
        AccountProfileBase b;
        memcpy(&u, l[i].uid, 16);
        if (R_FAILED(accountGetProfile(&p, u))) continue; // a user who was deleted
        if (R_SUCCEEDED(accountProfileGet(&p, NULL, &b))) memcpy(l[i].user, b.nickname, sizeof b.nickname < 32 ? sizeof b.nickname : 32);
        accountProfileClose(&p);
    }
    accountExit();
}
uint32_t plat_saves(plat_save_info *out, int *n) {
    FsSaveDataInfoReader r;
    FsSaveDataInfo *b = malloc(16 * sizeof *b);
    *n = 0;
    if (!b) return MAKERESULT(Module_Libnx, LibnxError_OutOfMemory);
    Result rc = plat_switch_version();
    if (R_SUCCEEDED(rc) && R_SUCCEEDED(rc = fsOpenSaveDataInfoReader(&r, FsSaveDataSpaceId_User))) {
        s64 got = 0;
        while (R_SUCCEEDED(rc = fsSaveDataInfoReaderRead(&r, b, 16, &got)) && got > 0)
            for (s64 i = 0; i < got && *n < PLAT_SAVES_MAX; i++) {
                bool game = (b[i].save_data_type == FsSaveDataType_Account || b[i].save_data_type == FsSaveDataType_Device) && !b[i].system_save_data_id && b[i].application_id >= 0x0100000000010000ull;
                if (!game) continue;
                plat_save_info *o = &out[(*n)++];
                memset(o, 0, sizeof *o);
                o->id = b[i].save_data_id; o->app = b[i].application_id; o->bytes = b[i].size; o->type = b[i].save_data_type; o->index = b[i].save_data_index; o->rank = b[i].save_data_rank;
                memcpy(o->uid, &b[i].uid, 16);
            }
        fsSaveDataInfoReaderClose(&r);
    }
    free(b);
    if (R_SUCCEEDED(rc)) names(out, *n);
    return rc;
}
uint32_t plat_save_size(const plat_save_info *i, uint64_t *data, uint64_t *journal, int64_t *saved) {
    FsSaveDataExtraData x;
    memset(&x, 0, sizeof x);
    Result rc = fsReadSaveDataFileSystemExtraDataBySaveDataSpaceId(&x, sizeof x, FsSaveDataSpaceId_User, i->id);
    *data = (u64)x.data_size;
    *journal = (u64)x.journal_size;
    *saved = R_SUCCEEDED(rc) && x.timestamp > 1000000000 && x.timestamp < 9000000000 ? (s64)x.timestamp : 0;
    return rc;
}
uint32_t plat_save_open(const plat_save_info *i, bool write, plat_save **out) {
    plat_save *s = malloc(sizeof *s);
    if (!s) return MAKERESULT(Module_Libnx, LibnxError_OutOfMemory);
    FsSaveDataAttribute a;
    memset(&a, 0, sizeof a);
    a.application_id = i->app;
    memcpy(&a.uid, i->uid, 16);
    a.save_data_type = (u8)i->type;
    a.save_data_rank = i->rank;
    a.save_data_index = i->index;
    Result rc = write ? fsOpenSaveDataFileSystem(&s->fs, FsSaveDataSpaceId_User, &a) : fsOpenReadOnlySaveDataFileSystem(&s->fs, FsSaveDataSpaceId_User, &a);
    if (R_FAILED(rc)) free(s); else *out = s;
    return rc;
}
void plat_save_close(plat_save *s) { fsFsClose(&s->fs); free(s); }
uint32_t plat_save_opendir(plat_save *s, const char *p, plat_save_dir **out) {
    plat_save_dir *d = malloc(sizeof *d);
    if (!d) return MAKERESULT(Module_Libnx, LibnxError_OutOfMemory);
    Result rc = fsFsOpenDirectory(&s->fs, P(p).s, FsDirOpenMode_ReadDirs | FsDirOpenMode_ReadFiles, &d->d);
    if (R_FAILED(rc)) free(d); else *out = d;
    return rc;
}
int plat_save_readdir(plat_save_dir *d, plat_dirent *e) {
    s64 n = 0;
    if (R_FAILED(fsDirRead(&d->d, &n, 1, &d->e))) return -1;
    if (n < 1) return 0;
    e->type = d->e.type == FsDirEntryType_Dir ? PLAT_DIR : PLAT_FILE;
    e->size = e->type == PLAT_FILE ? (u64)d->e.file_size : 0;
    memset(e->name, 0, sizeof e->name);
    memcpy(e->name, d->e.name, strnlen(d->e.name, sizeof e->name - 1));
    return 1;
}
void plat_save_closedir(plat_save_dir *d) { fsDirClose(&d->d); free(d); }
uint32_t plat_save_read(plat_save *s, const char *p, uint64_t off, void *b, size_t n) {
    FsFile f;
    u64 got = 0;
    Result rc = fsFsOpenFile(&s->fs, P(p).s, FsOpenMode_Read, &f);
    if (R_FAILED(rc)) return rc;
    rc = fsFileRead(&f, (s64)off, b, n, FsReadOption_None, &got);
    fsFileClose(&f);
    return R_FAILED(rc) ? rc : got == n ? 0 : MAKERESULT(Module_Libnx, LibnxError_BadInput);
}
uint32_t plat_save_clear(plat_save *s) { return fsFsCleanDirectoryRecursively(&s->fs, P("/").s); }
uint32_t plat_save_mkdir(plat_save *s, const char *p) { return fsFsCreateDirectory(&s->fs, P(p).s); }
uint32_t plat_save_create(plat_save *s, const char *p, uint64_t size) { return fsFsCreateFile(&s->fs, P(p).s, (s64)size, 0); }
uint32_t plat_save_write(plat_save *s, const char *p, uint64_t off, const void *b, size_t n) {
    FsFile f;
    Result rc = fsFsOpenFile(&s->fs, P(p).s, FsOpenMode_Write, &f);
    if (R_FAILED(rc)) return rc;
    rc = fsFileWrite(&f, (s64)off, b, n, FsWriteOption_Flush); // a commit is refused while data waits
    fsFileClose(&f);
    return rc;
}
uint32_t plat_save_commit(plat_save *s) { return fsFsCommit(&s->fs); }

// Does the JPEG end where a JPEG ends? NS cuts an icon that does not fit.
static bool whole_icon(const u8 *b, size_t n) {
    while (n > 2 && !b[n - 1]) n--;
    return n > 2 && b[n - 2] == 0xff && b[n - 1] == 0xd9;
}
uint32_t plat_app_info(uint64_t app, void **out, size_t *n) {
    NsApplicationControlData *c = malloc(sizeof *c);
    u64 got = 0;
    u32 x = 0;
    if (!c) return MAKERESULT(Module_Libnx, LibnxError_OutOfMemory);
    Result rc = plat_switch_version();
    if (R_SUCCEEDED(rc) && R_SUCCEEDED(rc = nsInitialize())) {
        // Firmware 23 answers 0x5010 for many games, from every source. The game's own files have the same data, so
        // they come second, and NS's other sources last: those are slow to fail.
        rc = nsGetApplicationControlData2(NsApplicationControlSource_Storage, app, c, sizeof *c, 0, 0, &got, &x);
        if (R_SUCCEEDED(rc) && got > sizeof *c) got = sizeof *c;
        u8 *own = NULL;
        size_t size = 0;
        if ((R_FAILED(rc) || !whole_icon((const u8 *)c, got)) && R_SUCCEEDED(plat_switch_control(app, &own, &size))) {
            nsExit();
            free(c);
            *out = own;
            *n = size;
            return 0;
        }
        static const NsApplicationControlSource src[] = {NsApplicationControlSource_CacheOnly, NsApplicationControlSource_StorageOnly};
        const Result first = rc;
        for (size_t i = 0; i < sizeof src / sizeof *src && R_FAILED(rc); i++) {
            rc = nsGetApplicationControlData2(src[i], app, c, sizeof *c, 0, 0, &got, &x);
            if (R_FAILED(rc)) rc = nsGetApplicationControlData(src[i], app, c, sizeof *c, &got);
        }
        if (R_FAILED(rc)) { nx2d_log("save: the console has no name for %016llx (0x%x, 0x%x)", (unsigned long long)app, first, rc); rc = first; }
        nsExit();
    }
    if (R_SUCCEEDED(rc) && got > sizeof *c) got = sizeof *c;
    if (R_FAILED(rc)) free(c); else { *out = c; *n = got; }
    return rc;
}
#endif
