// SPDX-License-Identifier: GPL-3.0-or-later
#include "gfx.h"
#include "sys.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-function"
#pragma GCC diagnostic ignored "-Wsign-compare"
#define STB_TRUETYPE_IMPLEMENTATION
#define STBTT_STATIC
#include "../../vendor/stb/stb_truetype.h"
#pragma GCC diagnostic pop

typedef struct { uint32_t cp; int size; uint8_t *px; int w, h, left, top; float advance; } glyph;
#define GLYPHS 1024 // a power of two
static glyph g_glyphs[GLYPHS];
static int g_used;
static stbtt_fontinfo g_font;
static bool g_has_font;
static uint32_t *g_px;
static size_t g_stride;
static int g_y0, g_y1 = SCREEN_H;

bool gfx_font(const void *ttf) { return g_has_font = ttf && stbtt_InitFont(&g_font, ttf, stbtt_GetFontOffsetForIndex(ttf, 0)); }
void gfx_clip(int top, int bottom) { g_y0 = top < 0 ? 0 : top; g_y1 = bottom > SCREEN_H ? SCREEN_H : bottom; }
void gfx_frame(uint32_t *p, size_t stride) { g_px = p; g_stride = stride; gfx_clip(0, SCREEN_H); }

static void blend(int x, int y, uint32_t c, unsigned a) {
    if (x < 0 || y < g_y0 || x >= SCREEN_W || y >= g_y1 || !a) return;
    uint32_t *p = &g_px[(size_t)y * g_stride + (size_t)x], o = 0xff000000;
    if (a >= 255) { *p = c | 0xff000000; return; }
    for (int s = 0; s < 24; s += 8) o |= ((*p >> s & 255) * (255 - a) + (c >> s & 255) * a + 127) / 255 << s;
    *p = o;
}
void gfx_fill(rect r, uint32_t c) {
    for (int y = r.y < g_y0 ? g_y0 : r.y; y < r.y + r.h && y < g_y1; y++)
        for (int x = r.x < 0 ? 0 : r.x; x < r.x + r.w && x < SCREEN_W; x++) g_px[(size_t)y * g_stride + (size_t)x] = c;
}
void gfx_round(rect r, int rad, uint32_t c) {
    if (rad * 2 > r.h) rad = r.h / 2;
    if (rad * 2 > r.w) rad = r.w / 2;
    gfx_fill((rect){r.x, r.y + rad, r.w, r.h - 2 * rad}, c);
    for (int j = 0; j < rad; j++) {
        gfx_fill((rect){r.x + rad, r.y + j, r.w - 2 * rad, 1}, c);
        gfx_fill((rect){r.x + rad, r.y + r.h - 1 - j, r.w - 2 * rad, 1}, c);
        for (int i = 0; i < rad; i++) {
            float dx = (float)(rad - i) - .5f, dy = (float)(rad - j) - .5f, a = (float)rad + .5f - sqrtf(dx * dx + dy * dy);
            unsigned v = a <= 0 ? 0 : a >= 1 ? 255 : (unsigned)(a * 255);
            blend(r.x + i, r.y + j, c, v);
            blend(r.x + r.w - 1 - i, r.y + j, c, v);
            blend(r.x + i, r.y + r.h - 1 - j, c, v);
            blend(r.x + r.w - 1 - i, r.y + r.h - 1 - j, c, v);
        }
    }
}
void gfx_image(int x, int y, int w, int h, const unsigned char *p) {
    for (int j = 0; j < h; j++) for (int i = 0; i < w; i++, p += 4) blend(x + i, y + j, RGB(p[0], p[1], p[2]), p[3]);
}
void gfx_icon(int x, int y, int size, uint32_t c, const short *l, int count) {
    enum { KEPT = 24, SIDE = 24 }; // a list shows many of them: each is worked out once
    static struct { const short *l; int size; uint8_t a[SIDE * SIDE]; } kept[KEPT];
    static int n_kept;
    uint8_t *to = NULL;
    if (size <= SIDE) {
        for (int i = 0; i < n_kept; i++) if (kept[i].l == l && kept[i].size == size) {
            for (int j = 0; j < size * size; j++) if (kept[i].a[j]) blend(x + j % size, y + j / size, c, kept[i].a[j]);
            return;
        }
        if (n_kept < KEPT) { kept[n_kept].l = l; kept[n_kept].size = size; to = kept[n_kept++].a; }
    }
    float k = (float)size / 2400, half = 87.5f * k; // lines are 1.75 px on the 24 px grid
    for (int j = 0; j < size; j++) for (int i = 0; i < size; i++) {
        float best = 1e9f, px = (float)i + .5f, py = (float)j + .5f;
        for (int n = 0; n < count; n++) {
            float ax = l[n * 4] * k, ay = l[n * 4 + 1] * k, dx = l[n * 4 + 2] * k - ax, dy = l[n * 4 + 3] * k - ay, q = dx * dx + dy * dy;
            float t = q > 0 ? ((px - ax) * dx + (py - ay) * dy) / q : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            float ex = px - ax - t * dx, ey = py - ay - t * dy, d = ex * ex + ey * ey;
            if (d < best) best = d;
        }
        float a = half + .5f - sqrtf(best);
        unsigned v = a <= 0 ? 0 : a >= 1 ? 255 : (unsigned)(a * 255);
        if (to) to[j * size + i] = (uint8_t)v;
        blend(x + i, y + j, c, v);
    }
}
void gfx_shade(unsigned a) { for (int y = 0; y < SCREEN_H; y++) for (int x = 0; x < SCREEN_W; x++) blend(x, y, 0xff000000, a); }

static uint32_t next(const char **s) {
    const uint8_t *p = (const uint8_t *)*s;
    uint32_t v = *p++;
    int more = v >= 0xf0 ? 3 : v >= 0xe0 ? 2 : v >= 0xc0 ? 1 : 0;
    if (more) v &= 0x3fu >> more;
    for (; more && (*p & 0xc0) == 0x80; more--) v = v << 6 | (*p++ & 0x3f);
    *s = (const char *)p;
    return v;
}
static glyph *find(uint32_t cp, int size) {
    if (!g_has_font) return NULL;
    if (g_used > GLYPHS * 3 / 4) { // many file names in many scripts: start over
        for (int i = 0; i < GLYPHS; i++) if (g_glyphs[i].px) stbtt_FreeBitmap(g_glyphs[i].px, NULL);
        memset(g_glyphs, 0, sizeof g_glyphs);
        g_used = 0;
    }
    unsigned i = (cp * 31 + (unsigned)size) & (GLYPHS - 1);
    while (g_glyphs[i].size && (g_glyphs[i].cp != cp || g_glyphs[i].size != size)) i = (i + 1) & (GLYPHS - 1);
    glyph *g = &g_glyphs[i];
    if (g->size) return g;
    float k = stbtt_ScaleForPixelHeight(&g_font, (float)size);
    int adv = 0, lsb = 0;
    g_used++;
    g->cp = cp;
    g->size = size;
    g->px = stbtt_GetCodepointBitmap(&g_font, k, k, (int)cp, &g->w, &g->h, &g->left, &g->top);
    stbtt_GetCodepointHMetrics(&g_font, (int)cp, &adv, &lsb);
    g->advance = (float)adv * k;
    return g;
}
static float width_n(const char *s, const char *end, int size) {
    float w = 0;
    while (*s && s < end) { glyph *g = find(next(&s), size); if (g) w += g->advance; }
    return w;
}
float gfx_width(const char *s, int size) { return width_n(s, s + strlen(s), size); }
static float draw_n(float x, int y, int size, uint32_t c, const char *s, const char *end) {
    int base = y + size * 34 / 100;
    while (*s && s < end) {
        glyph *g = find(next(&s), size);
        if (!g) continue;
        for (int j = 0; g->px && j < g->h; j++)
            for (int i = 0; i < g->w; i++) blend((int)lroundf(x) + g->left + i, base + g->top + j, c, g->px[j * g->w + i]);
        x += g->advance;
    }
    return x;
}
void gfx_text(float x, int y, int size, uint32_t c, int max, const char *s) {
    const char *end = s + strlen(s);
    if (max <= 0 || gfx_width(s, size) <= (float)max) { draw_n(x, y, size, c, s, end); return; }
    float w = gfx_width("...", size);
    const char *p = s;
    while (*p) {
        const char *q = p;
        glyph *g = find(next(&q), size);
        if (g && w + g->advance > (float)max) break;
        if (g) w += g->advance;
        p = q;
    }
    static const char dots[] = "...";
    draw_n(draw_n(x, y, size, c, s, p), y, size, c, dots, dots + 3);
}
void gfx_center(int x, int y, int size, uint32_t c, int max, const char *s) {
    float w = gfx_width(s, size);
    if (max > 0 && w > (float)max) w = (float)max;
    gfx_text((float)x - w / 2, y, size, c, max, s);
}
int gfx_wrap(int x, int y, int w, int size, uint32_t c, const char *s) {
    int at = y, step = size * 3 / 2;
    while (*s) {
        const char *end = s, *p = s;
        while (*p && *p != '\n') {
            const char *word = p;
            while (*word == ' ') word++;
            while (*word && *word != ' ' && *word != '\n') word++;
            if (end != s && width_n(s, word, size) > (float)w) break;
            end = p = word;
            while (*p == ' ') p++;
            if (*p == '\n') break;
        }
        if (width_n(s, end, size) > (float)w) { // one long word
            const char *q = s;
            while (q < end) { const char *n = q; next(&n); if (n > end || width_n(s, n, size) > (float)w) break; q = n; }
            if (q > s) end = q;
        }
        draw_n((float)x, at + step / 2, size, c, s, end);
        at += step;
        s = end;
        while (*s == ' ') s++;
        if (*s == '\n') s++;
    }
    return at - y;
}
