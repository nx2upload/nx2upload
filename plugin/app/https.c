// SPDX-License-Identifier: GPL-3.0-or-later
#include "https.h"
#include "roots.h"
#include "sys.h"
#include <errno.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <unistd.h>
#include <wolfssl/wolfcrypt/settings.h>
#include <wolfssl/ssl.h>

#define WAIT_MS 20000
#define HEAD_MAX 16384
static const char STOPPED[] = "It was stopped.", LOST[] = "The connection to GitHub was lost. Try again.";

typedef struct { int fd; volatile bool *stop; } line;
static bool stopped(const line *l) { return l->stop && *l->stop; }
static bool ready(const line *l, short what) { // in short steps, so that it can be stopped
    for (int t = 0; t < WAIT_MS && !stopped(l); t += 200) {
        struct pollfd p = {.fd = l->fd, .events = what};
        int n = poll(&p, 1, 200);
        if (n > 0) return true;
        if (n < 0 && errno != EINTR) return false;
    }
    return false;
}
static int on_recv(WOLFSSL *s, char *b, int n, void *c) {
    (void)s;
    line *l = c;
    for (;;) {
        ssize_t r = recv(l->fd, b, (size_t)n, 0);
        if (r > 0) return (int)r;
        if (!r) return WOLFSSL_CBIO_ERR_CONN_CLOSE;
        if (errno == EINTR) continue;
        if ((errno != EAGAIN && errno != EWOULDBLOCK) || !ready(l, POLLIN)) return WOLFSSL_CBIO_ERR_GENERAL;
    }
}
static int on_send(WOLFSSL *s, char *b, int n, void *c) {
    (void)s;
    line *l = c;
    for (;;) {
        ssize_t r = send(l->fd, b, (size_t)n, 0);
        if (r >= 0) return (int)r;
        if (errno == EINTR) continue;
        if ((errno != EAGAIN && errno != EWOULDBLOCK) || !ready(l, POLLOUT)) return WOLFSSL_CBIO_ERR_GENERAL;
    }
}
bool https_ours(const char *h) {
    static const char TAIL[] = ".githubusercontent.com";
    size_t n = strlen(h), t = sizeof TAIL - 1;
    return !strcasecmp(h, "github.com") || !strcasecmp(h, "api.github.com") || (n > t && !strcasecmp(h + n - t, TAIL));
}
static int dial(const char *host, line *l) {
    struct addrinfo want = {.ai_family = AF_INET, .ai_socktype = SOCK_STREAM}, *list = NULL;
    int port = sys_web_port(); // tests answer on this computer
    char name[8];
    snprintf(name, sizeof name, "%d", port ? port : 443);
    if (getaddrinfo(port ? "127.0.0.1" : host, name, &want, &list) || !list) return -1;
    for (struct addrinfo *a = list; a && !stopped(l); a = a->ai_next) {
        if ((l->fd = socket(a->ai_family, a->ai_socktype, a->ai_protocol)) < 0) continue;
        fcntl(l->fd, F_SETFL, fcntl(l->fd, F_GETFL, 0) | O_NONBLOCK);
        int e = 0;
        socklen_t n = sizeof e;
        if (!connect(l->fd, a->ai_addr, a->ai_addrlen) || (errno == EINPROGRESS && ready(l, POLLOUT) && !getsockopt(l->fd, SOL_SOCKET, SO_ERROR, &e, &n) && !e)) break;
        close(l->fd);
        l->fd = -1;
    }
    freeaddrinfo(list);
    return l->fd;
}

// ---- one answer ----
typedef struct { WOLFSSL *s; char b[HEAD_MAX]; size_t at, n; } reader;
static bool fill(reader *r) {
    int n = wolfSSL_read(r->s, r->b, sizeof r->b);
    r->at = 0;
    r->n = n > 0 ? (size_t)n : 0;
    return n > 0;
}
static bool text_line(reader *r, char *o, size_t cap, bool *cut) { // without its end. One that is too long is cut
    size_t k = 0;
    *cut = false;
    for (;;) {
        if (r->at == r->n && !fill(r)) return false;
        char c = r->b[r->at++];
        if (c == '\n') { if (k && o[k - 1] == '\r') k--; o[k] = '\0'; return true; }
        if (k + 1 < cap) o[k++] = c; else *cut = true;
    }
}
static const char *body(reader *r, https_get_t *g, uint64_t n, bool known) { // n bytes, or until the end
    while (!known || n) {
        if (g->stop && *g->stop) return STOPPED;
        if (r->at == r->n && !fill(r)) return known ? LOST : wolfSSL_get_error(r->s, 0) == WOLFSSL_ERROR_ZERO_RETURN ? NULL : LOST;
        size_t k = r->n - r->at;
        if (known && k > n) k = (size_t)n;
        if (!g->take(g->ctx, r->b + r->at, k)) return "The answer is too large, or the SD card is full.";
        r->at += k;
        n -= known ? k : 0;
    }
    return NULL;
}
static const char *answer(reader *r, https_get_t *g, char *next, size_t cap) {
    char l[4096];
    bool chunked = false, sized = false, cut;
    next[0] = '\0';
    g->length = 0;
    if (!text_line(r, l, sizeof l, &cut) || sscanf(l, "HTTP/1.%*d %d", &g->status) != 1) return LOST;
    for (;;) {
        if (!text_line(r, l, sizeof l, &cut)) return LOST;
        if (!l[0]) break;
        char *v = strchr(l, ':');
        if (!v) continue;
        *v++ = '\0';
        v += strspn(v, " \t");
        if (!strcasecmp(l, "content-length")) { g->length = strtoull(v, NULL, 10); sized = true; }
        if (!strcasecmp(l, "transfer-encoding") && !strcasecmp(v, "chunked")) chunked = true;
        if (!strcasecmp(l, "location") && ((size_t)snprintf(next, cap, "%s", v) >= cap || cut)) return LOST;
    }
    if (g->status >= 301 && g->status <= 308 && next[0]) return NULL;
    next[0] = '\0';
    if (g->status == 403 || g->status == 429) return "GitHub answers no more questions for now. Try again in an hour.";
    if (g->status == 404) return "GitHub does not have this.";
    if (g->status != 200) return "GitHub has a problem. Try again later.";
    if (!chunked) return body(r, g, g->length, sized);
    g->length = 0;
    for (;;) {
        char *end;
        if (!text_line(r, l, sizeof l, &cut)) return LOST;
        unsigned long long n = strtoull(l, &end, 16);
        if (end == l) return LOST;
        if (!n) return NULL;
        const char *why = body(r, g, n, true);
        if (why) return why;
        if (!text_line(r, l, sizeof l, &cut) || l[0]) return LOST;
    }
}
static const char *once(WOLFSSL_CTX *c, const char *url, https_get_t *g, char *next, size_t cap) {
    char host[128], ask[4600];
    if (strncmp(url, "https://", 8)) return "GitHub led to an insecure address.";
    const char *path = url + 8 + strcspn(url + 8, "/?#");
    if ((size_t)snprintf(host, sizeof host, "%.*s", (int)(path - url - 8), url + 8) >= sizeof host || !https_ours(host)) return "GitHub led to an unknown address.";
    if (strpbrk(url, " \r\n")) return LOST;
    int n = snprintf(ask, sizeof ask, "GET %s%s HTTP/1.1\r\nHost: %s\r\nUser-Agent: nx2upload\r\nAccept: */*\r\nConnection: close\r\n\r\n", *path == '/' ? "" : "/", path, host);
    if (n < 0 || (size_t)n >= sizeof ask) return LOST;
    line l = {-1, g->stop};
    if (dial(host, &l) < 0) return stopped(&l) ? STOPPED : "GitHub cannot be reached. Is this console connected to the internet?";
    const char *why = LOST;
    reader *r = calloc(1, sizeof *r);
    WOLFSSL *s = r ? wolfSSL_new(c) : NULL;
    if (s) {
        r->s = s;
        wolfSSL_SetIOReadCtx(s, &l);
        wolfSSL_SetIOWriteCtx(s, &l);
        if (wolfSSL_UseSNI(s, WOLFSSL_SNI_HOST_NAME, host, (unsigned short)strlen(host)) != WOLFSSL_SUCCESS || wolfSSL_check_domain_name(s, host) != WOLFSSL_SUCCESS) why = LOST;
        else if (wolfSSL_connect(s) != WOLFSSL_SUCCESS) {
            int e = wolfSSL_get_error(s, 0);
            why = e == ASN_BEFORE_DATE_E || e == ASN_AFTER_DATE_E ? "GitHub's certificate does not fit the date of this console. Set its clock right, then try again."
                : e == ASN_NO_SIGNER_E || e == ASN_SIG_CONFIRM_E || e == DOMAIN_NAME_MISMATCH || e == ASN_SELF_SIGNED_E ? "What answered is not GitHub. Something in your network, such as a DNS blocker, stands in for it." : LOST;
        } else if (wolfSSL_write(s, ask, n) == n) why = answer(r, g, next, cap);
        wolfSSL_free(s);
    }
    free(r);
    close(l.fd);
    return stopped(&l) ? STOPPED : why;
}
const char *https_get(const char *url, https_get_t *g) {
    char at[4096], next[4096];
    const char *why = "There is not enough memory.";
    g->status = 0;
    wolfSSL_Init();
    WOLFSSL_CTX *c = wolfSSL_CTX_new(wolfSSLv23_client_method()); // the best that both sides know: 1.2 or 1.3
    const char *extra = sys_web_root();
    if (c && wolfSSL_CTX_load_verify_buffer(c, (const unsigned char *)(extra ? extra : ROOTS), (long)strlen(extra ? extra : ROOTS), WOLFSSL_FILETYPE_PEM) == WOLFSSL_SUCCESS) {
        wolfSSL_CTX_set_verify(c, WOLFSSL_VERIFY_PEER, NULL);
        wolfSSL_CTX_SetIORecv(c, on_recv);
        wolfSSL_CTX_SetIOSend(c, on_send);
        snprintf(at, sizeof at, "%s", url);
        for (int i = 0; i < 6; i++) {
            why = once(c, at, g, next, sizeof next);
            if (why || !next[0]) break;
            why = "GitHub sent this from one address to the next without end.";
            memcpy(at, next, sizeof at);
        }
    }
    if (c) wolfSSL_CTX_free(c);
    wolfSSL_Cleanup();
    return why;
}
