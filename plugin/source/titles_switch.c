// SPDX-License-Identifier: GPL-3.0-or-later
// The system's content, title and HOME services, for titles.c. Which calls firmware 23 takes,
// and in which form, is known from Sphaira (GPL-3.0). BuiltInSystem is never opened.
#ifdef __SWITCH__
#include "platform.h"
#include "platform_switch.h"
#include "server.h"
#include <string.h>
#include <switch.h>

_Static_assert(sizeof(NcmContentMetaKey) == 16 && sizeof(NcmContentInfo) == 24 && sizeof(NcmPackagedContentInfo) == 0x38, "layouts of titles.c");

static NcmContentStorage g_cs;
static NcmContentMetaDatabase g_db;
static Service g_app;
static NcmStorageId g_storage;
static u32 g_version;

Result plat_switch_version(void) {
    SetSysFirmwareVersion *v = NULL;
    static SetSysFirmwareVersion fw;
    v = &fw;
    Result rc = setsysInitialize();
    if (R_FAILED(rc)) return rc;
    rc = setsysGetFirmwareVersion(v);
    setsysExit();
    if (R_FAILED(rc)) return rc;
    // The library refuses newer calls until it knows the version. Plugins have to set it.
    if (!hosversionGet()) hosversionSet(MAKEHOSVERSION(v->major, v->minor, v->micro));
    g_version = (u32)v->major << 26 | (u32)v->minor << 20 | (u32)v->micro << 16;
    return 0;
}
uint32_t plat_system_version(void) { return g_version; }

uint32_t plat_title_open(int storage) {
    if (storage != NcmStorageId_SdCard && storage != NcmStorageId_BuiltInUser) return MAKERESULT(Module_Libnx, LibnxError_BadInput);
    g_storage = (NcmStorageId)storage;
    Result rc = plat_switch_version();
    if (R_FAILED(rc) || R_FAILED(rc = ncmInitialize())) return rc;
    if (R_SUCCEEDED(rc = ncmOpenContentStorage(&g_cs, g_storage))) {
        if (R_SUCCEEDED(rc = ncmOpenContentMetaDatabase(&g_db, g_storage))) {
            if (R_SUCCEEDED(rc = nsInitialize())) {
                if (R_SUCCEEDED(rc = nsGetApplicationManagerInterface(&g_app))) return 0;
                nsExit();
            }
            ncmContentMetaDatabaseClose(&g_db);
        }
        ncmContentStorageClose(&g_cs);
    }
    ncmExit();
    return rc;
}
void plat_title_close(void) {
    serviceClose(&g_app);
    nsExit();
    ncmContentMetaDatabaseClose(&g_db);
    ncmContentStorageClose(&g_cs);
    ncmExit();
}
uint32_t plat_title_space(uint64_t *f) { s64 n = 0; Result rc = ncmContentStorageGetFreeSpaceSize(&g_cs, &n); *f = (u64)n; return rc; }

static NcmContentId ID(const uint8_t *p) { NcmContentId i; memcpy(&i, p, 16); return i; }
static NcmPlaceHolderId PH(const uint8_t *p) { NcmPlaceHolderId i; memcpy(&i, p, 16); return i; }
static NcmContentMetaKey KEY(const uint8_t *p) { NcmContentMetaKey k; memcpy(&k, p, 16); return k; }

uint32_t plat_placeholder_id(uint8_t ph[16]) { NcmPlaceHolderId p; Result rc = ncmContentStorageGeneratePlaceHolderId(&g_cs, &p); memcpy(ph, &p, 16); return rc; }
uint32_t plat_placeholder_create(const uint8_t id[16], const uint8_t ph[16], uint64_t size) { NcmContentId i = ID(id); NcmPlaceHolderId p = PH(ph); return ncmContentStorageCreatePlaceHolder(&g_cs, &i, &p, (s64)size); }
uint32_t plat_placeholder_write(const uint8_t ph[16], uint64_t off, const void *d, size_t n) { NcmPlaceHolderId p = PH(ph); return ncmContentStorageWritePlaceHolder(&g_cs, &p, off, d, n); }
uint32_t plat_placeholder_delete(const uint8_t ph[16]) { NcmPlaceHolderId p = PH(ph); return ncmContentStorageDeletePlaceHolder(&g_cs, &p); }
uint32_t plat_placeholder_flush(void) { return ncmContentStorageFlushPlaceHolder(&g_cs); }
uint32_t plat_content_has(const uint8_t id[16], bool *has) { NcmContentId i = ID(id); return ncmContentStorageHas(&g_cs, has, &i); }
uint32_t plat_content_register(const uint8_t id[16], const uint8_t ph[16]) { NcmContentId i = ID(id); NcmPlaceHolderId p = PH(ph); return ncmContentStorageRegister(&g_cs, &i, &p); }
uint32_t plat_content_delete(const uint8_t id[16]) { NcmContentId i = ID(id); return ncmContentStorageDelete(&g_cs, &i); }
uint32_t plat_content_unused(const uint8_t id[16], bool *unused) { NcmContentId i = ID(id); return ncmContentMetaDatabaseLookupOrphanContent(&g_db, unused, &i, 1); }

// Has FS open a file's header while the file is still a placeholder. Reads only.
uint32_t plat_content_check(const uint8_t ph[16], uint8_t attr) {
    char path[FS_MAX_PATH] = {0};
    NcmPlaceHolderId p = PH(ph);
    u64 id = 0;
    Result rc = ncmContentStorageGetPlaceHolderPath(&g_cs, path, sizeof path, &p);
    return R_FAILED(rc) ? rc : fsGetProgramId(&id, path, (FsContentAttributes)(attr & 0xF));
}
// FS opens the content and decrypts it itself, so no keys are needed here.
uint32_t plat_content_meta(const uint8_t ph[16], void *out, size_t cap, size_t *len) {
    static char path[FS_MAX_PATH];
    static FsDirectoryEntry e;
    static char name[FS_MAX_PATH];
    NcmPlaceHolderId p = PH(ph);
    FsFileSystem fs;
    FsDir d;
    FsFile f;
    u64 id = 0, got = 0;
    s64 n = 0;
    Result rc = ncmContentStorageFlushPlaceHolder(&g_cs);
    if (R_FAILED(rc) || R_FAILED(rc = ncmContentStorageGetPlaceHolderPath(&g_cs, path, sizeof path, &p))) return rc;
    // A content list has no attributes. FsContentAttributes_All is refused as an invalid argument on firmware 23.
    if (R_FAILED(rc = fsGetProgramId(&id, path, FsContentAttributes_None))) { nx2d_log("title: content list: no program ID (0x%x)", rc); return rc; }
    if (R_FAILED(rc = fsOpenFileSystemWithId(&fs, id, FsFileSystemType_ContentMeta, path, FsContentAttributes_None))) { nx2d_log("title: content list of %016llx did not open (0x%x)", (unsigned long long)id, rc); return rc; }
    memset(name, 0, sizeof name);
    name[0] = '/';
    if (R_SUCCEEDED(rc = fsFsOpenDirectory(&fs, name, FsDirOpenMode_ReadFiles, &d))) {
        rc = fsDirRead(&d, &n, 1, &e);
        fsDirClose(&d);
        if (R_SUCCEEDED(rc) && n != 1) rc = MAKERESULT(Module_Libnx, LibnxError_NotFound);
    }
    if (R_SUCCEEDED(rc)) {
        memcpy(name + 1, e.name, strnlen(e.name, sizeof name - 2));
        if (R_SUCCEEDED(rc = fsFsOpenFile(&fs, name, FsOpenMode_Read, &f))) {
            if (R_SUCCEEDED(rc = fsFileGetSize(&f, &n)) && (u64)n > cap) rc = MAKERESULT(Module_Libnx, LibnxError_BadInput);
            if (R_SUCCEEDED(rc)) rc = fsFileRead(&f, 0, out, (u64)n, FsReadOption_None, &got);
            fsFileClose(&f);
        }
    }
    fsFsClose(&fs);
    *len = got;
    return rc;
}

uint32_t plat_meta_has(const uint8_t key[16], bool *has) { NcmContentMetaKey k = KEY(key); return ncmContentMetaDatabaseHas(&g_db, has, &k); }
static Result any_in(NcmContentMetaDatabase *db, u64 id, bool *has) {
    s32 total = 0, n = 0;
    NcmContentMetaKey k;
    Result rc = ncmContentMetaDatabaseList(db, &total, &n, &k, 1, NcmContentMetaType_Unknown, 0, id, id, NcmContentInstallType_Full);
    *has = *has || total > 0 || n > 0;
    return rc;
}
uint32_t plat_meta_any(uint64_t id, bool *has) {
    *has = false;
    Result rc = any_in(&g_db, id, has);
    if (R_FAILED(rc) || *has) return rc;
    NcmContentMetaDatabase other;
    // A console without an SD card has no second list. The one that is written to was read above.
    if (R_FAILED(ncmOpenContentMetaDatabase(&other, g_storage == NcmStorageId_SdCard ? NcmStorageId_BuiltInUser : NcmStorageId_SdCard))) return 0;
    rc = any_in(&other, id, has);
    ncmContentMetaDatabaseClose(&other);
    return rc;
}
uint32_t plat_meta_set(const uint8_t key[16], const void *d, size_t n) { NcmContentMetaKey k = KEY(key); Result rc = ncmContentMetaDatabaseSet(&g_db, &k, d, n); return R_FAILED(rc) ? rc : ncmContentMetaDatabaseCommit(&g_db); }
uint32_t plat_meta_remove(const uint8_t key[16]) { NcmContentMetaKey k = KEY(key); Result rc = ncmContentMetaDatabaseRemove(&g_db, &k); return R_FAILED(rc) ? rc : ncmContentMetaDatabaseCommit(&g_db); }

// Whether HOME knows the application. An unknown one makes the entry list fail, so ask first.
static Result known(u64 app, bool *has) {
    static NsApplicationRecord r[32];
    *has = false;
    for (s32 at = 0, n = 0;; at += n) {
        Result rc = nsListApplicationRecord(r, 32, at, &n);
        if (R_FAILED(rc) || n <= 0) return rc;
        for (s32 i = 0; i < n; i++) if (r[i].application_id == app) { *has = true; return 0; }
    }
}
uint32_t plat_record_list(uint64_t app, uint8_t (*out)[24], int *n) {
    bool has;
    *n = 0;
    Result rc = known(app, &has);
    if (R_FAILED(rc) || !has) return rc;
    const struct { u64 offset, app; } in = {0, app};
    s32 got = 0;
    rc = serviceDispatchInOut(&g_app, 17, in, got, .buffer_attrs = {SfBufferAttr_HipcMapAlias | SfBufferAttr_Out}, .buffers = {{out, PLAT_RECORDS_MAX * 24}});
    if (R_SUCCEEDED(rc) && got >= PLAT_RECORDS_MAX) return MAKERESULT(Module_Libnx, LibnxError_BadInput); // more than can be put back
    *n = got;
    return rc;
}
uint32_t plat_record_push(uint64_t app, const uint8_t (*e)[24], int n) {
    const struct { u8 event, pad[7]; u64 app; } in = {3, {0}, app}; // 3: installed
    Result rc = serviceDispatchIn(&g_app, 16, in, .buffer_attrs = {SfBufferAttr_HipcMapAlias | SfBufferAttr_In}, .buffers = {{e, (size_t)n * 24}});
    if (R_FAILED(rc)) return rc;
    Result c = serviceDispatchIn(&g_app, 404, app); // drops the old name and icon; the title works without it
    if (R_FAILED(c)) nx2d_log("title: HOME kept an old icon (0x%x)", c);
    return 0;
}
uint32_t plat_record_delete(uint64_t app) { return serviceDispatchIn(&g_app, 27, app); }

uint32_t plat_ticket_import(const void *t, size_t tn, const void *c, size_t cn) {
    Service es;
    Result rc = smGetService(&es, "es");
    if (R_FAILED(rc)) return rc;
    rc = serviceDispatch(&es, 1, .buffer_attrs = {SfBufferAttr_HipcMapAlias | SfBufferAttr_In, SfBufferAttr_HipcMapAlias | SfBufferAttr_In}, .buffers = {{t, tn}, {c, cn}});
    serviceClose(&es);
    return rc;
}
#endif
