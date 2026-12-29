// SPDX-License-Identifier: GPL-3.0-or-later
// Switch 2 platform (libounce). g_sd, the SD card, is the only file system ever opened.
#ifdef __SWITCH__
#include "platform.h"
#include "platform_switch.h"
#include <errno.h>
#include <kaihen.h>
#include <kaihen/plugin.h>
#include <stdlib.h>
#include <string.h>
#include <switch.h>

#define STACK_SIZE 0x8000
#define PRIORITY 0x2C
#define HEAP_STEP 0x200000 // svcSetHeapSize works in 2 MiB steps

static FsFileSystem g_sd;

Result plat_switch_open_sd(void) { return fsOpenSdCardFileSystem(&g_sd); }
void plat_switch_close_sd(void) { fsFsClose(&g_sd); }

static int fs_errno(Result rc) {
    if (R_SUCCEEDED(rc)) return 0;
    if (R_MODULE(rc) != 2) return EIO;
    int d = R_DESCRIPTION(rc);
    if (d == 1) return ENOENT;
    if (d == 2) return EEXIST;
    if (d == 7) return EBUSY; // the file is open elsewhere
    if (d == 8) return ENOTEMPTY;
    if (d >= 30 && d <= 45) return ENOSPC;
    return EIO;
}

// FS calls send FS_MAX_PATH bytes from the path pointer, whatever the string's length, so
// every path is copied into a buffer of that size first.
typedef struct { char s[FS_MAX_PATH]; } fs_path;
static fs_path P(const char *p) {
    fs_path r;
    memset(&r, 0, sizeof r);
    strncpy(r.s, p, sizeof r.s - 1);
    return r;
}

struct plat_thread { Thread t; };
struct plat_mutex { Mutex m; };
struct plat_sem { Semaphore s; };

plat_thread *plat_thread_start(void (*fn)(void *), void *arg) { return plat_thread_start_stack(fn, arg, STACK_SIZE); }
plat_thread *plat_thread_start_stack(void (*fn)(void *), void *arg, size_t stack) {
    plat_thread *t = calloc(1, sizeof *t);
    if (!t) return NULL;
    if (R_FAILED(threadCreate(&t->t, fn, arg, NULL, stack, PRIORITY, -2))) { free(t); return NULL; }
    if (R_FAILED(threadStart(&t->t))) { threadClose(&t->t); free(t); return NULL; }
    return t;
}
void plat_thread_join(plat_thread *t) { threadWaitForExit(&t->t); threadClose(&t->t); free(t); }
plat_mutex *plat_mutex_new(void) { plat_mutex *m = malloc(sizeof *m); if (m) mutexInit(&m->m); return m; }
void plat_mutex_lock(plat_mutex *m) { mutexLock(&m->m); }
bool plat_mutex_try(plat_mutex *m) { return mutexTryLock(&m->m); }
void plat_mutex_unlock(plat_mutex *m) { mutexUnlock(&m->m); }
plat_sem *plat_sem_new(unsigned n) { plat_sem *s = malloc(sizeof *s); if (s) semaphoreInit(&s->s, n); return s; }
void plat_sem_wait(plat_sem *s) { semaphoreWait(&s->s); }
void plat_sem_post(plat_sem *s) { semaphoreSignal(&s->s); }
void plat_sem_free(plat_sem *s) { free(s); }
uint64_t plat_now_ms(void) { return armTicksToNs(armGetSystemTick()) / 1000000; }
bool plat_local_time(int64_t *o) { // the session is not kept
    u64 t = 0;
    TimeCalendarTime c;
    TimeCalendarAdditionalInfo i = {0};
    if (R_FAILED(timeInitialize())) return false;
    bool ok = R_SUCCEEDED(timeGetCurrentTime(TimeType_Default, &t)) && t;
    if (ok && R_FAILED(timeToCalendarTimeWithMyRule(t, &c, &i))) i.offset = 0;
    timeExit();
    *o = (int64_t)t + i.offset;
    return ok;
}
void plat_sleep_ms(unsigned ms) { svcSleepThread((s64)ms * 1000000); }
void plat_random(void *o, size_t n) { randomGet(o, n); }

// The process heap: first malloc's part, then the block of a transfer. malloc's part has room for
// sockets (1 MiB pool), sessions, listings and two SSH sessions. plat_grow() makes it larger, in
// place, which malloc notices by fake_heap_end. server.c holds one transfer block at a time; it goes
// back to the system when the transfer ends.
extern char *fake_heap_start, *fake_heap_end;
static u8 *g_heap;
static size_t g_heap_size = 2 * HEAP_STEP;
void __libnx_initheap(void) {
    void *p = NULL;
    if (R_FAILED(svcSetHeapSize(&p, g_heap_size))) svcExitProcess(); // leave quietly, kaiHEN goes on
    g_heap = p;
    fake_heap_start = p;
    fake_heap_end = fake_heap_start + g_heap_size;
}
bool plat_grow(void) {
    // SW2Transfer's sizes: 32 MiB for sockets, 24 MiB of buffers, and room to work.
    static const size_t more[] = {80 << 20, 72 << 20};
    for (size_t i = 0; i < sizeof more / sizeof *more; i++) {
        void *p = NULL;
        size_t n = 2 * HEAP_STEP + more[i];
        if (R_FAILED(svcSetHeapSize(&p, n))) continue;
        g_heap_size = n;
        fake_heap_end = fake_heap_start + n;
        return true;
    }
    return false;
}
void *plat_xfer_alloc(size_t size) {
    void *p = NULL;
    size = (size + HEAP_STEP - 1) / HEAP_STEP * HEAP_STEP;
    return R_SUCCEEDED(svcSetHeapSize(&p, g_heap_size + size)) ? g_heap + g_heap_size : NULL;
}
void plat_xfer_free(void *p, size_t size) { (void)p; (void)size; void *q; svcSetHeapSize(&q, g_heap_size); }

// SW2Transfer opens its settings with fopen() and asks time() when a sign-in ends.
void __libnx_init_time(void); // in libounce, not in its headers
static bool g_time;
const char *plat_stdio_open(void) {
    FsFileSystem sd; // a session of its own: closing the device closes it
    if (R_FAILED(fsOpenSdCardFileSystem(&sd))) return NULL;
    if (fsdevMountDevice("sdmc", sd) < 0) { fsFsClose(&sd); return NULL; }
    if ((g_time = R_SUCCEEDED(timeInitialize()))) __libnx_init_time();
    return "sdmc:";
}
void plat_stdio_close(void) {
    fsdevUnmountDevice("sdmc");
    if (g_time) timeExit();
    g_time = false;
}

struct plat_file { FsFile f; };
struct plat_dir { FsDir d; FsDirectoryEntry e; };

int plat_stat(const char *p, int *type, uint64_t *size) {
    FsDirEntryType t;
    *type = PLAT_MISSING;
    if (size) *size = 0;
    int e = fs_errno(fsFsGetEntryType(&g_sd, P(p).s, &t));
    if (e) return e == ENOENT ? 0 : e;
    *type = t == FsDirEntryType_Dir ? PLAT_DIR : PLAT_FILE;
    if (*type == PLAT_DIR || !size) return 0;
    plat_file *f;
    if ((e = plat_open_read(p, &f, size))) return e;
    return plat_close(f, false);
}
static int open_file(const char *p, u32 mode, plat_file **out) {
    plat_file *f = malloc(sizeof *f);
    if (!f) return ENOMEM;
    int e = fs_errno(fsFsOpenFile(&g_sd, P(p).s, mode, &f->f));
    if (e) free(f); else *out = f;
    return e;
}
int plat_open_read(const char *p, plat_file **out, uint64_t *size) {
    s64 n = 0;
    int e;
    // Somebody writes to it now, a log for example. That takes a moment.
    for (int i = 0; (e = open_file(p, FsOpenMode_Read, out)) == EBUSY && i < 10; i++) plat_sleep_ms(20);
    if (e) return e;
    if ((e = fs_errno(fsFileGetSize(&(*out)->f, &n)))) { plat_close(*out, false); return e; }
    *size = (uint64_t)n;
    return 0;
}
int plat_open_write(const char *p, uint64_t keep, plat_file **out) {
    int e = fs_errno(fsFsCreateFile(&g_sd, P(p).s, 0, 0));
    if (e && e != EEXIST) return e;
    if ((e = open_file(p, FsOpenMode_Write | FsOpenMode_Append, out))) return e;
    if ((e = fs_errno(fsFileSetSize(&(*out)->f, (s64)keep)))) plat_close(*out, false);
    return e;
}
int plat_read(plat_file *f, uint64_t off, void *b, size_t n) {
    u64 got = 0;
    int e = fs_errno(fsFileRead(&f->f, (s64)off, b, n, FsReadOption_None, &got));
    return e ? e : got == n ? 0 : EIO;
}
int plat_write(plat_file *f, uint64_t off, const void *b, size_t n) {
    return fs_errno(fsFileWrite(&f->f, (s64)off, b, n, FsWriteOption_None));
}
int plat_close(plat_file *f, bool flush) {
    int e = flush ? fs_errno(fsFileFlush(&f->f)) : 0;
    fsFileClose(&f->f);
    free(f);
    return e;
}
int plat_mkdir(const char *p) {
    int t, e = fs_errno(fsFsCreateDirectory(&g_sd, P(p).s));
    return e == EEXIST && !plat_stat(p, &t, NULL) && t == PLAT_DIR ? 0 : e;
}
int plat_unlink(const char *p) { return fs_errno(fsFsDeleteFile(&g_sd, P(p).s)); }
int plat_rmdir(const char *p) { return fs_errno(fsFsDeleteDirectory(&g_sd, P(p).s)); } // empty folders only
int plat_rename(const char *a, const char *b) {
    int t, e = plat_stat(a, &t, NULL);
    if (e) return e;
    if (t == PLAT_MISSING) return ENOENT;
    return fs_errno(t == PLAT_DIR ? fsFsRenameDirectory(&g_sd, P(a).s, P(b).s) : fsFsRenameFile(&g_sd, P(a).s, P(b).s));
}
int plat_opendir(const char *p, plat_dir **out) {
    plat_dir *d = malloc(sizeof *d);
    if (!d) return ENOMEM;
    int e = fs_errno(fsFsOpenDirectory(&g_sd, P(p).s, FsDirOpenMode_ReadDirs | FsDirOpenMode_ReadFiles, &d->d));
    if (e) free(d); else *out = d;
    return e;
}
int plat_readdir(plat_dir *d, plat_dirent *e) {
    s64 n = 0;
    if (R_FAILED(fsDirRead(&d->d, &n, 1, &d->e))) return -1;
    if (n == 0) return 0;
    e->type = d->e.type == FsDirEntryType_Dir ? PLAT_DIR : PLAT_FILE;
    e->size = e->type == PLAT_FILE ? (uint64_t)d->e.file_size : 0;
    strncpy(e->name, d->e.name, sizeof e->name - 1);
    e->name[sizeof e->name - 1] = '\0';
    return 1;
}
void plat_closedir(plat_dir *d) { fsDirClose(&d->d); free(d); }
int plat_space(uint64_t *f, uint64_t *t) {
    s64 a = 0, b = 0;
    int e = fs_errno(fsFsGetFreeSpace(&g_sd, P("/").s, &a));
    if (!e) e = fs_errno(fsFsGetTotalSpace(&g_sd, P("/").s, &b));
    *f = (uint64_t)a;
    *t = (uint64_t)b;
    return e;
}
uint32_t plat_stay_awake(void) {
    Result rc = idlesysInitialize();
    if (R_FAILED(rc)) return rc;
    rc = idlesysReportUserIsActive();
    idlesysExit();
    return rc;
}
uint64_t plat_running_app(void) { return pluginRunningApplication(); }
void plat_times(const char *p, int64_t *made, int64_t *saved) {
    FsTimeStampRaw t = {0};
    bool ok = R_SUCCEEDED(fsFsGetFileTimeStampRaw(&g_sd, P(p).s, &t)) && t.is_valid;
    *made = ok ? (int64_t)t.created : 0;
    *saved = ok ? (int64_t)t.modified : 0;
}
int64_t plat_created(const char *p) {
    FsTimeStampRaw t = {0};
    return R_SUCCEEDED(fsFsGetFileTimeStampRaw(&g_sd, P(p).s, &t)) && t.is_valid ? (int64_t)t.created : 0;
}

// A session with HEN, opened the way PLUGINS.md describes for plugins, and closed after each
// use: HEN may replace itself (a reload), which ends the sessions with the old one.
static Result hen_open(Service *ro, Service *hen) {
    Result rc = smGetService(ro, "ldr:ro");
    if (R_FAILED(rc)) return rc;
    if (R_SUCCEEDED(rc = kaihenAttachProcess(ro))) rc = kaihenOpenHomebrewSession(ro, hen);
    if (R_FAILED(rc)) serviceClose(ro);
    return rc;
}
static void hen_close(Service *ro, Service *hen) { serviceClose(hen); serviceClose(ro); }
static int hen_errno(Result rc) {
    if (R_SUCCEEDED(rc)) return 0;
    if (rc == KAIHEN_RESULT_UNKNOWN_COMMAND || rc == MAKERESULT(Module_Libnx, LibnxError_BadInput)) return ENOSYS;
    if (rc == KAIHEN_RESULT_PLUGIN_BUSY || rc == MAKERESULT(Module_Libnx, LibnxError_NotInitialized)) return EBUSY;
    if (rc == KAIHEN_RESULT_PLUGIN_UNKNOWN) return ENOTSUP;
    if (rc == MAKERESULT(Module_Libnx, LibnxError_AlreadyInitialized)) return EALREADY;
    if (rc == MAKERESULT(Module_Libnx, LibnxError_NotFound)) return ESRCH;
    return EIO;
}
int plat_plugins_running(void (*fn)(void *, const char *, bool), void *ctx) {
    Service ro, hen;
    HenPluginName name;
    Result rc = hen_open(&ro, &hen);
    if (R_FAILED(rc)) return hen_errno(rc);
    for (u32 i = 0; i < 128 && R_SUCCEEDED(rc = henGetRunningPluginName(&hen, i, &name)); i++) {
        HenPluginProcess p = {0};
        name.name[sizeof name.name - 1] = '\0';
        if (R_SUCCEEDED(henGetPluginProcess(&hen, &name, &p)) && p.state != HenPluginState_Stopped) fn(ctx, name.name, p.state == HenPluginState_Closing);
    }
    hen_close(&ro, &hen);
    return R_SUCCEEDED(rc) || rc == MAKERESULT(Module_Libnx, LibnxError_NotFound) ? 0 : hen_errno(rc);
}
int plat_plugin_action(const char *name, int action, bool wait, plat_plugin_result *out) {
    Service ro, hen;
    HenPluginName n = {0};
    HenPluginActionStatus s = {0};
    memset(out, 0, sizeof *out);
    strncpy(n.name, name, sizeof n.name - 1);
    Result rc = hen_open(&ro, &hen);
    if (R_FAILED(rc)) return hen_errno(rc);
    rc = henRunPluginAction(&hen, &n, (HenPluginAction)action);
    // HEN's own limits are shorter than a minute.
    for (int i = 0; R_SUCCEEDED(rc) && wait && i < 600; i++) {
        svcSleepThread(100000000);
        rc = henGetPluginActionStatus(&hen, &s);
        if (s.phase == HenPluginActionPhase_Finished) break;
    }
    hen_close(&ro, &hen);
    if (R_FAILED(rc)) return hen_errno(rc);
    if (wait && s.phase != HenPluginActionPhase_Finished) return ETIMEDOUT;
    *out = (plat_plugin_result){.result = s.result, .stage = s.stage, .outcome = s.outcome};
    return 0;
}
#endif
