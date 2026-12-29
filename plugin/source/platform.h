// SPDX-License-Identifier: GPL-3.0-or-later
// The only things nx2d needs from the system. platform_switch.c implements them with
// libounce, platform_host.c with POSIX, so that the server is tested on a computer.
//
// Storage paths are always relative to the SD root and start with '/'. There is
// deliberately no way to name any other storage here: the Switch implementation holds one
// FsFileSystem, the SD card's.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// ---- threads and time ----
typedef struct plat_thread plat_thread;
typedef struct plat_mutex plat_mutex;
typedef struct plat_sem plat_sem;

plat_thread *plat_thread_start(void (*fn)(void *), void *arg); // NULL on failure
plat_thread *plat_thread_start_stack(void (*fn)(void *), void *arg, size_t stack);
void plat_thread_join(plat_thread *t);                         // also frees it
plat_mutex *plat_mutex_new(void);
void plat_mutex_lock(plat_mutex *m);
bool plat_mutex_try(plat_mutex *m); // true = locked now
void plat_mutex_unlock(plat_mutex *m);
plat_sem *plat_sem_new(unsigned initial);
void plat_sem_wait(plat_sem *s);
void plat_sem_post(plat_sem *s);
void plat_sem_free(plat_sem *s);
uint64_t plat_now_ms(void);
bool plat_local_time(int64_t *seconds); // the wall clock where the console is, as if it were UTC
void plat_sleep_ms(unsigned ms);
void plat_random(void *out, size_t n);

// ---- transfer memory: one block, held only while a transfer runs ----
void *plat_xfer_alloc(size_t size);
void plat_xfer_free(void *p, size_t size);

// ---- for SW2Transfer's server (fast.h) ----
bool plat_grow(void); // memory for it. Only at the start, before any transfer. False: there is not enough
// Lets the C library's own files and its clock work. Returns what goes before a path; NULL: it failed.
const char *plat_stdio_open(void);
void plat_stdio_close(void);

// ---- SD card. Functions return 0 or an errno value. ----
typedef struct plat_file plat_file;
typedef struct plat_dir plat_dir;
enum { PLAT_MISSING = 0, PLAT_FILE = 1, PLAT_DIR = 2 };

typedef struct {
    int type;
    uint64_t size;
    char name[772]; // longest FS entry name, with NUL
} plat_dirent;

int plat_stat(const char *path, int *type, uint64_t *size); // a missing path is success
int plat_open_read(const char *path, plat_file **out, uint64_t *size);
// Opens for writing at any offset, creating the file. keep = existing bytes to keep.
int plat_open_write(const char *path, uint64_t keep, plat_file **out);
int plat_read(plat_file *f, uint64_t off, void *buf, size_t n);  // all n bytes, or an error
int plat_write(plat_file *f, uint64_t off, const void *buf, size_t n);
int plat_close(plat_file *f, bool flush);
// Until the folder that versions before 0.1.3 used could be moved (nx2d_move_home), paths below NX2D_CONFIG_DIR lead there.
extern bool g_plat_old_home;
const char *plat_place(const char *path, char *out, size_t cap);
int plat_mkdir(const char *path); // an existing folder is success
int plat_unlink(const char *path);
int plat_rmdir(const char *path);
int plat_rename(const char *from, const char *to);
int plat_opendir(const char *path, plat_dir **out);
int plat_readdir(plat_dir *d, plat_dirent *e); // 1 = entry, 0 = end, -1 = error
void plat_closedir(plat_dir *d);
int plat_space(uint64_t *free_bytes, uint64_t *total_bytes);

// ---- console state ----
// Resets the timer for automatic sleep, as a button press does. Nothing is stored: without
// further calls the console sleeps as usual. 0, or the system's result code.
uint32_t plat_stay_awake(void);
uint64_t plat_running_app(void); // 0 = HOME Menu or unknown
void plat_times(const char *path, int64_t *made, int64_t *saved); // Unix seconds, 0 = unknown

// ---- kaiHEN plugins, through HEN's own service (PLUGINS.md) ----
enum { PLUGIN_START = 1, PLUGIN_STOP, PLUGIN_RESTART, PLUGIN_FORCE_STOP, PLUGIN_FORCE_RESTART }; // HenPluginAction
#define PLUGIN_NAME_CAP 64
typedef struct {
    uint32_t result;  // 0, or the system's result code
    uint32_t stage;   // HenPluginStage
    uint32_t outcome; // HenPluginOutcome
} plat_plugin_result;
// Calls fn for each running plugin. closing = asked to close, still running.
int plat_plugins_running(void (*fn)(void *ctx, const char *name, bool closing), void *ctx);
// Runs one action and waits for its end. wait = false returns as soon as HEN accepts it.
int plat_plugin_action(const char *name, int action, bool wait, plat_plugin_result *out);

// ---- installed games (titles.c). Results are 0 or the system's result code. ----
// The storages have no others on purpose: 3, where the system itself lives, is refused.
enum { PLAT_STORE_CARD = 2, PLAT_STORE_USER = 4, PLAT_STORE_SD = 5 };
#define PLAT_RECORDS_MAX 256
// Opens the content storage, its title list and HOME's list. The calls below need it.
uint32_t plat_title_open(int storage);
void plat_title_close(void);
uint32_t plat_system_version(void); // as titles state it: major << 26 | minor << 20 | micro << 16; 0 = unknown
uint32_t plat_title_space(uint64_t *free_bytes);
uint32_t plat_placeholder_id(uint8_t ph[16]);
uint32_t plat_placeholder_create(const uint8_t id[16], const uint8_t ph[16], uint64_t size);
uint32_t plat_placeholder_write(const uint8_t ph[16], uint64_t off, const void *data, size_t n);
uint32_t plat_placeholder_delete(const uint8_t ph[16]);
uint32_t plat_placeholder_flush(void);
uint32_t plat_content_has(const uint8_t id[16], bool *has);
uint32_t plat_content_register(const uint8_t id[16], const uint8_t ph[16]);
uint32_t plat_content_delete(const uint8_t id[16]);
uint32_t plat_content_unused(const uint8_t id[16], bool *unused); // no title in this storage's list has it
uint32_t plat_content_check(const uint8_t ph[16], uint8_t attr); // 0: the system opens this file
uint32_t plat_content_meta(const uint8_t ph[16], void *out, size_t cap, size_t *len); // the .cnmt inside
// key: 16 bytes, NcmContentMetaKey
uint32_t plat_meta_has(const uint8_t key[16], bool *has);
uint32_t plat_meta_any(uint64_t id, bool *has); // any version, on either storage
uint32_t plat_meta_set(const uint8_t key[16], const void *data, size_t n);
uint32_t plat_meta_remove(const uint8_t key[16]);
// entries: 24 bytes, a key, the storage and padding. No record at all is success with 0 entries.
uint32_t plat_record_list(uint64_t app, uint8_t (*out)[24], int *n);
uint32_t plat_record_push(uint64_t app, const uint8_t (*entries)[24], int n);
uint32_t plat_record_delete(uint64_t app);
uint32_t plat_ticket_import(const void *tik, size_t tn, const void *cert, size_t cn);

// ---- save data of games (saves.c). Results are 0 or the system's result code. ----
#define PLAT_SAVES_MAX 512
enum { PLAT_SAVE_USER = 1, PLAT_SAVE_DEVICE = 3 }; // FsSaveDataType; the system's own saves are left out
typedef struct { uint64_t id, app, bytes; int type; uint8_t uid[16]; uint16_t index; uint8_t rank; char user[33]; } plat_save_info;
typedef struct plat_save plat_save;
typedef struct plat_save_dir plat_save_dir;
uint32_t plat_saves(plat_save_info *out, int *n); // room for PLAT_SAVES_MAX
uint32_t plat_save_size(const plat_save_info *i, uint64_t *data, uint64_t *journal, int64_t *saved); // saved: seconds since 1970, 0 = unknown
uint32_t plat_save_open(const plat_save_info *i, bool write, plat_save **out);
void plat_save_close(plat_save *s); // drops changes since the last commit
uint32_t plat_save_opendir(plat_save *s, const char *path, plat_save_dir **out);
int plat_save_readdir(plat_save_dir *d, plat_dirent *e); // as plat_readdir
void plat_save_closedir(plat_save_dir *d);
uint32_t plat_save_read(plat_save *s, const char *path, uint64_t off, void *buf, size_t n);
uint32_t plat_save_clear(plat_save *s);
uint32_t plat_save_mkdir(plat_save *s, const char *path);
uint32_t plat_save_create(plat_save *s, const char *path, uint64_t size);
uint32_t plat_save_write(plat_save *s, const char *path, uint64_t off, const void *buf, size_t n);
uint32_t plat_save_commit(plat_save *s);
// The game's name and icon as the console keeps them (NsApplicationControlData); free() it.
// the games on the HOME Menu (games_*.c), as a JSON list: sizes in bytes by place, times in seconds since 1970, 0 = unknown
uint32_t plat_games_list(char **json);
uint32_t plat_game_delete(uint64_t app); // with its updates and DLC, by the system's own call; saves stay
uint32_t plat_app_info(uint64_t app, void **out, size_t *n);
// the album (album_*.c): a JSON list of captures; one read, whole for a screenshot, in 256 KiB blocks for a clip
uint32_t plat_album_list(char **json);
uint32_t plat_album_delete(const char *id); // for good
uint32_t plat_album_read(const char *id, uint64_t off, uint64_t want, void **out, size_t *n, uint64_t *total);
