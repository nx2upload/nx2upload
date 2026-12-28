// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <stddef.h>
#include <stdbool.h>
#include <stdint.h>

uint32_t crc32_update(uint32_t crc, const void *data, size_t n); // zlib's CRC-32

typedef struct {
    uint32_t h[8];
    uint64_t len;
    uint8_t buf[64];
    size_t fill;
} sha256_ctx;
void sha256_init(sha256_ctx *c);
void sha256_update(sha256_ctx *c, const void *data, size_t n);
void sha256_final(sha256_ctx *c, uint8_t out[32]);
void hmac_sha256(const uint8_t *key, size_t klen, const void *msg, size_t mlen, uint8_t out[32]);

void hex_encode(const uint8_t *in, size_t n, char *out); // writes 2n + 1 bytes
bool ct_equal(const void *a, const void *b, size_t n);
