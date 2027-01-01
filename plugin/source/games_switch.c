// SPDX-License-Identifier: GPL-3.0-or-later
// The games on the HOME Menu: what is installed where, how large it is, and when it was played.
// That the control data can be opened as a file system when NS answers 0x5010 is known from
// OunceCake, and the command for it from there and KaiDump; the code is our own. BuiltInSystem is never opened.
#ifdef __SWITCH__
#include "platform.h"
#include "platform_switch.h"
#include "server.h"
#include "playtime.h"
#include "titles.h"
#include <dirent.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <switch.h>

#define GAMES_MAX 512
enum { CARD, NAND, SD, PLACES };
static const NcmStorageId PLACE[PLACES] = {NcmStorageId_GameCard, NcmStorageId_BuiltInUser, NcmStorageId_SdCard};
typedef struct { u64 app, added, size[PLACES], update, dlc; u32 version, dlcs; } game;

static u64 app_of(const NcmContentMetaKey *k) { // updates are the game's ID + 0x800, DLC + 0x1000 and up
    return k->type == NcmContentMetaType_Application || k->type == NcmContentMetaType_Patch || k->type == NcmContentMetaType_AddOnContent ? k->id & ~0x1FFFull : 0;
}
static u64 when(u64 a, u64 b) { // the clock the user sees, or the network's
    return a > 1483228800 && a < 4102444800 ? a : b > 1483228800 && b < 4102444800 ? b : 0;
}
// When the console wrote a file of the game to the SD card. NS has no date: its "last updated" is a counter.
static u64 written(FsFileSystem *sd, const NcmContentId *id) {
    NcmContentStorage cs;
    char path[FS_MAX_PATH] = {0}, p[FS_MAX_PATH] = {0};
    FsTimeStampRaw t = {0};
    if (R_FAILED(ncmOpenContentStorage(&cs, NcmStorageId_SdCard))) return 0;
    Result rc = ncmContentStorageGetPath(&cs, path, sizeof path, id);
    ncmContentStorageClose(&cs);
    const char *in = R_SUCCEEDED(rc) ? strstr(path, "registered/") : NULL;
    if (!in) return 0;
    snprintf(p, sizeof p, "/Nintendo/Contents/%.700s", in);
    rc = fsFsGetFileTimeStampRaw(sd, p, &t);
    static bool said;
    if (!said) { said = true; nx2d_log("games: file dates: 0x%x, valid %u, %llu %llu", rc, t.is_valid, (unsigned long long)t.created, (unsigned long long)t.modified); }
    return R_FAILED(rc) ? 0 : when(t.created, t.modified);
}
static void sizes(game *g, int n) {
    NcmContentMetaKey *k = malloc(256 * sizeof *k);
    NcmContentInfo *c = malloc(64 * sizeof *c);
    FsFileSystem sd;
    const bool card = R_SUCCEEDED(fsOpenSdCardFileSystem(&sd));
    for (int p = 0; k && c && p < PLACES; p++) {
        NcmContentMetaDatabase db;
        if (R_FAILED(ncmOpenContentMetaDatabase(&db, PLACE[p]))) continue; // no card in the slot
        for (int i = 0; i < n; i++) {
            s32 total = 0, got = 0;
            // One game at a time: its ID and those of its updates and DLC lie in one range.
            if (R_FAILED(ncmContentMetaDatabaseList(&db, &total, &got, k, 256, NcmContentMetaType_Unknown, 0, g[i].app, g[i].app | 0x1FFF, NcmContentInstallType_Full))) continue;
            for (s32 j = 0; j < got && j < 256; j++) {
                if (app_of(&k[j]) != g[i].app) continue;
                u64 sum = 0;
                for (s32 at = 0, m = 0; R_SUCCEEDED(ncmContentMetaDatabaseListContentInfo(&db, &m, c, 64, &k[j], at)) && m > 0; at += m) {
                    for (s32 x = 0; x < m; x++) { u64 b; ncmContentInfoSizeToU64(&c[x], &b); sum += b; if (card && !g[i].added && PLACE[p] == NcmStorageId_SdCard && k[j].type == NcmContentMetaType_Application && c[x].content_type == NcmContentType_Control) g[i].added = written(&sd, &c[x].content_id); }
                    if (m < 64) break;
                }
                g[i].size[p] += sum;
                if (k[j].type == NcmContentMetaType_AddOnContent) { g[i].dlc += sum; g[i].dlcs++; }
                else { if (k[j].type == NcmContentMetaType_Patch) g[i].update += sum; if (k[j].version > g[i].version) g[i].version = k[j].version; }
            }
        }
        ncmContentMetaDatabaseClose(&db);
    }
    if (card) fsFsClose(&sd);
    free(k);
    free(c);
}
uint32_t plat_games_list(char **json) {
    static const size_t EACH = 420;
    *json = NULL;
    game *g = calloc(GAMES_MAX, sizeof *g);
    NsApplicationRecord *r = malloc(32 * sizeof *r);
    int n = 0;
    Result rc = !g || !r ? MAKERESULT(Module_Libnx, LibnxError_OutOfMemory) : plat_switch_version();
    if (R_SUCCEEDED(rc) && R_SUCCEEDED(rc = nsInitialize())) {
        for (s32 at = 0, got = 0; n < GAMES_MAX; at += got) {
            if (R_FAILED(rc = nsListApplicationRecord(r, 32, at, &got)) || got <= 0) break;
            for (s32 i = 0; i < got && n < GAMES_MAX; i++) if (r[i].application_id >= 0x0100000000010000ull) { g[n].app = r[i].application_id; n++; }
        }
        nsExit();
    }
    char *o = R_SUCCEEDED(rc) ? malloc((size_t)n * EACH + 3) : NULL;
    if (R_SUCCEEDED(rc) && !o) rc = MAKERESULT(Module_Libnx, LibnxError_OutOfMemory);
    if (o) {
        size_t k = 1;
        if (R_SUCCEEDED(ncmInitialize())) { sizes(g, n); ncmExit(); }
        Result pr = pdmqryInitialize();
        if (R_FAILED(pr)) nx2d_log("games: no play history (0x%x)", pr);
        o[0] = '[';
        for (int i = 0; i < n; i++) {
            PdmPlayStatistics p;
            memset(&p, 0, sizeof p);
            if (R_SUCCEEDED(pr)) { Result q = pdmqryQueryPlayStatisticsByApplicationId(g[i].app, true, &p); if (R_FAILED(q)) { memset(&p, 0, sizeof p); nx2d_log("games: no history of %016llx (0x%x)", (unsigned long long)g[i].app, q); } }
            // Add the time nx2-flow played, which the console's own record leaves out (docs/PLAY.md).
            uint64_t last = when(p.last_timestamp_user, p.last_timestamp_network);
            int64_t flast = playtime_last(g[i].app);
            if (flast > 0 && (uint64_t)flast > last) last = (uint64_t)flast;
            uint64_t minutes = p.playtime / 60000000000ull + playtime_seconds(g[i].app) / 60;
            k += (size_t)snprintf(o + k, EACH, "%s{\"id\":\"%016llx\",\"version\":%u,\"card\":%llu,\"nand\":%llu,\"sd\":%llu,\"update\":%llu,\"dlc\":%llu,\"dlcs\":%u,\"changed\":%llu,\"first\":%llu,\"last\":%llu,\"minutes\":%llu,\"launches\":%u}", i ? "," : "",
                (unsigned long long)g[i].app, (unsigned)g[i].version, (unsigned long long)g[i].size[CARD], (unsigned long long)g[i].size[NAND], (unsigned long long)g[i].size[SD], (unsigned long long)g[i].update, (unsigned long long)g[i].dlc, (unsigned)g[i].dlcs,
                (unsigned long long)g[i].added, (unsigned long long)when(p.first_timestamp_user, p.first_timestamp_network), (unsigned long long)last, (unsigned long long)minutes, (unsigned)p.total_launches);
        }
        if (R_SUCCEEDED(pr)) pdmqryExit();
        o[k++] = ']';
        o[k] = '\0';
        *json = o;
    }
    free(g);
    free(r);
    return rc;
}
uint32_t plat_game_delete(uint64_t app) {
    Result rc = plat_switch_version();
    if (R_FAILED(rc) || R_FAILED(rc = nsInitialize())) return rc;
    rc = nsDeleteApplicationCompletely(app);
    nsExit();
    return rc;
}

// Opens a content file's data by its path. fs wants the attributes that the game's own record has for the file:
// any other value is refused as an invalid argument (0x2ee202). libounce has no function for this command.
static Result open_content(FsStorage *out, const char *path, u8 attr) {
    char p[FS_MAX_PATH] = {0};
    snprintf(p, sizeof p, "%s", path);
    const struct { u8 attr, pad[3]; u32 type; } in = {attr, {0}, FsFileSystemType_ContentControl};
    return serviceDispatchIn(fsGetServiceSession(), 206, in, .buffer_attrs = {SfBufferAttr_HipcPointer | SfBufferAttr_In}, .buffers = {{p, sizeof p}}, .out_num_objects = 1, .out_objects = &out->s);
}
#define ICON_MAX 0x100000
#define CTL "nx2ctl:/"
// The whole file behind `head` free bytes. Icons of newer games are larger than the 128 KiB that NS's structure has room for.
static u8 *slurp(const char *path, size_t head, size_t max, size_t *n) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    rewind(f);
    u8 *b = size > 0 && (size_t)size <= max ? calloc(1, head + (size_t)size) : NULL;
    if (b && fread(b + head, 1, (size_t)size, f) != (size_t)size) { free(b); b = NULL; }
    fclose(f);
    if (b) *n = (size_t)size;
    return b;
}
// A Switch 2 Edition keeps its own name and icon in Acd_1, next to those of the Switch 1 game.
static bool read_control(u8 **out, size_t *got) {
    static const char *const DIRS[] = {CTL "Acd_1/", CTL};
    const size_t N = sizeof(NacpStruct);
    char p[320];
    size_t nn = 0, icon = 0;
    u8 *nacp = NULL, *all = NULL;
    for (int d = 0; d < 2 && !nacp; d++) { snprintf(p, sizeof p, "%scontrol.nacp", DIRS[d]); nacp = slurp(p, 0, N, &nn); if (nacp && nn != N) { free(nacp); nacp = NULL; } }
    if (!nacp) return false;
    for (int d = 0; d < 2 && !all; d++) {
        snprintf(p, sizeof p, "%sicon_AmericanEnglish.dat", DIRS[d]);
        all = slurp(p, N, ICON_MAX, &icon);
        DIR *o = all ? NULL : opendir(DIRS[d]);
        for (struct dirent *e; o && !all && (e = readdir(o));) if (!strncmp(e->d_name, "icon_", 5)) { snprintf(p, sizeof p, "%s%.255s", DIRS[d], e->d_name); all = slurp(p, N, ICON_MAX, &icon); }
        if (o) closedir(o);
    }
    if (all) { memcpy(all, nacp, N); free(nacp); } else { all = nacp; icon = 0; }
    *out = all;
    *got = N + icon;
    return true;
}
// An update's control data comes first: its version and name are the newer ones. Only reads.
Result plat_switch_control(u64 app, u8 **out, size_t *got) {
    static const NcmContentMetaType TYPE[] = {NcmContentMetaType_Patch, NcmContentMetaType_Application};
    static Mutex one; // there is one mount name
    const Result none = MAKERESULT(Module_Libnx, LibnxError_NotFound);
    Result rc = ncmInitialize(), last = none;
    if (R_FAILED(rc)) return rc;
    const char *step = "it has no files here";
    bool ok = false;
    NcmContentInfo *c = malloc(64 * sizeof *c);
    mutexLock(&one);
    for (int t = 0; c && t < 2 && !ok; t++) for (int p = 0; p < PLACES && !ok; p++) {
        NcmContentMetaDatabase db;
        NcmContentStorage cs;
        NcmContentMetaKey k[8];
        s32 total = 0, n = 0, m = 0;
        int best = -1;
        if (R_FAILED(ncmOpenContentMetaDatabase(&db, PLACE[p]))) continue;
        rc = ncmContentMetaDatabaseList(&db, &total, &n, k, 8, TYPE[t], 0, app, app | 0x1FFF, NcmContentInstallType_Full);
        for (s32 i = 0; R_SUCCEEDED(rc) && i < n && i < 8; i++) if (app_of(&k[i]) == app && (best < 0 || k[i].version > k[best].version)) best = (int)i;
        if (best >= 0 && R_FAILED(rc = ncmContentMetaDatabaseListContentInfo(&db, &m, c, 64, &k[best], 0))) { last = rc; step = "list"; m = 0; }
        ncmContentMetaDatabaseClose(&db);
        if (best < 0 || m <= 0 || R_FAILED(ncmOpenContentStorage(&cs, PLACE[p]))) continue;
        // Files of a Switch 2 Edition's own program have attributes: those first.
        for (int own = 1; own >= 0 && !ok; own--) for (s32 i = 0; i < m && i < 64 && !ok; i++) {
            const u8 attr = c[i].attr & 0xF;
            if (c[i].content_type != NcmContentType_Control || (attr != 0) != own) continue;
            char path[FS_MAX_PATH] = {0};
            FsStorage st = {0};
            if (R_FAILED(rc = ncmContentStorageGetPath(&cs, path, sizeof path, &c[i].content_id))) { last = rc; step = "path"; continue; }
            if (R_FAILED(rc = open_content(&st, path, attr))) { last = rc; step = "open"; continue; }
            if (R_FAILED(rc = romfsMountFromStorage(st, 0, "nx2ctl"))) { // it closes the storage itself, unless out of memory
                if (R_MODULE(rc) == Module_Libnx && R_DESCRIPTION(rc) == LibnxError_OutOfMemory) fsStorageClose(&st);
                last = rc; step = "mount";
                continue;
            }
            ok = read_control(out, got);
            romfsUnmount("nx2ctl");
            if (!ok) { last = none; step = "read"; }
        }
        ncmContentStorageClose(&cs);
    }
    mutexUnlock(&one);
    free(c);
    ncmExit();
    if (!ok) nx2d_log("games: no name of %016llx in its files: %s (0x%x)", (unsigned long long)app, step, last);
    return ok ? 0 : last;
}
#endif
