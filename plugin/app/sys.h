// SPDX-License-Identifier: GPL-3.0-or-later
// What the console app needs from the system. sys_switch.c does it on the console, sys_host.c on
// a computer for tests. Files go through the C library, below sys_root().
#pragma once
#include "../source/status.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define SCREEN_W 1280
#define SCREEN_H 720

enum { KEY_UP = 1, KEY_DOWN = 2, KEY_A = 4, KEY_B = 8, KEY_L = 16, KEY_R = 32, KEY_PLUS = 64, KEY_LEFT = 128, KEY_RIGHT = 256, KEY_X = 512, KEY_Y = 1024, KEY_MINUS = 2048, KEY_ZL = 4096, KEY_ZR = 8192, KEY_STICK = 16384, KEY_STICK_L = 32768 };
// A file of the helper and this app: CONFIG in app.c, or its folder before 0.1.3 until the helper has moved that.
void home_path(char *out, size_t cap, const char *name);
typedef struct { unsigned keys; bool touch; int x, y; } sys_input; // touch: a finger is on the screen, at x, y

const char *sys_root(void); // "sdmc:" on the console: a path is this and "/..."
uint64_t sys_ms(void);
bool sys_local_time(int64_t *seconds); // the wall clock where the console is, as if it were UTC
int sys_users(char (*names)[33], int max); // of this console, to keep them out of exported logs
const char *sys_self(void); // the file that this program was started from, or ""
#ifndef NX2D_BUILD
#define NX2D_BUILD "" // the commit that this was built from
#endif
#ifdef NX2D_RELEASE
#define SHOWN_BUILD "" // the log still has it
#else
#define SHOWN_BUILD NX2D_BUILD
#endif
enum { PACK_HELPER, PACK_LOADER };
const uint8_t *sys_pack(int which, size_t *n); // a file that this app carries; NULL: this build has none
const char *sys_version(void); // of this running app, whatever is on the card by now
bool sys_address(char *out, size_t cap); // false: no network
void sys_random(void *out, size_t n); // fit for keys
int sys_web_port(void);           // tests: GitHub is played on this port of the computer. 0 on the console
const char *sys_web_root(void);   // tests: the certificate of that one, as PEM. NULL on the console

bool sys_light(void);             // the console's own theme is the white one

// ---- kaiHEN ----
bool sys_hen(void); // false: kaiHEN does not answer this program
enum { PLUG_STOPPED, PLUG_RUNNING, PLUG_CLOSING, PLUG_UNKNOWN };
int sys_plugin_state(const char *name);
enum { ACT_START = 1, ACT_STOP, ACT_RESTART }; // HenPluginAction
// Waits for the end. 0, or a result code; *still = it was asked to close and still runs.
uint32_t sys_plugin_action(const char *name, int action, bool *still);
const char *sys_plugin_step(void); // what the last action was doing when it ended
bool sys_helper_status(nx2d_status *out);
void sys_helper_file(char *out, size_t cap);

// Replaces the running kaiHEN with the one on the card and starts the plugins again. Returns true
// on success. *dead: this program's sessions are gone, so it can only close to the HOME Menu.
bool sys_reload(char *text, size_t cap, bool *dead);

bool sys_switch2_program(const void *start, size_t n); // the first 4 KiB of an .nro
bool sys_launch(const char *path);                     // when this program ends
#define LOADER "/switch/nx2upload/nx2-game.nro"         // nx2-flow's game loader, unchanged (docs/PLAY.md)
bool sys_play(const char *game);                       // the same, with the loader and this dump
// The saves that the console itself keeps of a game, one for each user. They are only read here; the helper changes them (saves.h).
typedef struct { uint64_t app, id, bytes; int64_t saved; uint8_t uid[16]; char user[33]; } sys_save; // saved: seconds since 1970, 0 = unknown
int sys_saves(uint64_t app, sys_save *out, int max);
int sys_helper_port(void);
uint32_t sys_save_open(const sys_save *s, char *folder, size_t cap); // 0: its files are in this folder
void sys_save_close(void);
void sys_usb(bool on, void (*say)(const char *line)); // the cable to the computer; off before this program's services end
unsigned sys_memory_mb(void);                          // what the game under this app has; 0: unknown
