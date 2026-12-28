// What the app calls. Each call gets a fresh instance (src/core/mods.ts), and leaves a JSON
// answer in the output buffer. The work is done by KaiMods' own code in vendor/kaimods.
#include "libc.h"
#include "convert.h"
#include "log.h"
#include "mods.h"
#include "util.h"

#define API(name) __attribute__((export_name(#name)))
#define HOST(name) __attribute__((import_module("sd"), import_name(#name)))
HOST(copy) int host_copy(const char *from, const char *to);
HOST(equal) int host_equal(const char *a, const char *b);
HOST(log) void host_log(const char *line);

// util.c's own versions move every byte through memory. These let the host do it on the card.
bool filesEqual(const char *a, const char *b) { long long x = fileSize(a); return x >= 0 && x == fileSize(b) && host_equal(a, b) == 1; }
bool fileCopyChecked(const char *from, const char *to, CopyProgress progress, void *user, char *error, size_t error_size) {
    long long n = fileSize(from);
    if (n < 0 || !mkdirsFor(to) || host_copy(from, to) < 0) { snprintf(error, error_size, "can't copy %s", pathName(from)); return false; }
    if (progress) progress(n, user);
    return true;
}
void logLine(const char *f, ...) { char line[LOG_LINE_MAX]; va_list ap; va_start(ap, f); vsnprintf(line, sizeof(line), f, ap); va_end(ap); host_log(line); }

static char *g_out; static size_t g_len, g_cap;
static void raw(const char *s, size_t n) {
    if (g_len + n + 1 > g_cap) { g_cap = (g_len + n + 1) * 2; g_out = realloc(g_out, g_cap); if (!g_out) __builtin_trap(); }
    memcpy(g_out + g_len, s, n); g_len += n; g_out[g_len] = '\0';
}
static void lit(const char *s) { raw(s, strlen(s)); }
static void text(const char *s) {
    lit("\"");
    for (; *s; s++) { char u[8]; unsigned char c = (unsigned char)*s; if (c < 32 || c == '"' || c == '\\') { snprintf(u, sizeof(u), "\\u%04x", c); lit(u); } else raw(s, 1); }
    lit("\"");
}
static void key(const char *k) { if (g_len && g_out[g_len - 1] != '{' && g_out[g_len - 1] != '[') lit(","); if (k) { text(k); lit(":"); } }
static void str(const char *k, const char *v) { key(k); text(v); }
static void num(const char *k, long long v) { char b[32]; key(k); snprintf(b, sizeof(b), "%lld", v); lit(b); }
static void flag(const char *k, bool v) { key(k); lit(v ? "true" : "false"); }

API(alloc) char *api_alloc(int n) { return malloc((size_t)n); }
API(out) const char *api_out(void) { return g_out ? g_out : ""; }
API(out_len) int api_out_len(void) { return (int)g_len; }

static void begin(void) { kmSetSdRoot("sdmc:/"); lit("{"); }
static void answer(bool ok, const char *msg) { flag("ok", ok); str("message", msg); lit("}"); }

API(scan) void api_scan(const char *folder) {
    static const char *const states[] = {"off", "on", "partial", "undo"};
    begin();
    ModList l;
    modsScan(folder, &l);
    key("mods"); lit("[");
    for (int i = 0; i < l.count; i++) {
        Mod *m = &l.items[i];
        ModConflicts c;
        memset(&c, 0, sizeof(c));
        if (m->state == MOD_OFF) modFindConflicts(m, &c);
        key(NULL); lit("{");
        str("slug", m->slug); str("name", m->name); str("author", m->author); str("version", m->version); str("gameVersion", m->game_version); str("summary", m->summary);
        str("source", m->source); str("notes", m->notes); str("undoNote", m->undo_note); str("state", states[m->state]);
        num("kinds", m->kinds); num("files", m->files); num("bytes", m->bytes); num("missing", m->missing); num("pending", m->pending); flag("hasUndo", m->has_undo);
        key("conflicts"); lit("[");
        for (int k = 0; k < c.count; k++) { key(NULL); lit("{"); str("slug", c.slugs[k]); str("name", c.names[k]); lit("}"); }
        lit("]"); str("conflictFile", c.example); num("conflictFiles", c.shared_files + c.shared_code); lit("}");
    }
    lit("]");
    Unmanaged u;
    modsFindUnmanaged(folder, &u);
    key("unmanaged"); lit("{"); num("files", u.files); num("bytes", u.bytes); str("example", u.example); lit("}}");
}

API(act) void api_act(const char *folder, const char *slug, int what) {
    static Mod m;
    char dir[KM_PATH_MAX], base[KM_PATH_MAX], msg[600] = "";
    begin();
    if (what == 5) { bool ok = modsAdoptUnmanaged(folder, msg, sizeof(msg)); answer(ok, msg); return; }
    if (what == 6) { modsRecoverTurnOns(); modsRetryRemovals(folder, NULL); answer(true, ""); return; }
    modsLibraryDir(folder, dir, sizeof(dir));
    if (!pathJoin(base, sizeof(base), dir, slug) || !modLoad(folder, base, slug, &m)) { answer(false, "This mod is not on the SD card any more."); return; }
    modRefresh(&m);
    bool ok = what == 1 ? modEnable(&m, NULL, msg, sizeof(msg)) : what == 2 ? modDisable(&m, NULL, msg, sizeof(msg)) : what == 3 ? modFinishUndo(&m, msg, sizeof(msg)) : what == 4 && modDelete(&m, NULL, msg, sizeof(msg));
    answer(ok, msg);
}

static ConvPlan g_plan;
static ConvGame g_game;
static bool analyze(const char *root, const char *folder, const char *version, const char *build) {
    strCopy(g_game.folder, sizeof(g_game.folder), folder); strCopy(g_game.version, sizeof(g_game.version), version); strCopy(g_game.build_id, sizeof(g_game.build_id), build);
    return convAnalyze(root, &g_game, &g_plan);
}
API(analyze) void api_analyze(const char *root, const char *folder, const char *version, const char *build) {
    char why[600] = "", skipped[600] = "";
    begin();
    bool ok = analyze(root, folder, version, build);
    if (ok) { ok = convUsable(&g_plan, why, sizeof(why)); convSkippedText(&g_plan, skipped, sizeof(skipped)); }
    key("options"); lit("[");
    for (int i = 0; i < g_plan.option_count; i++) {
        const ConvOption *o = &g_plan.options[i];
        key(NULL); lit("{"); str("name", o->name); num("files", o->files); num("bytes", o->bytes); num("kinds", o->kinds); str("madeFor", o->version_hint); flag("selected", o->selected);
        key("clashes"); lit("[");
        for (int k = 0; k < g_plan.option_count; k++) if (k != i && convOptionsOverlap(&g_plan, i, k)) num(NULL, k);
        lit("]}");
    }
    lit("]"); str("titleHint", g_plan.title_hint); str("skipped", skipped); answer(ok, why);
}
// chosen: one character for each option, '1' or '0'.
API(build) void api_build(const char *root, const char *folder, const char *version, const char *build, const char *chosen, const char *name, const char *source) {
    char slug[MOD_SLUG_MAX] = "", notes[CONV_NOTES_MAX] = "", msg[600] = "";
    begin();
    bool ok = analyze(root, folder, version, build) && (int)strlen(chosen) == g_plan.option_count;
    if (ok) {
        for (int i = 0; i < g_plan.option_count; i++) g_plan.options[i].selected = chosen[i] == '1';
        ConvInfo info = {name, "", "", "", source, "", NULL, NULL};
        ok = convBuild(root, &g_plan, &g_game, &info, slug, sizeof(slug), notes, sizeof(notes), msg, sizeof(msg));
    } else snprintf(msg, sizeof(msg), "The files changed. Choose them again.");
    str("slug", slug); str("notes", notes); answer(ok, msg);
}
