// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <ctype.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
// ---- JSON: just enough to find a member and to step over a value ----
static inline const char *blank(const char *p) { return p + strspn(p, " \t\r\n"); }
static inline const char *past_text(const char *p) { // p at the opening quote
    for (p++; *p && *p != '"'; p++) if (*p == '\\' && p[1]) p++;
    return *p ? p + 1 : NULL;
}
static inline const char *past(const char *p) { // any value
    int depth = 0;
    do {
        p = blank(p);
        if (*p == '"') { if (!(p = past_text(p))) return NULL; }
        else if (*p == '{' || *p == '[') { depth++; p++; continue; }
        else if (*p == '}' || *p == ']') { depth--; p++; }
        else if (*p == ',' || *p == ':') { if (!depth) return NULL; p++; continue; }
        else { size_t n = strcspn(p, " \t\r\n,:]}\"[{"); if (!n) return NULL; p += n; }
    } while (depth > 0);
    return p;
}
static inline bool text_or_cut(const char *p, char *o, size_t cap, bool cut) { // a string; what is not plain becomes ?
    size_t k = 0;
    if (!p || *p != '"') { o[0] = '\0'; return false; }
    for (p++; *p && *p != '"'; p++) {
        char c = *p;
        if (c == '\\' && p[1]) { c = *++p; if (c == 'u') { c = '?'; for (int i = 0; i < 4 && p[1]; i++) p++; } else if (c == 'n' || c == 't' || c == 'r' || c == 'b' || c == 'f') c = ' '; }
        if (k + 1 >= cap) { if (!cut) { o[0] = '\0'; return false; } while (k && (o[k - 1] & 0xc0) == 0x80) k--; if (k && (o[k - 1] & 0x80)) k--; break; } // a cut never splits a letter
        o[k++] = c;
    }
    o[k] = '\0';
    return true;
}
static inline bool text_of(const char *p, char *o, size_t cap) { return text_or_cut(p, o, cap, false); }
// The next member of an object, or the next item of a list (name NULL). *p starts after the bracket.
static inline const char *member(const char **p, char *name, size_t cap) {
    const char *q = blank(*p);
    if (*q == ',') q = blank(q + 1);
    if (!*q || *q == '}' || *q == ']') return NULL;
    if (name) {
        if (*q != '"') return NULL;
        text_of(q, name, cap);
        if (!(q = past_text(q)) || *(q = blank(q)) != ':') return NULL;
        q = blank(q + 1);
    }
    return (*p = past(q)) ? q : NULL;
}
static inline const char *find(const char *object, const char *want) {
    char name[256];
    const char *p = object && *object == '{' ? object + 1 : NULL, *v;
    while (p && (v = member(&p, name, sizeof name))) if (!strcmp(name, want)) return v;
    return NULL;
}

// ---- versions ----
static inline int digits(const char *v, unsigned long o[4]) { // "v1.12.0-beta" is 1 12 0
    int n = 0;
    v += strcspn(v, "0123456789");
    while (n < 4 && isdigit((unsigned char)*v)) { char *e; o[n++] = strtoul(v, &e, 10); v = *e == '.' ? e + 1 : ""; }
    return n;
}
static inline bool newer(const char *tag, const char *have) {
    unsigned long a[4] = {0}, b[4] = {0};
    if (!digits(tag, a) || !digits(have, b)) return false;
    for (int i = 0; i < 4; i++) if (a[i] != b[i]) return a[i] > b[i];
    return false;
}
