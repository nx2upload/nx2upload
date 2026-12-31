// The app on Android. The same core as on a computer runs in Node inside the app, and the same window runs in a
// WebView. Between them is a small web server that only this phone can reach, and that answers only to a key which
// the app makes at each start (android/java).
import { randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, extname, join } from "node:path";
import { Readable } from "node:stream";
import { errorOf, log, logTo } from "../core/log.js";
import { type AppState, createApi } from "../desktop/api.js";
import { answerCall } from "../desktop/calls.js";
import { CLIP_SCHEME } from "../desktop/clips.js";
import { androidCable } from "./cable.js";

/** app: the unpacked files of the app. data: its own folder. storage: the phone's storage that the user sees. */
interface Start { app: string; data: string; storage: string; key: string; port: string; system: string }
const at = JSON.parse(process.argv[2]) as Start;
const helperDir = join(at.app, "plugin"), ui = join(at.app, "ui"), downloads = join(at.storage, "Download");
const version = readFileSync(join(helperDir, "VERSION"), "utf8").trim(), logDir = join(at.data, "logs");
logTo(logDir);
log("---- app starts", { version, system: at.system, arch: process.arch, node: process.versions.node });
process.on("uncaughtException", (e) => log("UNCAUGHT", errorOf(e)));
process.on("unhandledRejection", (e) => log("UNHANDLED", errorOf(e)));

// ---- the page ----
const pages = new Set<ServerResponse>();
const tell = (event: string, v: unknown): void => { const t = `event: ${event}\ndata: ${JSON.stringify(v)}\n\n`; for (const p of pages) p.write(t); };
/** What only Android can do. The page hands it to the app, which answers when the user is done. */
const asked = new Map<string, (v: unknown) => void>();
const ask = (op: string, arg: string): Promise<unknown> => new Promise((done, fail) => {
  if (!pages.size) { fail(new Error("The app is not open.")); return; }
  const id = randomUUID();
  asked.set(id, done);
  tell("ask", { id, op, arg });
});
let working = false;
function show(s: AppState): void {
  tell("state", s);
  const now = !!s.task || !!s.kaihenJob || !!s.modJob || s.jobs.some((j) => ["active", "verifying"].includes(j.state));
  if (now === working) return;
  working = now;
  tell("ask", { id: "", op: "working", arg: String(now) }); // Android would stop the app in the background
}

const core = createApi({
  dataDir: at.data, downloads, documents: join(at.storage, "Documents"), home: join(at.storage, "Documents"), version, logDir, helperDir, shell: null,
  cable: () => androidCable(join(at.data, "usb.sock")),
  copy: { kind: "apk", dir: join(at.data, "update") },
  installApk: async (file) => { const r = await ask("install", file); if (typeof r === "string") throw new Error(r); return r === true; },
  quit: () => { void ask("quit", ""); },
  saveAs: async (name) => { // there is no dialog: a new name next to what is there
    const end = extname(name), stem = basename(name, end);
    await mkdir(downloads, { recursive: true });
    for (let n = 1; ; n++) { const p = join(downloads, n === 1 ? stem + end : `${stem} (${n})${end}`); if (!existsSync(p)) return p; }
  },
  pick: async (kind) => { const r = await ask("pick", kind); if (typeof r === "string") throw new Error(r); return Array.isArray(r) ? r.filter((p): p is string => typeof p === "string" && p.startsWith("/")) : []; },
  openLink: async (url) => { await ask("link", url); },
  openPath: async (p) => { throw new Error(`Open this folder in your phone's file app: ${p.replace(at.storage, "Internal storage")}`); },
}, show);

// ---- the server ----
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png" };
const key = Buffer.from(at.key);
const FILES = new Set(["index.html", "app.js", "bridge.js", "style.css", "icon.png"]);
let host = "";
function allowed(q: IncomingMessage): boolean {
  const k = Buffer.from(/(?:^|; )nx2key=([^;]*)/.exec(q.headers.cookie ?? "")?.[1] ?? "");
  return q.headers.host === host && k.length === key.length && timingSafeEqual(k, key) && (q.method === "GET" || q.headers.origin === `http://${host}`);
}
async function body(q: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const b of q) { n += (b as Buffer).length; if (n > 64 * 1024 * 1024) throw new Error("too much at once"); parts.push(b as Buffer); }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
async function serve(q: IncomingMessage, r: ServerResponse): Promise<void> {
  if (!allowed(q)) { r.writeHead(403).end(); return; }
  const path = new URL(q.url ?? "/", `http://${host}`).pathname;
  if (q.method === "POST" && path === "/call") {
    const [m, a] = (await body(q)) as [unknown, unknown];
    // undefined does not exist in JSON
    const text = JSON.stringify(await answerCall(core.api, m, Array.isArray(a) ? a.map((x: unknown) => ((x as { nx2none?: number } | null)?.nx2none ? undefined : x)) : a)).replaceAll(`"${CLIP_SCHEME}://clip/`, '"/clip/');
    r.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(text);
  } else if (q.method === "POST" && path === "/told") {
    const { id, value } = (await body(q)) as { id: string; value: unknown };
    asked.get(id)?.(value);
    asked.delete(id);
    r.writeHead(204).end();
  } else if (q.method === "GET" && path === "/state") {
    r.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    r.write(":\n\n");
    pages.add(r);
    if (working) tell("ask", { id: "", op: "working", arg: "true" });
    q.on("close", () => { pages.delete(r); });
  } else if (q.method === "GET" && path.startsWith("/clip/")) {
    const a = core.clip(`${CLIP_SCHEME}://clip${path.slice(5)}`, q.headers.range ?? null);
    r.writeHead(a.status, Object.fromEntries(a.headers));
    if (!a.body) { r.end(); return; }
    const s = Readable.fromWeb(a.body as import("node:stream/web").ReadableStream);
    s.on("error", () => r.destroy());
    r.on("close", () => s.destroy());
    s.pipe(r);
  } else if (q.method === "GET") {
    const f = path === "/" ? "index.html" : path.slice(1);
    if (!FILES.has(f)) { r.writeHead(404).end(); return; }
    r.writeHead(200, { "content-type": TYPES[extname(f)], "cache-control": "no-store" }).end(await readFile(join(ui, f)));
  } else r.writeHead(405).end();
}
const server = createServer((q, r) => { serve(q, r).catch((e: Error) => { log("page request failed", { path: q.url, ...errorOf(e) }); if (!r.headersSent) r.writeHead(500); r.end(); }); });
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address() as AddressInfo;
  host = `127.0.0.1:${port}`;
  writeFileSync(at.port + ".new", String(port));
  renameSync(at.port + ".new", at.port); // the app waits for this file
  void core.moveFolders();
});
setInterval(() => { if (core.canPoll()) { void core.refresh(); core.poll(); } }, 15_000);
core.startUsb();
core.watchUpdates();
