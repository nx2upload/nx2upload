// SPDX-License-Identifier: GPL-3.0-or-later
#include "jpeg.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define SIDE_MAX 1024
typedef struct { uint8_t count[17], value[256]; bool set; } huff;
typedef struct { int id, h, v, q, dc, ac, last, w, rows; uint8_t *px; } plane;
typedef struct {
    const uint8_t *p, *end;
    uint32_t bits;
    int have, past; // past: bits made up after the end of the data
    uint16_t q[4][64];
    huff dc[4], ac[4];
    plane c[3];
    int n, w, h, every;
    float cosine[8][8];
} jpeg;
static const uint8_t ZIGZAG[64] = {0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
                                   35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63};

static int bit(jpeg *j) {
    if (!j->have) {
        uint8_t b = 0;
        if (j->p < j->end && !(j->p[0] == 0xff && (j->p + 1 >= j->end || j->p[1]))) { b = *j->p; j->p += b == 0xff ? 2 : 1; }
        else j->past += 8; // a marker, or the end
        j->bits = b;
        j->have = 8;
    }
    return (int)(j->bits >> --j->have & 1);
}
static int take(jpeg *j, int n) { // a value of n bits, with JPEG's own sign
    int v = 0;
    for (int i = 0; i < n; i++) v = v << 1 | bit(j);
    return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
}
static int symbol(jpeg *j, const huff *h) {
    int code = 0, first = 0, at = 0;
    for (int len = 1; len <= 16; len++) {
        code |= bit(j);
        int n = h->count[len];
        if (code - first < n) return h->value[at + code - first];
        at += n;
        first = (first + n) << 1;
        code <<= 1;
    }
    return -1;
}
static bool block(jpeg *j, plane *c, uint8_t *out, int stride) {
    float f[64] = {0}, t[64];
    int s = symbol(j, &j->dc[c->dc]);
    if (s < 0 || s > 11) return false;
    c->last += take(j, s);
    if (c->last < -65536 || c->last > 65536) return false;
    f[0] = (float)(c->last * j->q[c->q][0]);
    for (int k = 1; k < 64; k++) {
        if ((s = symbol(j, &j->ac[c->ac])) < 0) return false;
        int run = s >> 4, size = s & 15;
        if (!size) { if (run != 15) break; k += 15; continue; }
        k += run;
        if (k > 63 || size > 10) return false;
        f[ZIGZAG[k]] = (float)(take(j, size) * j->q[c->q][k]);
    }
    for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) { float v = 0; for (int u = 0; u < 8; u++) v += f[y * 8 + u] * j->cosine[x][u]; t[y * 8 + x] = v; }
    for (int x = 0; x < 8; x++) for (int y = 0; y < 8; y++) {
        float v = 128.5f;
        for (int u = 0; u < 8; u++) v += t[u * 8 + x] * j->cosine[y][u];
        out[y * stride + x] = v < 0 ? 0 : v > 255 ? 255 : (uint8_t)v;
    }
    return true;
}
static bool scan(jpeg *j) {
    int hm = 1, vm = 1;
    for (int i = 0; i < j->n; i++) { if (j->c[i].h > hm) hm = j->c[i].h; if (j->c[i].v > vm) vm = j->c[i].v; }
    int mx = (j->w + 8 * hm - 1) / (8 * hm), my = (j->h + 8 * vm - 1) / (8 * vm);
    for (int i = 0; i < j->n; i++) {
        plane *c = &j->c[i];
        c->w = mx * c->h * 8;
        c->rows = my * c->v * 8;
        if (!(c->px = malloc((size_t)c->w * (size_t)c->rows))) return false;
    }
    for (int m = 0; m < mx * my; m++) {
        if (j->every && m && m % j->every == 0) { // a restart marker
            j->have = 0;
            if (j->end - j->p >= 2 && j->p[0] == 0xff && j->p[1] >= 0xd0 && j->p[1] <= 0xd7) j->p += 2; else return false;
            for (int i = 0; i < j->n; i++) j->c[i].last = 0;
        }
        for (int i = 0; i < j->n; i++) {
            plane *c = &j->c[i];
            for (int v = 0; v < c->v; v++) for (int h = 0; h < c->h; h++)
                if (!block(j, c, c->px + (size_t)((m / mx * c->v + v) * 8) * (size_t)c->w + (m % mx * c->h + h) * 8, c->w)) return false;
        }
        if (j->past > 64) return false; // cut off
    }
    return true;
}
static uint8_t clip(float v) { return v < 0 ? 0 : v > 255 ? 255 : (uint8_t)v; }
static void shrink(const jpeg *j, int size, uint8_t *o) {
    int hm = 1, vm = 1;
    for (int i = 0; i < j->n; i++) { if (j->c[i].h > hm) hm = j->c[i].h; if (j->c[i].v > vm) vm = j->c[i].v; }
    for (int y = 0; y < size; y++) for (int x = 0; x < size; x++, o += 4) {
        int x0 = x * j->w / size, x1 = (x + 1) * j->w / size, y0 = y * j->h / size, y1 = (y + 1) * j->h / size;
        if (x1 <= x0) x1 = x0 + 1;
        if (y1 <= y0) y1 = y0 + 1;
        float a[3] = {0, 128, 128};
        for (int i = 0; i < j->n; i++) {
            const plane *c = &j->c[i];
            unsigned sum = 0;
            for (int b = y0; b < y1; b++) for (int d = x0; d < x1; d++) sum += c->px[(size_t)(b * c->v / vm) * (size_t)c->w + (size_t)(d * c->h / hm)];
            a[i] = (float)sum / (float)((x1 - x0) * (y1 - y0));
        }
        o[0] = clip(a[0] + 1.402f * (a[2] - 128) + .5f);
        o[1] = clip(a[0] - .344136f * (a[1] - 128) - .714136f * (a[2] - 128) + .5f);
        o[2] = clip(a[0] + 1.772f * (a[1] - 128) + .5f);
        o[3] = 255;
    }
}
static bool read_all(jpeg *j) {
    if (j->end - j->p < 4 || j->p[0] != 0xff || j->p[1] != 0xd8) return false;
    j->p += 2;
    while (j->end - j->p >= 4) {
        if (j->p[0] != 0xff) return false;
        int m = j->p[1];
        if (m == 0xff) { j->p++; continue; }
        size_t len = (size_t)(j->p[2] << 8 | j->p[3]);
        if (len < 2 || len > (size_t)(j->end - j->p) - 2) return false;
        const uint8_t *s = j->p + 4, *e = j->p + 2 + len;
        j->p += 2 + len;
        if (m == 0xdb) while (s < e) {
            int t = *s++, two = t >> 4;
            if (two > 1 || (t & 15) > 3 || e - s < 64 * (two + 1)) return false;
            for (int i = 0; i < 64; i++, s += two + 1) j->q[t & 15][i] = two ? (uint16_t)(s[0] << 8 | s[1]) : s[0];
        }
        else if (m == 0xc4) while (s < e) {
            int t = *s++, sum = 0;
            if ((t >> 4) > 1 || (t & 15) > 3 || e - s < 16) return false;
            huff *h = t >> 4 ? &j->ac[t & 15] : &j->dc[t & 15];
            for (int i = 1; i <= 16; i++) sum += h->count[i] = *s++;
            if (sum > 256 || e - s < sum) return false;
            memcpy(h->value, s, (size_t)sum);
            s += sum;
            h->set = true;
        }
        else if (m == 0xc0 || m == 0xc1) {
            if (j->n || e - s < 6 || s[0] != 8) return false;
            j->h = s[1] << 8 | s[2];
            j->w = s[3] << 8 | s[4];
            int n = s[5];
            if ((n != 1 && n != 3) || e - s < 6 + 3 * n || j->w < 1 || j->h < 1 || j->w > SIDE_MAX || j->h > SIDE_MAX) return false;
            for (int i = 0; i < n; i++) {
                plane *c = &j->c[i];
                *c = (plane){.id = s[6 + 3 * i], .h = n == 1 ? 1 : s[7 + 3 * i] >> 4, .v = n == 1 ? 1 : s[7 + 3 * i] & 15, .q = s[8 + 3 * i]};
                if (c->h < 1 || c->h > 4 || c->v < 1 || c->v > 4 || c->q > 3) return false;
            }
            j->n = n;
        }
        else if (m > 0xc1 && m < 0xd0 && m != 0xc8 && m != 0xcc) return false; // progressive and the rarer kinds
        else if (m == 0xdd) { if (e - s < 2) return false; j->every = s[0] << 8 | s[1]; }
        else if (m == 0xda) {
            if (!j->n || e - s < 1 + 2 * j->n || s[0] != j->n) return false;
            for (int i = 0; i < j->n; i++) {
                plane *c = &j->c[i];
                if (s[1 + 2 * i] != c->id) return false;
                c->dc = s[2 + 2 * i] >> 4;
                c->ac = s[2 + 2 * i] & 15;
                if (c->dc > 3 || c->ac > 3 || !j->dc[c->dc].set || !j->ac[c->ac].set) return false;
            }
            return scan(j);
        }
    }
    return false;
}
bool jpeg_icon(const uint8_t *data, size_t n, int size, uint8_t *rgba) {
    jpeg *j = calloc(1, sizeof *j);
    if (!j) return false;
    j->p = data;
    j->end = data + n;
    for (int x = 0; x < 8; x++) for (int u = 0; u < 8; u++) j->cosine[x][u] = (u ? .5f : .35355339f) * cosf((float)((2 * x + 1) * u) * 3.14159265f / 16);
    bool ok = read_all(j);
    if (ok) shrink(j, size, rgba);
    for (int i = 0; i < 3; i++) free(j->c[i].px);
    free(j);
    return ok;
}
