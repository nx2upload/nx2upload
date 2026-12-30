// SPDX-License-Identifier: GPL-3.0-or-later
#include "saves.h"
#include "sys.h"
#include "../source/crypto.h"
#include <arpa/inet.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

static bool all(int fd, void *p, size_t n, bool out) {
    for (uint8_t *b = p; n;) {
        ssize_t k = out ? send(fd, b, n, MSG_NOSIGNAL) : recv(fd, b, n, 0);
        if (k <= 0) return false;
        b += k;
        n -= (size_t)k;
    }
    return true;
}
// One request and its answer (docs/PROTOCOL.md). 0, or the helper's error number; -1: no answer.
static long talk(int fd, int cmd, int flags, uint64_t a1, const char *text, char *out, size_t cap) {
    uint8_t h[24] = "S2X1";
    size_t n = strlen(text);
    h[4] = (uint8_t)cmd; h[5] = (uint8_t)flags; h[6] = (uint8_t)(n >> 8); h[7] = (uint8_t)n;
    for (int i = 0; i < 8; i++) h[8 + i] = (uint8_t)(a1 >> (56 - 8 * i));
    char copy[256];
    if (n >= sizeof copy) return -1;
    memcpy(copy, text, n);
    if (!all(fd, h, sizeof h, true) || !all(fd, copy, n, true) || !all(fd, h, sizeof h, false)) return -1;
    uint32_t bad = (uint32_t)h[0] << 24 | (uint32_t)h[1] << 16 | (uint32_t)h[2] << 8 | h[3], len = (uint32_t)h[4] << 24 | (uint32_t)h[5] << 16 | (uint32_t)h[6] << 8 | h[7];
    if (len >= cap || !all(fd, out, len, false)) return -1;
    out[len] = '\0';
    return (long)bad;
}
// A connection that the helper trusts, or -1. seconds: how long to wait for an answer.
static int open_helper(int port, int seconds, const char **why) {
    char path[600], token[80] = "", msg[400], hex[65];
    uint8_t mac[32];
    home_path(path, sizeof path, "/token");
    FILE *f = fopen(path, "rb");
    if (f) { token[fread(token, 1, sizeof token - 1, f)] = '\0'; fclose(f); }
    token[strspn(token, "0123456789abcdef")] = '\0';
    if (strlen(token) != 64) { *why = "The helper has no access token yet. Open this app again."; return -1; }
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in to = {.sin_family = AF_INET, .sin_port = htons((uint16_t)port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    struct timeval t = {.tv_sec = seconds};
    if (fd >= 0) { setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &t, sizeof t); setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &t, sizeof t); }
    *why = "The helper does not answer. Start it on the Home page, then try again.";
    if (fd < 0 || connect(fd, (struct sockaddr *)&to, sizeof to) < 0) goto end;
    if (talk(fd, 32, 0, 0, "", msg, sizeof msg) || strlen(msg) != 64) goto end;
    snprintf(path, sizeof path, "nx2d-auth-1:%s", msg);
    hmac_sha256((const uint8_t *)token, 64, path, strlen(path), mac);
    hex_encode(mac, 32, hex);
    if (!talk(fd, 33, 0, 0, hex, msg, sizeof msg)) return fd;
end:
    if (fd >= 0) close(fd);
    return -1;
}
const char *ask_helper(int port, int what, uint64_t save, const char *folder) {
    static char why[300];
    char msg[400];
    const char *no;
    int fd = open_helper(port, 180, &no); // a large save takes a while
    if (fd < 0) return no;
    long r = talk(fd, 43, what, save, folder, msg, sizeof msg);
    close(fd);
    if (!r) return NULL;
    if (r < 0) snprintf(why, sizeof why, "The helper did not finish. Look at the Log page before you play.");
    else snprintf(why, sizeof why, "%c%.280s.", msg[0] >= 'a' && msg[0] <= 'z' ? msg[0] - 32 : msg[0], msg + 1);
    return why;
}
uint8_t *helper_icon(int port, uint64_t app, size_t *n, bool *up) {
    enum { NACP = 0x4000, MOST = NACP + (1 << 20) }; // the record with the names comes before the picture
    const char *no;
    int fd = open_helper(port, 5, &no);
    char *b = fd >= 0 ? calloc(1, MOST + 1) : NULL;
    long r = b ? talk(fd, 43, 4, app, "", b, MOST + 1) : -1;
    if (fd >= 0) close(fd);
    if (r < 0) *up = false;
    *n = MOST - NACP;
    if (!r) { memmove(b, b + NACP, *n); return (uint8_t *)b; }
    free(b);
    return NULL;
}
