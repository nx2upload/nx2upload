// SPDX-License-Identifier: GPL-3.0-or-later
// Stands in for the USB cable on a computer: a local TCP port, USB_PORT, where each transfer has
// its size in front. Without USB_PORT there is no USB.
#ifndef __SWITCH__
#include "usb.h"
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

static int g_listen = -1, g_fd = -1;
bool usbio_open(void (*say)(const char *)) {
    if (!getenv("USB_PORT")) { say("USB: the console does not give the port to this app (0x1234)"); return false; }
    int one = 1;
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)atoi(getenv("USB_PORT"))), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    g_listen = socket(AF_INET, SOCK_STREAM, 0);
    setsockopt(g_listen, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    return !bind(g_listen, (struct sockaddr *)&a, sizeof a) && !listen(g_listen, 1);
}
static void unplug(void) { if (g_fd >= 0) shutdown(g_fd, SHUT_RDWR); }
void usbio_close(void) { if (g_fd >= 0) close(g_fd); if (g_listen >= 0) close(g_listen); g_fd = g_listen = -1; }
static bool has(int fd, int ms) { struct pollfd p = {.fd = fd, .events = POLLIN}; return poll(&p, 1, ms) > 0; }
static bool g_dead;
bool usbio_ready(void) { // only the link's own thread calls this
    if (g_dead) { close(g_fd); g_fd = -1; g_dead = false; }
    if (g_fd < 0 && g_listen >= 0 && has(g_listen, 0)) g_fd = accept(g_listen, NULL, NULL);
    return g_fd >= 0;
}
static bool all(void *p, size_t n, volatile bool *quit) {
    for (size_t at = 0; at < n;) {
        if (*quit) return false;
        if (!has(g_fd, 100)) continue;
        ssize_t r = recv(g_fd, (char *)p + at, n - at, 0);
        if (r <= 0) { g_dead = true; return false; }
        at += (size_t)r;
    }
    return true;
}
long usbio_read(void *buf, volatile bool *quit) {
    uint32_t n;
    if (!all(&n, 4, quit) || (n = ntohl(n)) > USB_FRAME || !all(buf, n, quit)) return -1;
    return (long)n;
}
bool usbio_write(const void *buf, size_t n, volatile bool *quit) {
    uint32_t h = htonl((uint32_t)n);
    struct timeval tv = {.tv_sec = 10};
    (void)quit;
    setsockopt(g_fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
    if (send(g_fd, &h, 4, 0) != 4) { unplug(); return false; }
    for (size_t at = 0; at < n;) { ssize_t w = send(g_fd, (const char *)buf + at, n - at, 0); if (w <= 0) { unplug(); return false; } at += (size_t)w; }
    return true;
}
void usbio_thread(int n) { (void)n; }
#endif
