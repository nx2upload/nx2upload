// SPDX-License-Identifier: GPL-3.0-or-later
// Joins SW2Transfer's server to the helper: see sw2.h. The loop follows plugin/plugin_main.cpp in
// SW2Transfer. Two things differ. Its log goes into the helper's log, so that it holds no file open.
// And every path it uses passes the helper's own rules (paths.h): the makefile compiles its vfs.cpp as
// "vfs_sd", and the "vfs" that the rest of it calls is the one below.
#include "sw2.h"
#include "net.h"
#include "ops.h"
#include "auth.h"
#include "vfs_sd.h" // its vfs.h with that other name, made by the makefile
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <string>
extern "C" {
#include "../source/paths.h"
#include "../source/platform.h"
}

#define EMBED(name, file) \
    __asm__(".pushsection .rodata." #name ",\"a\",%progbits\n.balign 16\n.global " #name "\n" #name ":\n.incbin \"" file "\"\n.global " #name "_end\n" #name "_end:\n.byte 0\n.popsection\n"); \
    extern "C" const char name[], name##_end[];
EMBED(sw2_page, SW2_DIR "/romfs/web/index.html")
EMBED(sw2_picture, SW2_DIR "/romfs/web/favicon.png")
EMBED(sw2_script, SW2_DIR "/tools/sw2xfer.py")

std::string g_webPage, g_clientScript, g_favicon;
const char *g_appVersion = SW2_VERSION;
const char *g_buildLabel = SW2_VERSION " (in nx2upload " NX2D_VERSION ")";
Conn *makeHttpConn(int fd);
Conn *makeFtpConn(int fd);

// ---------------------------------------------------------------- the log
// net.cpp opens its log with this in place of fopen (makefile).
static ssize_t log_write(void *, const char *b, size_t n) {
    for (size_t at = 0; at < n;) {
        const char *e = (const char *)memchr(b + at, '\n', n - at);
        size_t k = e ? (size_t)(e - b) - at : n - at;
        const char *s = b + at;
        size_t skip = 0;
        if (k && s[0] == '[' && (e = (const char *)memchr(s, ']', k))) skip = (size_t)(e - s) + 2; // its own clock
        if (k > skip) nx2d_log("sw2: %.*s", (int)(k - skip), s + skip);
        at += k + 1;
    }
    return (ssize_t)n;
}
FILE *sw2_fopen(const char *, const char *) {
#ifdef __APPLE__
    return funopen(nullptr, nullptr, [](void *c, const char *b, int n) { return (int)log_write(c, b, (size_t)n); }, nullptr, nullptr);
#else
    cookie_io_functions_t io = {};
    io.write = log_write;
    return fopencookie(nullptr, "w", io);
#endif
}

// ---------------------------------------------------------------- the helper's rules for paths
namespace vfs {
struct File { vfs_sd::FileRef f; std::string path; };
void (*logHook)(const char *) = nullptr;

static const char *const CLOSED = "that folder is protected";
static bool plain(const std::string &p, char out[PATH_CAP]) { return p.size() < PATH_CAP && sd_path(p.c_str(), out); }
static bool may_read(const std::string &p) { char c[PATH_CAP]; return plain(p, c) && !is_secret(c); }
static bool may_write(const std::string &p) { char c[PATH_CAP]; return plain(p, c) && !is_secret(c) && writable(c); }
static bool may_remove(const std::string &p) { char c[PATH_CAP]; return plain(p, c) && !is_secret(c) && removable(c); }
static FileRef wrap(vfs_sd::FileRef f, const std::string &p) { return f ? std::make_shared<File>(File{std::move(f), p}) : nullptr; }

void init(const std::string &root) { vfs_sd::init(root); vfs_sd::logHook = [](const char *s) { if (logHook) logHook(s); }; }
std::string resolve(const std::string &cwd, const std::string &arg) { return vfs_sd::resolve(cwd, arg); }
std::string parentOf(const std::string &p) { return vfs_sd::parentOf(p); }
std::string baseName(const std::string &p) { return vfs_sd::baseName(p); }
FileRef openRead(const std::string &p, std::string &err) {
    if (!may_read(p)) { err = "not found"; return nullptr; }
    return wrap(vfs_sd::openRead(p, err), p);
}
FileRef openWrite(const std::string &p, Trunc t, int64_t presize, std::string &err) {
    if (!may_write(p)) { err = CLOSED; return nullptr; }
    return wrap(vfs_sd::openWrite(p, t == TRUNC_FORCE ? vfs_sd::TRUNC_FORCE : t == TRUNC_IF_IDLE ? vfs_sd::TRUNC_IF_IDLE : vfs_sd::TRUNC_NO, presize, err), p);
}
int64_t read(File *f, int64_t off, void *b, size_t n) { return vfs_sd::read(f->f.get(), off, b, n); }
bool write(File *f, int64_t off, const void *b, size_t n) { return vfs_sd::write(f->f.get(), off, b, n); }
int64_t size(File *f) { return vfs_sd::size(f->f.get()); }
const std::string &pathOf(File *f) { return f->path; }
void reap(bool all) { vfs_sd::reap(all); }
void release(const std::string &p) { vfs_sd::release(p); }
bool inUse(const std::string &p) { return vfs_sd::inUse(p); }
Kind stat(const std::string &p, int64_t *n) {
    if (!may_read(p)) return NONE;
    vfs_sd::Kind k = vfs_sd::stat(p, n);
    return k == vfs_sd::DIR_ ? DIR_ : k == vfs_sd::FILE_ ? FILE_ : NONE;
}
int64_t modifiedTime(const std::string &p) { return may_read(p) ? vfs_sd::modifiedTime(p) : 0; }
bool list(const std::string &p, std::vector<Entry> &out, std::string &err) {
    if (!may_read(p)) { err = "not found"; return false; }
    std::vector<vfs_sd::Entry> l;
    if (!vfs_sd::list(p, l, err)) return false;
    for (auto &e : l) {
        std::string at = p == "/" ? "/" + e.name : p + "/" + e.name;
        if (is_secret(at.c_str())) continue;
        Entry o;
        o.name = e.name; o.dir = e.dir; o.size = e.size; o.created = e.created; o.modified = e.modified;
        out.push_back(o);
    }
    return true;
}
bool mkdir(const std::string &p, std::string &err) { if (!may_write(p)) { err = CLOSED; return false; } return vfs_sd::mkdir(p, err); }
bool mkdirs(const std::string &p) { return p == "/" || (may_write(p) && vfs_sd::mkdirs(p)); }
bool removeFile(const std::string &p, std::string &err) { if (!may_remove(p)) { err = CLOSED; return false; } return vfs_sd::removeFile(p, err); }
bool removeDir(const std::string &p, bool all, std::string &err) { if (!may_remove(p)) { err = CLOSED; return false; } return vfs_sd::removeDir(p, all, err); }
bool rename(const std::string &a, const std::string &b, std::string &err) { if (!may_remove(a) || !may_write(b)) { err = CLOSED; return false; } return vfs_sd::rename(a, b, err); }
int64_t freeSpace() { return vfs_sd::freeSpace(); }
bool readOnly(const std::string &p) { return p != "/" && !may_write(p); }
}

// ---------------------------------------------------------------- run
static ServerConfig g_cfg;
static bool g_serving, g_paused;
static uint64_t g_next, g_paused_at, g_knocked, g_ticks;
static std::string g_last;

bool sw2_open(const char *root, const char *password, int port) {
    try {
        setLogFile("the helper's log");
        g_webPage.assign(sw2_page, (size_t)(sw2_page_end - sw2_page));
        g_favicon.assign(sw2_picture, (size_t)(sw2_picture_end - sw2_picture));
        g_clientScript.assign(sw2_script, (size_t)(sw2_script_end - sw2_script));
        vfs::init(root);
        // Its record of the password stays the same while the password does, so that sign-ins last.
        auth::init(std::string(root) + FAST_KEYS);
        if (!auth::enabled() || !auth::checkPassword(password)) auth::setPassword(password);
        // Never open to everybody: without a password it does not start.
        if (!auth::enabled() || !auth::checkPassword(password)) { closeLogFile(); return false; }
        g_cfg.httpPort = port;
        if (port != ServerConfig().httpPort) g_cfg.ftpPort = port + 1; // tests
        g_cfg.netThreads = 2;
        g_cfg.diskThreads = 4;
        g_sockMode = "in the nx2upload helper";
        nx2d_log("SW2Transfer %s by Rodpad", g_buildLabel);
        return true;
    } catch (const std::exception &e) {
        nx2d_log("SW2Transfer cannot start: %s", e.what());
        closeLogFile();
        return false;
    }
}
static void halt() { if (g_serving) serverStop(); g_serving = false; }
void sw2_tick(void) {
    uint64_t now = plat_now_ms();
    try {
        if (g_pauseRequested) { // the SW2Transfer app opened on the console: it serves while it is open
            g_pauseRequested = false;
            plat_sleep_ms(300); // the answer leaves first
            halt();
            g_paused = true;
            g_paused_at = now;
            g_last.clear();
            nx2d_log("SW2Transfer's own app serves while it is open");
        }
        if (g_serving && g_listenerBroken) { nx2d_log("SW2Transfer lost its port, opening it again"); halt(); g_listenerBroken = false; }
        // The console can also take the port away without a word (nx2d_shut).
        uint16_t from;
        if (g_serving && !g_connections && now - g_knocked > 10000) {
            g_knocked = now;
            if (nx2d_shut(g_cfg.httpPort, &from)) { nx2d_log("the console closed SW2Transfer's port, opening it again"); halt(); }
        }
        if (!g_serving) {
            if (g_paused && now - g_paused_at < 8000) return; // until that app has the ports they still look free
            if (now < g_next) return;
            std::string err;
            g_serving = serverStart(g_cfg, makeHttpConn, err, makeFtpConn);
            if (g_serving) { nx2d_log("fast transfers: port %d, FTP %d", g_cfg.httpPort, g_ftpPort.load()); g_paused = false; g_last.clear(); g_knocked = now; return; }
            if (err != g_last && !g_paused) nx2d_log("fast transfers wait: %s", err.c_str());
            g_last = err;
            g_next = now + 2000;
            return;
        }
        vfs::reap();
        if (++g_ticks % 4 == 0) transfersActive(8.0); // forgets finished ones
    } catch (const std::bad_alloc &) { nx2d_log("SW2Transfer is out of memory"); g_next = now + 2000; }
}
bool sw2_serving(void) { return g_serving; }
bool sw2_ended(void) { return g_stopRequested; }
bool sw2_moving(void) {
    for (auto &t : transfersActive(8.0)) if (t->conns > 0 && !t->cancelled) return true;
    return false;
}
void sw2_close(void) {
    halt();
    opsStop();
    vfs::reap(true);
    closeLogFile();
}
void sw2_let_go(void) { vfs_sd::reap(true); }
bool sw2_holds(const char *path) { return vfs_sd::inUse(path); }
