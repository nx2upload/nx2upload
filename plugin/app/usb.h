// SPDX-License-Identifier: GPL-3.0-or-later
// The USB cable: connections of the computer travel over it to the helper, which runs on this
// console as always. See "Over the USB cable" in docs/PROTOCOL.md.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define USB_FRAME (256u * 1024) // one transfer holds one frame, always a bit smaller than this

enum { USB_OFF, USB_FAILED, USB_NO_CABLE, USB_CABLE, USB_LINKED }; // linked: nx2upload on the computer uses it
void usb_start(int helper_port, void (*say)(const char *line));
void usb_stop(void); // before anything that ends this program's services
int usb_state(void);
unsigned usb_refused(void); // for how long the helper has refused the computer, in ms. 0: it does not

// ---- the cable itself: usb_switch.c, and usb_host.c for tests ----
bool usbio_open(void (*say)(const char *line));
void usbio_close(void);
bool usbio_ready(void);
// One frame. Its size, or -1: nothing whole came. Waits for as long as the cable is in.
long usbio_read(void *buf, volatile bool *quit);
bool usbio_write(const void *buf, size_t n, volatile bool *quit);
void usbio_thread(int n); // called by each new thread, to spread them over the cores
