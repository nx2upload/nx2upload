// SPDX-License-Identifier: GPL-3.0-or-later
// The USB device side on the console. Adapted from s2xfer's source/usb.c by imsynapse (GPL-3.0),
// https://github.com/imsynapse/s2xfer: asynchronous transfers that notice an unplugged cable and
// the end of the program, and smaller transfers where the system refuses large ones.
#ifdef __SWITCH__
#include "usb.h"
#include <stdarg.h>
#include <stdio.h>
#include <switch.h>

#define VID 0x057e
#define PID 0x3000
#define SLICE_NS 100000000ULL
#define WRITE_MS 10000 // a computer that reads nothing for this long is gone

static void (*g_say)(const char *);
static bool g_up;
static size_t g_max[2] = {USB_FRAME, USB_FRAME};

static void say(const char *f, ...) {
    char t[160];
    va_list a;
    va_start(a, f);
    vsnprintf(t, sizeof t, f, a);
    va_end(a);
    if (g_say) g_say(t);
}
bool usbio_open(void (*s)(const char *)) {
    g_say = s;
    if (g_up) return true;
    static const UsbCommsInterfaceInfo info = {0xff, 0xff, 0xff};
    Result rc = usbCommsInitializeEx(1, &info, VID, PID);
    if (R_FAILED(rc)) { say("USB: the console does not give the port to this app (0x%x)", rc); return false; }
    usbCommsSetErrorHandling(false);
    return g_up = true;
}
void usbio_close(void) { if (g_up) usbCommsExit(); g_up = false; } // also cancels what is under way
static UsbState state(void) { UsbState s = UsbState_Detached; return g_up && R_SUCCEEDED(usbDsGetState(&s)) ? s : UsbState_Detached; }
bool usbio_ready(void) { return state() == UsbState_Configured; }

// One transfer. Its size, or -1.
static long transfer(bool rd, void *buf, size_t n, unsigned limit_ms, volatile bool *quit) {
    u32 urb = 0, got = 0;
    Result rc;
    for (;;) {
        if (n > g_max[rd]) n = g_max[rd];
        rc = rd ? usbCommsReadAsync(buf, n, &urb, 0) : usbCommsWriteAsync(buf, n, &urb, 0);
        if (R_SUCCEEDED(rc)) break;
        if (n <= 0x1000 || !usbio_ready()) { say("USB: cannot %s (0x%x)", rd ? "read" : "write", rc); return -1; }
        g_max[rd] = (n / 2) & ~(size_t)0xfff;
        say("USB: %s of %u KB refused (0x%x), now %u KB", rd ? "reads" : "writes", (unsigned)(n >> 10), rc, (unsigned)(g_max[rd] >> 10));
    }
    Event *done = rd ? usbCommsGetReadCompletionEvent(0) : usbCommsGetWriteCompletionEvent(0);
    for (unsigned waited = 0; R_FAILED(eventWait(done, SLICE_NS)); waited += 100) {
        if (*quit) return -1;
        UsbState s = state();
        if (s != UsbState_Configured && s != UsbState_Suspended) return -1;
        if (limit_ms && waited >= limit_ms) { say("USB: the computer stopped reading"); return -1; }
    }
    rc = rd ? usbCommsGetReadResult(urb, &got, 0) : usbCommsGetWriteResult(urb, &got, 0);
    if (R_FAILED(rc)) { say("USB: %s failed (0x%x)", rd ? "a read" : "a write", rc); return -1; }
    return (long)got;
}
// Every part but the last is a multiple of 4096, and no frame is a multiple of 512, so the first
// part that comes back shorter than asked for is the end of the frame.
long usbio_read(void *buf, volatile bool *quit) {
    size_t at = 0;
    while (at < USB_FRAME) {
        size_t want = USB_FRAME - at < g_max[1] ? USB_FRAME - at : g_max[1];
        long n = transfer(true, (u8 *)buf + at, want, at ? WRITE_MS : 0, quit);
        if (n < 0) return -1;
        at += (size_t)n;
        if ((size_t)n < want && (at & 511)) return (long)at; // when the request was made smaller meanwhile, more follows
    }
    return -1;
}
bool usbio_write(const void *buf, size_t n, volatile bool *quit) {
    for (size_t at = 0; at < n;) {
        size_t part = n - at < g_max[0] ? n - at : g_max[0];
        long w = transfer(false, (u8 *)(uintptr_t)buf + at, part, WRITE_MS, quit);
        if (w <= 0 || ((size_t)w & 0xfff && at + (size_t)w < n)) return false;
        at += (size_t)w;
    }
    return true;
}
void usbio_thread(int n) { // the system never moves a thread by itself; core 0 draws the screen
    u64 mask = 0;
    int c[64], count = 0;
    svcGetInfo(&mask, InfoType_CoreMask, CUR_PROCESS_HANDLE, 0);
    for (int i = 1; i < 64; i++) if (mask >> i & 1) c[count++] = i;
    if (count) svcSetThreadCoreMask(CUR_THREAD_HANDLE, c[n % count], 1ULL << c[n % count]);
}
#endif
