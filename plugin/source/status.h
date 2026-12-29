// SPDX-License-Identifier: GPL-3.0-or-later
// What the helper tells the app on the console, through the service that HEN lists for it. HEN's
// plugin service carries at most 64 bytes in one message.
#pragma once
#include <assert.h>
#include <stdint.h>

#define NX2D_STATUS_MAGIC 0x3253584eu // "NXS2"
enum { NX2D_IPC_STATUS = 1, NX2D_IPC_NAME = 2 }; // NAME takes a uint32_t offset and returns 64 bytes of the path
enum { NX2D_IDLE, NX2D_RECEIVING, NX2D_SENDING, NX2D_CHECKING, NX2D_COPYING };

typedef struct {
    uint32_t magic, version; // version: 0x00MMmmpp
    uint64_t uptime_ms, done, total;
    uint32_t activity, serial; // serial changes with every transfer
    uint32_t clients, port;
    uint32_t ssh_port, paired;  // ssh_port 0: SSH is off
    uint32_t failed, reserved;  // transfers that did not finish since the start
} nx2d_status;
static_assert(sizeof(nx2d_status) == 64, "one message");
