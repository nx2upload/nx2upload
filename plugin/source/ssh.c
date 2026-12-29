// SPDX-License-Identifier: GPL-3.0-or-later
// SSH and SFTP for the SD card, on wolfSSH. Host key, public-key check, line editor and the
// is_transient/send_all pair follow sshd-switch2 (GPL-3.0-or-later). The file part is written
// new: every path goes through paths.c, so SSH cannot change more than the app can.
// It only answers while NX2D_CONFIG_DIR/authorized_keys exists. There are no passwords.
#include "server.h"
#include "paths.h"
#include "platform.h"

#include <wolfssl/wolfcrypt/settings.h>
#include <wolfssl/wolfcrypt/asn_public.h>
#include <wolfssl/wolfcrypt/coding.h>
#include <wolfssl/wolfcrypt/ecc.h>
#include <wolfssl/wolfcrypt/hash.h>
#include <wolfssl/wolfcrypt/random.h>
#include <wolfssh/ssh.h>

#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#define SESSIONS 2
#define SESSION_STACK 0x40000
#define LOGIN_MS 30000
#define IDLE_MS (30 * 60 * 1000)
#define KEYS_MAX 16384
#define PACKET_MAX (64 * 1024 + 1024)
#define DATA_MAX 32768
#define HANDLES 8
#define MARK NX2D_CONFIG_DIR "/ssh-starting"

typedef struct {
    plat_thread *thread;
    int fd;
    volatile int state; // 0 free, 1 running, 2 finished
} seat;

typedef struct {
    WOLFSSH *ssh;
    char cwd[PATH_CAP];
    bool tty;
} sess;

static WOLFSSH_CTX *g_ctx;
static seat g_seats[SESSIONS];
static volatile bool *g_quit;
static volatile bool g_on;
static char g_print[64]; // the host key's fingerprint; "" = not listening

const char *nx2d_ssh_fingerprint(void) { return g_print; }

int nx2d_rand_seed(unsigned char *out, unsigned n) { plat_random(out, n); return 0; }

static bool stopping(void) { return *g_quit || !g_on; }

// ---------------------------------------------------------------- socket

static int io_recv(WOLFSSH *ssh, void *buf, word32 n, void *ctx) {
    (void)ssh;
    int fd = *(int *)ctx;
    struct pollfd p = {.fd = fd, .events = POLLIN};
    int r = poll(&p, 1, 500);
    if (r == 0 || (r < 0 && errno == EINTR)) return WS_CBIO_ERR_WANT_READ;
    ssize_t k = r < 0 ? -1 : recv(fd, buf, n, 0);
    if (k > 0) return (int)k;
    if (k < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) return WS_CBIO_ERR_WANT_READ;
    return k == 0 ? WS_CBIO_ERR_CONN_CLOSE : WS_CBIO_ERR_GENERAL;
}
static int io_send(WOLFSSH *ssh, void *buf, word32 n, void *ctx) {
    (void)ssh;
    ssize_t k = send(*(int *)ctx, buf, n, 0); // gives up after SO_SNDTIMEO
    return k > 0 ? (int)k : WS_CBIO_ERR_CONN_CLOSE;
}
static bool is_transient(WOLFSSH *ssh, int r) {
    int e = wolfSSH_get_error(ssh);
    return r == WS_REKEYING || r == WS_WINDOW_FULL || e == WS_WANT_READ || e == WS_WANT_WRITE || e == WS_REKEYING ||
           e == WS_WINDOW_FULL || e == WS_CHAN_RXD;
}
static bool send_all(sess *s, const void *p, size_t n) {
    const byte *b = p;
    uint64_t last = plat_now_ms();
    while (n > 0) {
        int r = wolfSSH_stream_send(s->ssh, (byte *)b, (word32)n);
        if (r > 0) { b += r; n -= (size_t)r; last = plat_now_ms(); continue; }
        if (!is_transient(s->ssh, r) || stopping() || plat_now_ms() - last > 60000) return false;
        wolfSSH_worker(s->ssh, NULL); // takes in more window, or finishes a new key exchange
    }
    return true;
}
// At least one byte, or 0 at the end of the session.
static int receive(sess *s, void *p, size_t n) {
    uint64_t start = plat_now_ms();
    for (;;) {
        int r = wolfSSH_stream_read(s->ssh, p, (word32)n);
        if (r > 0) return r;
        if (r == 0 || !is_transient(s->ssh, r) || stopping() || plat_now_ms() - start > IDLE_MS) return 0;
    }
}
static bool receive_all(sess *s, void *p, size_t n) {
    for (uint8_t *b = p; n > 0; ) {
        int r = receive(s, b, n);
        if (!r) return false;
        b += r;
        n -= (size_t)r;
    }
    return true;
}

// ---------------------------------------------------------------- keys

static char *read_small(const char *path, size_t max, size_t *n) {
    plat_file *f;
    uint64_t size;
    char *b = NULL;
    if (plat_open_read(path, &f, &size)) return NULL;
    if (size <= max && (b = malloc((size_t)size + 1))) {
        if (size && plat_read(f, 0, b, (size_t)size)) { free(b); b = NULL; }
        else { b[size] = '\0'; *n = (size_t)size; }
    }
    plat_close(f, false);
    return b;
}
static void put_str(byte *b, word32 *n, const void *s, word32 len) {
    for (int i = 0; i < 4; i++) b[(*n)++] = (byte)(len >> (24 - 8 * i));
    memcpy(b + *n, s, len);
    *n += len;
}
// Loads the host key, or makes one the first time.
static int host_key(void) {
    ecc_key key;
    WC_RNG rng;
    byte der[256], q[72], blob[128], hash[WC_SHA256_DIGEST_SIZE], b64[64];
    word32 idx = 0, qn = sizeof q, n = 0, bn = sizeof b64;
    size_t len = 0;
    int ret = -1, type;
    if (wc_InitRng(&rng)) return -1;
    if (wc_ecc_init(&key)) { wc_FreeRng(&rng); return -1; }
    if (plat_stat(SSH_HOST_KEY, &type, NULL)) goto out;
    if (type == PLAT_MISSING) {
        plat_file *f;
        int k = wc_ecc_make_key_ex(&rng, 32, &key, ECC_SECP256R1) ? -1 : wc_EccKeyToDer(&key, der, sizeof der);
        if (k <= 0 || plat_open_write(SSH_HOST_KEY, 0, &f)) goto out;
        int e = plat_write(f, 0, der, (size_t)k), e2 = plat_close(f, true);
        if (e || e2) { plat_unlink(SSH_HOST_KEY); goto out; }
        len = (size_t)k;
        nx2d_log("ssh: made a host key");
    } else {
        char *b = read_small(SSH_HOST_KEY, sizeof der, &len);
        if (!b) goto out;
        memcpy(der, b, len);
        free(b);
        if (wc_EccPrivateKeyDecode(der, &idx, &key, (word32)len)) goto out;
    }
    if (wc_ecc_export_x963(&key, q, &qn)) goto out;
    put_str(blob, &n, "ecdsa-sha2-nistp256", 19);
    put_str(blob, &n, "nistp256", 8);
    put_str(blob, &n, q, qn);
    if (wc_Sha256Hash(blob, n, hash) || Base64_Encode_NoNl(hash, sizeof hash, b64, &bn)) goto out;
    while (bn && (b64[bn - 1] == '=' || !b64[bn - 1])) bn--;
    if (wolfSSH_CTX_UsePrivateKey_buffer(g_ctx, der, (word32)len, WOLFSSH_FORMAT_ASN1) != WS_SUCCESS) goto out;
    snprintf(g_print, sizeof g_print, "SHA256:%.*s", (int)bn, b64);
    ret = 0;
out:
    wc_ForceZero(der, sizeof der);
    wc_ecc_free(&key);
    wc_FreeRng(&rng);
    return ret;
}
static int auth_types(WOLFSSH *ssh, void *ctx) { (void)ssh; (void)ctx; return WOLFSSH_USERAUTH_PUBLICKEY; }
// wolfSSH checks the signature; this checks that the key is one of ours. A line that starts with
// OpenSSH options never matches, so it is refused instead of being followed in part.
static int user_auth(byte type, WS_UserAuthData *d, void *ctx) {
    (void)ctx;
    size_t n = 0;
    char *text = type == WOLFSSH_USERAUTH_PUBLICKEY ? read_small(SSH_KEYS, KEYS_MAX, &n) : NULL;
    if (!text) return WOLFSSH_USERAUTH_FAILURE;
    const WS_UserAuthData_PublicKey *pk = &d->sf.publicKey;
    bool ok = false;
    char *end, *word;
    for (char *l = strtok_r(text, "\r\n", &end); l && !ok; l = strtok_r(NULL, "\r\n", &end)) {
        char *kind = strtok_r(l, " \t", &word), *b64 = strtok_r(NULL, " \t", &word);
        if (!kind || !b64 || kind[0] == '#') continue;
        word32 len = (word32)strlen(b64), got = len;
        byte *blob = malloc(len + 1);
        ok = blob && Base64_Decode((byte *)b64, len, blob, &got) == 0 && got == pk->publicKeySz && memcmp(blob, pk->publicKey, got) == 0;
        free(blob);
    }
    free(text);
    return ok ? WOLFSSH_USERAUTH_SUCCESS : WOLFSSH_USERAUTH_FAILURE;
}

// ---------------------------------------------------------------- paths

// Resolves "." and ".." by text, then applies the same rules as the app's own protocol.
static bool resolve(const char *cwd, const char *arg, char out[PATH_CAP]) {
    char t[2 * PATH_CAP], r[2 * PATH_CAP] = "";
    if (!strncasecmp(arg, "sdmc:", 5)) arg += 5;
    if (snprintf(t, sizeof t, "%s/%s", arg[0] == '/' ? "" : cwd, arg) >= (int)sizeof t) return false;
    size_t n = 0;
    char *save;
    for (char *p = strtok_r(t, "/", &save); p; p = strtok_r(NULL, "/", &save)) {
        if (!strcmp(p, ".")) continue;
        if (!strcmp(p, "..")) { while (n && r[--n] != '/') {} r[n] = '\0'; continue; }
        n += (size_t)snprintf(r + n, sizeof r - n, "/%s", p);
    }
    return sd_path(n ? r : "/", out);
}
static int move(const char *a, const char *b) {
    int t;
    if (!removable(a) || !writable(b) || is_secret(a) || is_secret(b)) return EPERM;
    int e = plat_stat(b, &t, NULL);
    if (e) return e;
    if (t != PLAT_MISSING && strcasecmp(a, b) != 0) return EEXIST;
    nx2d_log("ssh: rename %s", a);
    return plat_rename(a, b);
}
static int erase(const char *p, bool folder) {
    if (!removable(p) || is_secret(p)) return EPERM;
    nx2d_log("ssh: delete %s", p);
    return folder ? plat_rmdir(p) : plat_unlink(p);
}

// ---------------------------------------------------------------- SFTP, version 3

enum { S_OK, S_EOF, S_NO_FILE, S_DENIED, S_FAILURE, S_BAD, S_UNSUPPORTED = 8 };
enum { T_INIT = 1, T_VERSION, T_OPEN, T_CLOSE, T_READ, T_WRITE, T_LSTAT, T_FSTAT, T_SETSTAT, T_FSETSTAT, T_OPENDIR, T_READDIR,
       T_REMOVE, T_MKDIR, T_RMDIR, T_REALPATH, T_STAT, T_RENAME, T_READLINK, T_SYMLINK,
       T_STATUS = 101, T_HANDLE, T_DATA, T_NAME, T_ATTRS };
enum { O_READ = 1, O_WRITE = 2, O_APPEND_ = 4, O_CREAT_ = 8, O_TRUNC_ = 16, O_EXCL_ = 32 };

typedef struct {
    int kind; // 0 free, 1 read, 2 write, 3 folder
    bool append;
    plat_file *f;
    plat_dir *d;
    uint64_t size;
    char path[PATH_CAP];
} handle_t;
typedef struct {
    sess *s;
    uint8_t *in, *out;
    size_t len, at, n; // request length, read position, reply length
    bool bad;
    handle_t h[HANDLES];
} sftp_t;

static uint32_t g32(sftp_t *x) {
    if (x->bad || x->len - x->at < 4) { x->bad = true; return 0; }
    const uint8_t *p = x->in + x->at;
    x->at += 4;
    return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3];
}
static uint64_t g64(sftp_t *x) { uint64_t a = g32(x); return a << 32 | g32(x); }
static const uint8_t *gbytes(sftp_t *x, uint32_t *n) {
    *n = g32(x);
    if (x->bad || x->len - x->at < *n) { x->bad = true; *n = 0; return x->in; }
    const uint8_t *p = x->in + x->at;
    x->at += *n;
    return p;
}
static bool gpath(sftp_t *x, char out[PATH_CAP]) {
    char t[PATH_CAP];
    uint32_t n;
    const uint8_t *p = gbytes(x, &n);
    if (x->bad || n >= sizeof t || memchr(p, 0, n)) return false;
    memcpy(t, p, n);
    t[n] = '\0';
    return resolve("", t, out);
}
static handle_t *ghandle(sftp_t *x, int kind) {
    uint32_t n;
    const uint8_t *p = gbytes(x, &n);
    if (x->bad || n != 1 || p[0] >= HANDLES) return NULL;
    handle_t *h = &x->h[p[0]];
    return h->kind && (!kind || h->kind == kind) ? h : NULL;
}
static void p8(sftp_t *x, int v) { x->out[x->n++] = (uint8_t)v; }
static void p32(sftp_t *x, uint32_t v) { for (int i = 24; i >= 0; i -= 8) p8(x, (int)(v >> i & 255)); }
static void p64(sftp_t *x, uint64_t v) { p32(x, (uint32_t)(v >> 32)); p32(x, (uint32_t)v); }
static void pstr(sftp_t *x, const char *s) { size_t n = strlen(s); p32(x, (uint32_t)n); memcpy(x->out + x->n, s, n); x->n += n; }
static void pattrs(sftp_t *x, int type, uint64_t size) { p32(x, 1 | 4); p64(x, size); p32(x, type == PLAT_DIR ? 040755 : 0100644); }
static bool flush(sftp_t *x) {
    uint32_t n = (uint32_t)x->n - 4;
    for (int i = 0; i < 4; i++) x->out[i] = (uint8_t)(n >> (24 - 8 * i));
    return send_all(x->s, x->out, x->n);
}
static void begin(sftp_t *x, int type, uint32_t id) { x->n = 4; p8(x, type); p32(x, id); }
static bool status(sftp_t *x, uint32_t id, int code, const char *text) { begin(x, T_STATUS, id); p32(x, (uint32_t)code); pstr(x, text); pstr(x, "en"); return flush(x); }
static bool result(sftp_t *x, uint32_t id, int e) {
    return status(x, id, !e ? S_OK : e == ENOENT ? S_NO_FILE : e == EPERM ? S_DENIED : S_FAILURE,
                  !e ? "OK" : e == ENOENT ? "No such file" : e == EPERM ? "Protected by nx2upload" : e == EEXIST ? "It exists already"
                  : e == ENOSPC ? "The SD card is full" : e == ENOTEMPTY ? "The folder is not empty" : e == EBUSY ? "The file is in use" : "Failure");
}
static int shut(handle_t *h) {
    int e = 0;
    if (h->kind == 3) plat_closedir(h->d);
    else if (h->kind) e = plat_close(h->f, h->kind == 2);
    if (h->kind == 2) nx2d_log("ssh: wrote %s, %llu bytes, error %d", h->path, (unsigned long long)h->size, e);
    h->kind = 0;
    return e;
}
static int open_handle(handle_t *h, const char *path, uint32_t flags) {
    int type, e;
    uint64_t size = 0;
    if (is_secret(path)) return EPERM;
    if ((e = plat_stat(path, &type, &size))) return e;
    if (type == PLAT_DIR) return EISDIR;
    h->append = flags & O_APPEND_;
    if (!(flags & (O_WRITE | O_APPEND_))) {
        if (type == PLAT_MISSING) return ENOENT;
        if ((e = plat_open_read(path, &h->f, &h->size))) return e;
        h->kind = 1;
    } else {
        if (!writable(path)) return EPERM;
        if (type == PLAT_MISSING && !(flags & O_CREAT_)) return ENOENT;
        if (type != PLAT_MISSING && (flags & O_EXCL_)) return EEXIST;
        h->size = flags & O_TRUNC_ ? 0 : size;
        if ((e = plat_open_write(path, h->size, &h->f))) return e;
        h->kind = 2;
    }
    strcpy(h->path, path);
    return 0;
}
// scp does not empty a file that it replaces, but cuts it to the new length at the end. Without
// this, the rest of a longer old file would stay behind the new one.
static int cut(handle_t *h, uint64_t size) {
    if (size > h->size) return ENOTSUP;
    if (size == h->size) return 0;
    int e = plat_close(h->f, true);
    if (e || (e = plat_open_write(h->path, size, &h->f))) { h->kind = 0; return e; }
    h->size = size;
    return 0;
}
static bool read_folder(sftp_t *x, uint32_t id, handle_t *h) {
    plat_dirent *e = malloc(sizeof *e);
    if (!e) return result(x, id, ENOMEM);
    uint32_t count = 0;
    int r = 1;
    begin(x, T_NAME, id);
    size_t at = x->n;
    p32(x, 0);
    while (x->n + 2 * sizeof e->name + 128 < DATA_MAX && (r = plat_readdir(h->d, e)) == 1) {
        char line[sizeof e->name + 80];
        snprintf(line, sizeof line, "%s 1 sd sd %12llu Jan  1  1970 %s", e->type == PLAT_DIR ? "drwxr-xr-x" : "-rw-r--r--", (unsigned long long)e->size, e->name);
        pstr(x, e->name);
        pstr(x, line);
        pattrs(x, e->type, e->size);
        count++;
    }
    free(e);
    if (!count) return r < 0 ? result(x, id, EIO) : status(x, id, S_EOF, "End");
    for (int i = 0; i < 4; i++) x->out[at + (size_t)i] = (uint8_t)(count >> (24 - 8 * i));
    return flush(x);
}
static bool request(sftp_t *x) {
    char a[PATH_CAP], b[PATH_CAP];
    int type = x->in[0], kind, e;
    uint64_t size;
    x->at = 1;
    x->bad = false;
    uint32_t id = g32(x), n;
    if (type == T_INIT) { x->n = 4; p8(x, T_VERSION); p32(x, 3); return flush(x); }
    if (x->bad) return false;
    handle_t *h;
    switch (type) {
    case T_OPEN: case T_OPENDIR: {
        if (!gpath(x, a)) return status(x, id, S_NO_FILE, "This name is not possible on the SD card");
        int i = 0;
        while (i < HANDLES && x->h[i].kind) i++;
        if (i == HANDLES) return status(x, id, S_FAILURE, "Too many open files");
        h = &x->h[i];
        if (type == T_OPEN) { uint32_t f = g32(x); e = x->bad ? EINVAL : open_handle(h, a, f); }
        else if (!(e = plat_opendir(a, &h->d))) h->kind = 3;
        if (e) return result(x, id, e);
        begin(x, T_HANDLE, id);
        p32(x, 1);
        p8(x, i);
        return flush(x);
    }
    case T_CLOSE: return (h = ghandle(x, 0)) ? result(x, id, shut(h)) : status(x, id, S_BAD, "Bad handle");
    case T_READ: {
        h = ghandle(x, 1);
        uint64_t off = g64(x);
        n = g32(x);
        if (!h || x->bad) return status(x, id, S_UNSUPPORTED, "The file is not open for reading");
        if (off >= h->size) return status(x, id, S_EOF, "End");
        if (n > DATA_MAX) n = DATA_MAX;
        if (n > h->size - off) n = (uint32_t)(h->size - off);
        begin(x, T_DATA, id);
        p32(x, n);
        if ((e = plat_read(h->f, off, x->out + x->n, n))) return result(x, id, e);
        x->n += n;
        return flush(x);
    }
    case T_WRITE: {
        h = ghandle(x, 2);
        uint64_t off = g64(x);
        const uint8_t *p = gbytes(x, &n);
        if (!h || x->bad) return status(x, id, S_UNSUPPORTED, "The file is not open for writing");
        if (h->append) off = h->size;
        if (off > h->size) return status(x, id, S_UNSUPPORTED, "Gaps in files are not possible");
        if (n && (e = plat_write(h->f, off, p, n))) return result(x, id, e);
        if (off + n > h->size) h->size = off + n;
        return result(x, id, 0);
    }
    case T_STAT: case T_LSTAT:
        if (!gpath(x, a)) return status(x, id, S_NO_FILE, "This name is not possible on the SD card");
        if ((e = plat_stat(a, &kind, &size)) || kind == PLAT_MISSING) return result(x, id, e ? e : ENOENT);
        begin(x, T_ATTRS, id);
        pattrs(x, kind, size);
        return flush(x);
    case T_FSTAT:
        if (!(h = ghandle(x, 0))) return status(x, id, S_BAD, "Bad handle");
        begin(x, T_ATTRS, id);
        pattrs(x, h->kind == 3 ? PLAT_DIR : PLAT_FILE, h->kind == 3 ? 0 : h->size);
        return flush(x);
    case T_SETSTAT: if (!gpath(x, a)) return status(x, id, S_NO_FILE, "No such file"); 
        return g32(x) & 1 ? status(x, id, S_UNSUPPORTED, "Changing the size is not supported") : result(x, id, 0);
    case T_FSETSTAT: // the card has no owners or permissions; a new size is the one thing not to ignore
        if (!(h = ghandle(x, 0))) return status(x, id, S_BAD, "Bad handle");
        if (!(g32(x) & 1)) return result(x, id, 0);
        size = g64(x);
        if (x->bad || h->kind != 2) return status(x, id, S_UNSUPPORTED, "The file is not open for writing");
        return result(x, id, cut(h, size));
    case T_READDIR: return (h = ghandle(x, 3)) ? read_folder(x, id, h) : status(x, id, S_BAD, "Bad handle");
    case T_REALPATH:
        if (!gpath(x, a)) return status(x, id, S_NO_FILE, "This name is not possible on the SD card");
        begin(x, T_NAME, id);
        p32(x, 1);
        pstr(x, a);
        pstr(x, a);
        p32(x, 0);
        return flush(x);
    case T_REMOVE: case T_MKDIR: case T_RMDIR:
        if (!gpath(x, a)) return status(x, id, S_NO_FILE, "This name is not possible on the SD card");
        if (type != T_MKDIR) return result(x, id, erase(a, type == T_RMDIR));
        if (!writable(a)) return result(x, id, EPERM);
        e = plat_stat(a, &kind, NULL);
        return result(x, id, e ? e : kind != PLAT_MISSING ? EEXIST : plat_mkdir(a));
    case T_RENAME:
        if (!gpath(x, a) || !gpath(x, b)) return status(x, id, S_NO_FILE, "This name is not possible on the SD card");
        return result(x, id, move(a, b));
    default: return status(x, id, S_UNSUPPORTED, "Not supported");
    }
}
static void sftp(sess *s) {
    sftp_t *x = calloc(1, sizeof *x);
    if (x) {
        x->s = s;
        x->in = malloc(PACKET_MAX);
        x->out = malloc(DATA_MAX + 1024);
        uint8_t l[4];
        while (x->in && x->out && receive_all(s, l, 4)) {
            x->len = (size_t)l[0] << 24 | (size_t)l[1] << 16 | (size_t)l[2] << 8 | l[3];
            if (x->len < 5 || x->len > PACKET_MAX || !receive_all(s, x->in, x->len) || !request(x)) break;
        }
        for (int i = 0; i < HANDLES; i++) shut(&x->h[i]);
        free(x->in);
        free(x->out);
    }
    free(x);
}

// ---------------------------------------------------------------- shell

static bool text(sess *s, const char *t, size_t n) {
    if (!s->tty) return send_all(s, t, n);
    for (size_t a = 0, i = 0; ; i++) {
        if (i < n && t[i] != '\n') continue;
        if (i > a && !send_all(s, t + a, i - a)) return false;
        if (i >= n) return true;
        if (!send_all(s, "\r\n", 2)) return false;
        a = i + 1;
    }
}
__attribute__((format(printf, 2, 3))) static bool out(sess *s, const char *fmt, ...) {
    char b[1024];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(b, sizeof b, fmt, ap);
    va_end(ap);
    return n <= 0 || text(s, b, (size_t)n < sizeof b ? (size_t)n : sizeof b - 1);
}
static int split(char *l, char **argv, int max) {
    int n = 0;
    while (n < max) {
        while (*l == ' ' || *l == '\t') l++;
        if (!*l) break;
        char q = *l == '"' || *l == '\'' ? *l++ : 0;
        argv[n++] = l;
        while (*l && (q ? *l != q : *l != ' ' && *l != '\t')) l++;
        if (*l) *l++ = '\0';
    }
    return n;
}
static int say(sess *s, const char *what, int e) {
    if (e) out(s, "%s: %s\n", what, e == EPERM ? "protected by nx2upload" : e == ENOENT ? "no such file" : e == EEXIST ? "it exists already"
                   : e == ENOTEMPTY ? "the folder is not empty" : e == ENOSPC ? "the SD card is full" : "failed");
    return e ? 1 : 0;
}
static void show_plugin(void *ctx, const char *name, bool closing) { out(ctx, "%s%s\n", name, closing ? " (closing)" : ""); }
static int cat(sess *s, const char *p) {
    plat_file *f;
    uint64_t size, at = 0;
    if (is_secret(p)) return EPERM;
    char *b = malloc(8192);
    int e = b ? plat_open_read(p, &f, &size) : ENOMEM;
    if (e) { free(b); return e; }
    while (!e && at < size) {
        size_t n = size - at < 8192 ? (size_t)(size - at) : 8192;
        if ((e = plat_read(f, at, b, n)) || !text(s, b, n)) break;
        at += n;
    }
    plat_close(f, false);
    free(b);
    return e;
}
// Homebrew can only be started by homebrew, so nx2uploader Companion does it: src/core/open.ts has the other
// side of this file. A request that Companion does not take is withdrawn.
#define REQUEST NX2D_CONFIG_DIR "/open.txt"
static int launch(sess *s, const char *arg) {
    char p[PATH_CAP], t[PATH_CAP + 1];
    int type, e, n;
    uint64_t size;
    if (!*arg || !resolve(s->cwd, arg, p) || strlen(p) < 6 || strlen(p) > 600 || strcasecmp(p + strlen(p) - 4, ".nro")) return out(s, "launch <app.nro>\n"), 1;
    if ((e = plat_stat(p, &type, NULL)) || type != PLAT_FILE) return say(s, p, e ? e : ENOENT);
    plat_file *f;
    n = snprintf(t, sizeof t, "%s\n", p);
    plat_unlink(REQUEST); // what is left of an earlier one
    if ((e = plat_open_write(REQUEST, 0, &f))) return say(s, "launch", e);
    e = plat_write(f, 0, t, (size_t)n);
    int e2 = plat_close(f, true);
    if (e || e2) { plat_unlink(REQUEST); return say(s, "launch", e ? e : e2); }
    for (int i = 0; i < 20; i++) {
        plat_sleep_ms(300);
        if (plat_stat(REQUEST, &type, &size)) break;
        if (type == PLAT_MISSING) { nx2d_log("ssh: launch %s", p); return 0; }
        if (plat_open_read(REQUEST, &f, &size)) continue;
        size_t k = size < sizeof t - 1 ? (size_t)size : sizeof t - 1;
        e = k ? plat_read(f, 0, t, k) : EIO;
        plat_close(f, false);
        if (e || t[0] != '!') continue;
        t[k] = 0;
        plat_unlink(REQUEST);
        return out(s, "%s\n", t + 1), 1;
    }
    plat_unlink(REQUEST);
    return out(s, "Open nx2uploader Companion from the homebrew menu first, and leave it on the screen.\n"), 1;
}
// Returns the exit status, or -1 to end the session.
static int run(sess *s, char *line) {
    char *v[4], a[PATH_CAP], b[PATH_CAP];
    int n = split(line, v, 4), type, e;
    if (!n) return 0;
    const char *c = v[0];
    if (!strcmp(c, "exit") || !strcmp(c, "logout")) return -1;
    if (!strcmp(c, "help"))
        return out(s, "ls [folder]  cd [folder]  pwd  cat <file>  mkdir <folder>  rmdir <folder>\n"
                      "rm <file>  mv <from> <to>  launch <app.nro>  df  version  plugins  plugin start|stop|restart <name>\n"
                      "Paths are on the SD card. Copy files with scp or sftp.\n"), 0;
    if (!strcmp(c, "pwd")) return out(s, "%s\n", s->cwd[0] ? s->cwd : "/"), 0;
    if (!strcmp(c, "version")) return out(s, "nx2upload helper %s\n", NX2D_VERSION), 0;
    if (!strcmp(c, "df")) {
        uint64_t f = 0, t = 0;
        return (e = plat_space(&f, &t)) ? say(s, "df", e) : (out(s, "%llu MB free of %llu MB\n", (unsigned long long)(f >> 20), (unsigned long long)(t >> 20)), 0);
    }
    if (!strcmp(c, "plugins")) return say(s, "plugins", plat_plugins_running(show_plugin, s));
    if (!strcmp(c, "plugin")) {
        int act = n < 3 ? 0 : !strcmp(v[1], "start") ? PLUGIN_START : !strcmp(v[1], "stop") ? PLUGIN_STOP : !strcmp(v[1], "restart") ? PLUGIN_RESTART : 0;
        if (!act || strlen(v[2]) >= PLUGIN_NAME_CAP || v[2][0] == '.' || strpbrk(v[2], "/\\:")) return out(s, "plugin start|stop|restart <name>\n"), 1;
        if (!strcasecmp(v[2], "nx2upload")) return out(s, "Restart the helper from the app.\n"), 1;
        plat_plugin_result r = {0};
        e = plat_plugin_action(v[2], act, true, &r);
        nx2d_log("ssh: plugin %s %s: error %d, result 0x%x", v[1], v[2], e, (unsigned)r.result);
        if (e || r.result) return out(s, "failed: error %d, result 0x%x\n", e, (unsigned)r.result), 1;
        return 0;
    }
    if (!strcmp(c, "launch")) return launch(s, n > 1 ? v[1] : "");
    if (!strcmp(c, "scp")) return out(s, "Use a current scp, without -O.\n"), 1;
    static const char *const known[] = {"ls", "cd", "cat", "mkdir", "rmdir", "rm", "mv"};
    bool ok = false;
    for (size_t i = 0; i < sizeof known / sizeof *known; i++) ok |= !strcmp(c, known[i]);
    if (!ok) return out(s, "%s: unknown command (try help)\n", c), 127;
    bool list = !strcmp(c, "ls"), cd = !strcmp(c, "cd");
    if (n < 2 && !list && !cd) return out(s, "%s: something is missing (try help)\n", c), 1;
    if (!resolve(s->cwd, n > 1 ? v[1] : cd ? "/" : ".", a)) return out(s, "%s: this name is not possible on the SD card\n", v[1]), 1;
    if (list) {
        plat_dir *d;
        plat_dirent *t = malloc(sizeof *t);
        if (!t || (e = plat_opendir(a, &d))) { free(t); return say(s, a, t ? e : ENOMEM); }
        int r;
        while ((r = plat_readdir(d, t)) == 1)
            if (!(t->type == PLAT_DIR ? out(s, "%14s  %s/\n", "", t->name) : out(s, "%14llu  %s\n", (unsigned long long)t->size, t->name))) break;
        plat_closedir(d);
        free(t);
        return say(s, a, r < 0 ? EIO : 0);
    }
    if (cd) {
        if ((e = plat_stat(a, &type, NULL)) || type != PLAT_DIR) return say(s, a, e ? e : ENOENT);
        strcpy(s->cwd, strcmp(a, "/") ? a : "");
        return 0;
    }
    if (!strcmp(c, "cat")) return say(s, a, cat(s, a));
    if (!strcmp(c, "mkdir")) return say(s, a, writable(a) ? plat_mkdir(a) : EPERM);
    if (c[0] == 'r') return say(s, a, erase(a, !strcmp(c, "rmdir")));
    if (n < 3 || !resolve(s->cwd, v[2], b)) return out(s, "mv <from> <to>\n"), 1;
    return say(s, a, move(a, b));
}
static void prompt(sess *s) { out(s, "switch2:%s$ ", s->cwd[0] ? s->cwd : "/"); }
static void shell(sess *s) {
    char line[1024];
    byte in[256], prev = 0;
    size_t len = 0;
    int esc = 0, r;
    out(s, "nx2upload helper %s. Type help for the commands.\n", NX2D_VERSION);
    prompt(s);
    while ((r = receive(s, in, sizeof in)) > 0)
        for (int i = 0; i < r; prev = in[i++]) {
            byte c = in[i];
            if (esc) { // skips ESC [ ... letter: arrow keys and the like
                if (esc == 1 && c == '[') esc = 2;
                else if (esc == 1 || (c >= 0x40 && c <= 0x7e)) esc = 0;
            } else if (c == 0x1b) esc = 1;
            else if (c == '\n' && prev == '\r') continue;
            else if (c == '\r' || c == '\n') {
                out(s, "\n");
                line[len] = '\0';
                len = 0;
                if (run(s, line) < 0) return;
                prompt(s);
            } else if (c == 0x7f || c == 8) { if (len) { len--; send_all(s, "\b \b", 3); } }
            else if (c == 3) { len = 0; out(s, "^C\n"); prompt(s); }
            else if (c == 4) { if (!len) return; }
            else if (c >= 0x20 && len < sizeof line - 1) { line[len++] = (char)c; send_all(s, &c, 1); }
        }
}

// ---------------------------------------------------------------- sessions

static void session_main(void *arg) {
    seat *t = arg;
    WOLFSSH *ssh = wolfSSH_new(g_ctx);
    sess *s = calloc(1, sizeof *s);
    if (ssh && s) {
        wolfSSH_set_fd(ssh, t->fd);
        wolfSSH_SetIOReadCtx(ssh, &t->fd);
        wolfSSH_SetIOWriteCtx(ssh, &t->fd);
        s->ssh = ssh;
        uint64_t start = plat_now_ms();
        int r;
        while ((r = wolfSSH_accept(ssh)) != WS_SUCCESS && is_transient(ssh, r) && !stopping() && plat_now_ms() - start < LOGIN_MS) {}
        if (r != WS_SUCCESS) nx2d_log("ssh: no login (%s)", wolfSSH_ErrorToName(wolfSSH_get_error(ssh)));
        else {
            int code = 0;
            const char *cmd = wolfSSH_GetSessionCommand(ssh);
            switch (wolfSSH_GetSessionType(ssh)) {
            case WOLFSSH_SESSION_SHELL: nx2d_log("ssh: shell"); s->tty = true; shell(s); break;
            case WOLFSSH_SESSION_SUBSYSTEM:
                if (cmd && !strcmp(cmd, "sftp")) { nx2d_log("ssh: sftp"); sftp(s); } else code = 1;
                break;
            case WOLFSSH_SESSION_EXEC: {
                char l[1024];
                if (!cmd || snprintf(l, sizeof l, "%s", cmd) >= (int)sizeof l) { code = 1; break; }
                nx2d_log("ssh: command");
                code = run(s, l);
                break;
            }
            default: code = 1;
            }
            wolfSSH_stream_exit(ssh, code < 0 ? 0 : code);
            wolfSSH_shutdown(ssh);
            // The client hangs up first, or it tells its user that the connection was closed on it.
            struct timeval tv = {.tv_usec = 200000};
            setsockopt(t->fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
            uint8_t rest[256];
            for (uint64_t end = plat_now_ms() + 1000; !stopping() && plat_now_ms() < end; ) {
                ssize_t n = recv(t->fd, rest, sizeof rest, 0);
                if (!n || (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR)) break;
            }
        }
    } else nx2d_log("ssh: not enough memory for a session");
    if (ssh) wolfSSH_free(ssh);
    free(s);
    if (!stopping()) shutdown(t->fd, SHUT_RDWR);
    nx2d_close(t->fd, stopping());
    nx2d_log("ssh: session ends");
    __atomic_store_n(&t->state, 2, __ATOMIC_RELEASE);
}
static void reap(bool all) {
    for (int i = 0; i < SESSIONS; i++) {
        seat *t = &g_seats[i];
        int st = __atomic_load_n(&t->state, __ATOMIC_ACQUIRE);
        if (st == 2 || (all && st)) { plat_thread_join(t->thread); t->state = 0; }
    }
}
static void accept_one(int l, uint16_t knock) {
    int fd = nx2d_accept(l, knock), one = 1;
    if (fd < 0) return;
    reap(false); // a session that ended during the wait gives its place up now, so quick commands in a row work
    seat *t = NULL;
    for (int i = 0; i < SESSIONS && !t; i++) if (!g_seats[i].state) t = &g_seats[i];
    if (!t) { nx2d_log("ssh: two sessions are open already"); close(fd); return; }
    struct timeval tv = {.tv_sec = 60};
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
    t->fd = fd;
    t->state = 1;
    if (!(t->thread = plat_thread_start_stack(session_main, t, SESSION_STACK))) { nx2d_log("ssh: not enough memory for a session"); t->state = 0; close(fd); }
}
static bool start_library(void) {
    if (g_ctx) return true;
    if (wolfSSH_Init() != WS_SUCCESS) return false;
    if (!(g_ctx = wolfSSH_CTX_new(WOLFSSH_ENDPOINT_SERVER, NULL))) return false;
    wolfSSH_SetIORecv(g_ctx, io_recv);
    wolfSSH_SetIOSend(g_ctx, io_send);
    wolfSSH_SetUserAuth(g_ctx, user_auth);
    wolfSSH_SetUserAuthTypes(g_ctx, auth_types);
    return host_key() == 0;
}
static int listen_on(int port) {
    int fd = socket(AF_INET, SOCK_STREAM, 0), one = 1;
    if (fd < 0) return -1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)port), .sin_addr.s_addr = htonl(INADDR_ANY)};
    if (bind(fd, (struct sockaddr *)&a, sizeof a) < 0 || listen(fd, 4) < 0) { close(fd); return -1; }
    nx2d_listener(fd);
    return fd;
}

void nx2d_ssh_serve(int port, volatile bool *quit) {
    int type, l = -1;
    uint16_t knock = 0;
    uint64_t looked = 0, knocked = plat_now_ms();
    g_quit = quit;
    // Like the helper's own guard: when starting SSH ended the last run, it stays off this time.
    if (plat_stat(MARK, &type, NULL)) return;
    if (type != PLAT_MISSING) { plat_unlink(MARK); nx2d_log("ssh: off until the next start, because starting it ended the last run"); return; }
    while (!*quit) {
        reap(false);
        if (!looked || plat_now_ms() - looked >= 5000) {
            looked = plat_now_ms();
            bool want = !plat_stat(SSH_KEYS, &type, NULL) && type == PLAT_FILE;
            if (!want && g_on) {
                g_on = false;
                if (l >= 0) close(l);
                l = -1;
                reap(true);
                nx2d_log("ssh: off");
            }
            if (want && !g_on) {
                plat_file *f;
                if (!g_ctx) {
                    if (plat_open_write(MARK, 0, &f) || plat_close(f, true)) break;
                    bool ok = start_library();
                    plat_unlink(MARK);
                    if (!ok) { nx2d_log("ssh: cannot start"); break; }
                }
                g_on = true;
            }
            if (g_on && l < 0 && (l = listen_on(port)) >= 0) nx2d_log("ssh: listening on port %d", port);
        }
        if (l < 0) { plat_sleep_ms(500); continue; }
        struct pollfd p = {.fd = l, .events = POLLIN};
        int r = poll(&p, 1, 500);
        if (r > 0 && (p.revents & POLLIN)) accept_one(l, knock);
        else if (r > 0 || (r < 0 && errno != EINTR)) { close(l); l = -1; plat_sleep_ms(1000); } // the network went away
        if (l >= 0 && plat_now_ms() - knocked >= NX2D_KNOCK_MS) { // by the clock, whatever else goes on
            knocked = plat_now_ms();
            if (nx2d_shut(port, &knock)) { close(l); l = -1; looked = 0; }
        }
    }
    g_on = false;
    if (l >= 0) close(l);
    reap(true);
    if (g_ctx) wolfSSH_CTX_free(g_ctx);
    g_ctx = NULL;
    g_print[0] = '\0';
}
