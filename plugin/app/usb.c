// SPDX-License-Identifier: GPL-3.0-or-later
// Carries connections of the computer over one USB cable to the helper's port on this console.
// The helper checks its access token on them as on any other connection.
//
// A frame: "N2U1", type, connection, padding (0 or 1), 0, then value and payload size (big-endian),
// then the payload. Data is only sent where the other side has said that it has room (CREDIT), so
// one slow connection cannot hold up the others.
#include "usb.h"
#include "sys.h"
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <pthread.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

enum { HELLO = 1, OPEN, OPENED, DATA, CREDIT, CLOSE, AGAIN }; // AGAIN: greet me again
#define HEAD 16
#define DATA_MAX (USB_FRAME - 512)
#define WINDOW (1024u * 1024) // on its way in one direction of one connection
#define STREAMS 8             // the helper serves as many
#define PAGE 4096

typedef struct node { struct node *next; size_t n; uint8_t d[]; } node;
typedef struct {
    bool used, closing; // closing: the computer closed it, what is queued still goes out
    volatile bool dead;
    int fd, id, ended; // ended: threads that are done
    pthread_t in, out;
    pthread_mutex_t lock;
    pthread_cond_t wake;
    node *first, *last;
    size_t queued, credit;
} stream;

static stream g_s[STREAMS];
static pthread_t g_link;
static pthread_mutex_t g_tx = PTHREAD_MUTEX_INITIALIZER;
static uint8_t *g_small, *g_rx;
static volatile bool g_quit;
static bool g_runs;
static int g_port;
static int g_state = USB_OFF;
static void (*g_say)(const char *);

static void say(const char *f, ...) {
    char t[200];
    va_list a;
    va_start(a, f);
    vsnprintf(t, sizeof t, f, a);
    va_end(a);
    g_say(t);
}
static void set_state(int s) { __atomic_store_n(&g_state, s, __ATOMIC_RELEASE); }
static uint64_t g_no_from, g_no_last;
unsigned usb_refused(void) {
    uint64_t a = __atomic_load_n(&g_no_from, __ATOMIC_ACQUIRE), b = __atomic_load_n(&g_no_last, __ATOMIC_ACQUIRE);
    return a && sys_ms() - b < 1500 ? (unsigned)(b - a) : 0;
}
int usb_state(void) { return __atomic_load_n(&g_state, __ATOMIC_ACQUIRE); }
static void be32(uint8_t *p, uint32_t v) { for (int i = 0; i < 4; i++) p[i] = (uint8_t)(v >> (24 - 8 * i)); }
static uint32_t rd32(const uint8_t *p) { return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3]; }

// frame has room for the header; its payload is in place behind it. One more byte must be free.
static bool send_frame(uint8_t *frame, int type, int id, uint32_t value, size_t n) {
    size_t all = HEAD + n;
    memset(frame, 0, HEAD);
    memcpy(frame, "N2U1", 4);
    frame[4] = (uint8_t)type;
    frame[5] = (uint8_t)id;
    if (all % 512 == 0) { frame[6] = 1; frame[all++] = 0; }
    be32(frame + 8, value);
    be32(frame + 12, (uint32_t)n);
    return usbio_write(frame, all, &g_quit);
}
static bool send_small(int type, int id, uint32_t value, const char *text) {
    size_t n = text ? strlen(text) : 0;
    pthread_mutex_lock(&g_tx);
    if (n) memcpy(g_small + HEAD, text, n);
    bool ok = send_frame(g_small, type, id, value, n);
    pthread_mutex_unlock(&g_tx);
    return ok;
}

static void lose(stream *s) { // ends it at once
    pthread_mutex_lock(&s->lock);
    s->dead = true;
    pthread_cond_broadcast(&s->wake);
    pthread_mutex_unlock(&s->lock);
}
static void done(stream *s) { __atomic_add_fetch(&s->ended, 1, __ATOMIC_RELEASE); }

static void *to_helper(void *a) {
    stream *s = a;
    usbio_thread(s->id + 1);
    for (;;) {
        pthread_mutex_lock(&s->lock);
        while (!s->first && !s->dead && !s->closing) pthread_cond_wait(&s->wake, &s->lock);
        node *q = s->dead ? NULL : s->first;
        if (q && !(s->first = q->next)) s->last = NULL;
        pthread_mutex_unlock(&s->lock);
        if (!q) break;
        size_t at = 0;
        while (at < q->n && !s->dead) {
            struct pollfd p = {.fd = s->fd, .events = POLLOUT};
            if (poll(&p, 1, 200) <= 0) continue;
            ssize_t w = send(s->fd, q->d + at, q->n - at, MSG_DONTWAIT);
            if (w < 0 && (errno == EINTR || errno == EAGAIN)) continue;
            if (w <= 0) break;
            at += (size_t)w;
        }
        bool ok = at == q->n;
        pthread_mutex_lock(&s->lock);
        s->queued -= q->n;
        pthread_mutex_unlock(&s->lock);
        ok = ok && send_small(CREDIT, s->id, (uint32_t)q->n, NULL);
        free(q);
        if (!ok) break;
    }
    lose(s); // the other thread sees it and says goodbye
    done(s);
    return NULL;
}
static void *from_helper(void *a) {
    stream *s = a;
    uint8_t *buf = aligned_alloc(PAGE, USB_FRAME);
    usbio_thread(s->id + 2);
    struct sockaddr_in to = {.sin_family = AF_INET, .sin_port = htons((uint16_t)g_port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    int one = 1, err = 0;
    if (!buf) err = ENOMEM;
    else if (connect(s->fd, (struct sockaddr *)&to, sizeof to) < 0) err = errno ? errno : EIO;
    setsockopt(s->fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
    if (err == ECONNREFUSED) {
        uint64_t now = sys_ms();
        if (!g_no_from || now - g_no_last > 1500) { __atomic_store_n(&g_no_from, now, __ATOMIC_RELEASE); say("USB: the helper refuses connections"); }
        __atomic_store_n(&g_no_last, now, __ATOMIC_RELEASE);
    } else if (err) say("USB: the helper does not answer (%d)", err);
    bool out = !err && !pthread_create(&s->out, NULL, to_helper, s);
    if (!out) { if (!err) err = ENOMEM; lose(s); done(s); }
    bool ok = send_small(OPENED, s->id, (uint32_t)err, NULL) && out;
    while (ok) {
        pthread_mutex_lock(&s->lock);
        while (!s->credit && !s->dead) pthread_cond_wait(&s->wake, &s->lock);
        size_t room = s->credit < DATA_MAX ? s->credit : DATA_MAX;
        pthread_mutex_unlock(&s->lock);
        if (s->dead) break;
        struct pollfd p = {.fd = s->fd, .events = POLLIN};
        if (poll(&p, 1, 100) <= 0) continue;
        ssize_t n = recv(s->fd, buf + HEAD, room, 0);
        if (n > 0) __atomic_store_n(&g_no_from, 0, __ATOMIC_RELEASE); // only an answer counts: a port on its way out still takes connections
        if (n < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (n <= 0) break;
        pthread_mutex_lock(&s->lock);
        s->credit -= (size_t)n;
        pthread_mutex_unlock(&s->lock);
        pthread_mutex_lock(&g_tx);
        ok = send_frame(buf, DATA, s->id, 0, (size_t)n);
        pthread_mutex_unlock(&g_tx);
    }
    lose(s);
    if (out) pthread_join(s->out, NULL); // so that nothing of this connection follows its CLOSE
    close(s->fd); // now: the helper serves only a few
    send_small(CLOSE, s->id, 0, NULL);
    free(buf);
    done(s);
    return NULL;
}
static void reap(stream *s, bool wait) {
    if (!s->used || (!wait && __atomic_load_n(&s->ended, __ATOMIC_ACQUIRE) < 2)) return;
    pthread_join(s->in, NULL);
    while (s->first) { node *n = s->first->next; free(s->first); s->first = n; }
    pthread_mutex_destroy(&s->lock);
    pthread_cond_destroy(&s->wake);
    memset(s, 0, sizeof *s);
}
static void drop_all(void) {
    for (int i = 0; i < STREAMS; i++) if (g_s[i].used) lose(&g_s[i]);
    for (int i = 0; i < STREAMS; i++) reap(&g_s[i], true);
}
static bool open_stream(int id) {
    stream *s = &g_s[id];
    if (s->used) reap(s, true); // the computer uses a number again only after its CLOSE
    if ((s->fd = socket(AF_INET, SOCK_STREAM, 0)) < 0) return false;
    pthread_mutex_init(&s->lock, NULL);
    pthread_cond_init(&s->wake, NULL);
    s->id = id;
    s->credit = WINDOW;
    s->used = true;
    if (!pthread_create(&s->in, NULL, from_helper, s)) return true;
    close(s->fd);
    memset(s, 0, sizeof *s);
    return false;
}
static bool greet(uint32_t nonce) {
    char token[80] = "", path[600], t[240];
    snprintf(path, sizeof path, "%s/config/nx2upload/token", sys_root());
    FILE *f = fopen(path, "rb");
    if (f) { token[fread(token, 1, sizeof token - 1, f)] = '\0'; fclose(f); }
    token[strspn(token, "0123456789abcdef")] = '\0';
    snprintf(t, sizeof t, "{\"v\":1,\"app\":\"%s\",\"build\":\"%s\",\"token\":\"%s\"}", sys_version(), NX2D_BUILD, strlen(token) == 64 ? token : "");
    return send_small(HELLO, 0, nonce, t);
}
// false: the two sides do not agree any more. Only a new HELLO helps.
static bool take(const uint8_t *f, size_t got, bool *linked) {
    if (got < HEAD || memcmp(f, "N2U1", 4) || f[5] >= STREAMS) return false;
    size_t n = rd32(f + 12);
    uint32_t value = rd32(f + 8);
    if (n > DATA_MAX || got != HEAD + n + f[6]) return false;
    if (f[4] == HELLO) { drop_all(); return *linked = greet(value); }
    if (!*linked) return send_small(AGAIN, 0, 0, NULL); // from before the link broke off
    stream *s = &g_s[f[5]];
    if (f[4] == OPEN) return open_stream(f[5]) || send_small(OPENED, f[5], ENOMEM, NULL);
    if (!s->used) return true; // crossed with our CLOSE
    if (f[4] == CLOSE || f[4] == CREDIT) {
        pthread_mutex_lock(&s->lock);
        if (f[4] == CLOSE) s->closing = true; else s->credit += value;
        pthread_cond_broadcast(&s->wake);
        pthread_mutex_unlock(&s->lock);
        return true;
    }
    if (f[4] != DATA || !n) return false;
    node *q = malloc(sizeof *q + n);
    if (!q) { lose(s); return true; }
    q->next = NULL;
    q->n = n;
    memcpy(q->d, f + HEAD, n);
    pthread_mutex_lock(&s->lock);
    bool fits = s->queued + n <= WINDOW;
    if (fits) {
        s->queued += n;
        if (s->last) s->last->next = q; else s->first = q;
        s->last = q;
        pthread_cond_broadcast(&s->wake);
    }
    pthread_mutex_unlock(&s->lock);
    if (!fits) free(q);
    return fits;
}
static void *run_link(void *a) {
    (void)a;
    bool linked = false;
    int was = -1;
    usbio_thread(0);
    while (!g_quit) {
        bool ready = usbio_ready();
        if (!ready && linked) { drop_all(); linked = false; }
        int now = linked ? USB_LINKED : ready ? USB_CABLE : USB_NO_CABLE;
        set_state(now);
        if (now != was) say(now == USB_LINKED ? "USB: nx2upload on the computer uses the cable" : now == USB_CABLE ? "USB: a computer is connected" : "USB: no computer at the cable");
        was = now;
        if (!ready) { usleep(100000); continue; }
        long n = usbio_read(g_rx, &g_quit);
        if (g_quit) break;
        if (n < 0 || !take(g_rx, (size_t)n, &linked)) {
            if (linked) { say("USB: the connection broke off"); drop_all(); linked = false; if (usbio_ready()) send_small(AGAIN, 0, 0, NULL); }
            usleep(50000);
        }
    }
    drop_all();
    return NULL;
}
void usb_start(int port, void (*s)(const char *)) {
    if (g_runs) return;
    g_say = s;
    g_port = port;
    g_quit = false;
    if (!g_small) g_small = aligned_alloc(PAGE, PAGE);
    if (!g_rx) g_rx = aligned_alloc(PAGE, USB_FRAME);
    set_state(USB_FAILED);
    if (!g_small || !g_rx || !usbio_open(s)) return;
    set_state(USB_NO_CABLE);
    if (pthread_create(&g_link, NULL, run_link, NULL)) { usbio_close(); set_state(USB_FAILED); return; }
    g_runs = true;
}
void usb_stop(void) {
    if (g_runs) { g_quit = true; pthread_join(g_link, NULL); usbio_close(); }
    g_runs = false;
    set_state(USB_OFF);
}
