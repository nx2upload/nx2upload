// Setting a console up from one file: NetLoader, and Companion installing what it carries. And an FTP
// server that takes few connections and drops them. npm run test:setup, after "make -C plugin host"
// and "npm run build". FONT: any .ttf file.
import { tidy } from "./tidy.mjs";
import crypto from "node:crypto"; import dgram from "node:dgram"; import fs from "node:fs"; import net from "node:net"; import os from "node:os"; import path from "node:path";
import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url"; import { deflateRawSync, inflateSync } from "node:zlib";
import { findNetLoaders, sendByNetLoader } from "../dist/transport/netloader.js"; import { FtpTransport } from "../dist/transport/ftp.js";
import { Nx2dClient } from "../dist/transport/frame.js"; import { CardTransport } from "../dist/transport/card.js"; import { helperState, restorePlugin } from "../dist/core/plugins.js"; import { Homebrew } from "../dist/core/homebrew.js"; import { GitHub } from "../dist/core/github.js"; import { pictureInside, projectPicture } from "../dist/core/inside.js"; import * as backup from "../dist/core/backup.js"; import { TransferQueue } from "../dist/core/queue.js";
const D = fileURLToPath(new URL("../", import.meta.url)), V = fs.readFileSync(D + "plugin/VERSION", "utf8").trim();
process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "nx2setup-")));
tidy(process.cwd());
let bad = 0;
const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, x); if (!c) bad++; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex"), HP = 28731;

// ---- a project as a store source: no catalog in it, and a README without links ----
{ const web = { "https://api.github.com/repos/some/tool/git/trees/HEAD?recursive=1": JSON.stringify({ tree: [{ path: "README.md", type: "blob", size: 9 }] }), "https://raw.githubusercontent.com/some/tool/HEAD/README.md": "# A tool\n",
    "https://api.github.com/repos/some/tool/releases?per_page=1": JSON.stringify([{ tag_name: "v1", html_url: "https://github.com/some/tool/releases/tag/v1", assets: [{ name: "tool.zip", browser_download_url: "https://github.com/some/tool/releases/download/v1/tool.zip" }] }]) };
  const store = new Homebrew({ dataDir: process.cwd(), changed() {}, queue: { jobs: [], on() {} }, fetch: async (u) => new Response(web[u] ?? "", { status: web[u] ? 200 : 404 }) }, async () => { throw new Error("no console"); });
  for (const s of store.sources()) store.conf.disabled.push(s.id);
  const r = await store.addSource("https://github.com/some/tool").catch((e) => ({ error: e.message })); ok("a project whose README has no links can be a source", r.count === 1 && r.name === "some/tool", JSON.stringify(r)); }

// ---- a catalog that is behind its project ----
// Apps that were on the card before: Companion hears of those that are surely one of the store's.
{ const R = `${process.cwd()}/linkcard`, file = (n) => { fs.mkdirSync(`${R}/switch/${n}`, { recursive: true }); fs.writeFileSync(`${R}/switch/${n}/${n}.nro`, n); return `/switch/${n}/${n}.nro`; }, t = new CardTransport(R); fs.mkdirSync(R + "/kaihen/bin", { recursive: true }); await t.connect?.();
  const store = new Homebrew({ dataDir: process.cwd(), changed() {}, news() {}, meta: async () => ({ title: "x", version: "1.0", switch2: true }), queue: { jobs: [], on() {} }, fetch: async () => new Response("", { status: 404 }) }, async () => t);
  const app = (n) => ({ key: `github.com/a/${n}#${n}`, title: n, version: "2.0", kind: "nro", target: `/switch/${n}/${n}.nro`, source: "s", sha256: "", exeSize: 0 }); store.apps = ["sure", "maybe", "old"].map((n) => ({ key: `github.com/a/${n}`, packages: [app(n)] }));
  const on = (n, state, more = {}) => ({ key: `github.com/a/${n}#${n}`, path: file(n), state, tracked: false, plugin: false, switch2: true, manual: false, ...more }), l = [on("sure", "update"), on("maybe", "likely"), on("old", "update", { switch2: false })];
  await store.linkSure(t, l); const r = JSON.parse(fs.readFileSync(R + "/switch/nx2upload/data/installed.json", "utf8")).apps;
  ok("an app that was there before is noted for Companion, a guess is not", Object.keys(r).join() === "github.com/a/sure#sure" && r["github.com/a/sure#sure"].version === "1.0" && r["github.com/a/sure#sure"].exe === "/switch/sure/sure.nro" && l[0].tracked && !l[1].tracked, JSON.stringify(r)); }
// Companion's Store: the list on the card, and what the user chose there.
{ const R = `${process.cwd()}/storecard`, t = new CardTransport(R); fs.mkdirSync(R + "/kaihen/bin", { recursive: true }); fs.mkdirSync(R + "/switch/nx2upload/data", { recursive: true }); await t.connect?.(); const dir = fs.mkdtempSync(path.join(process.cwd(), "shop-")), jpg = Buffer.from("small picture"), noted = [];
  const store = new Homebrew({ dataDir: dir, changed() {}, news() {}, thumb: () => jpg, log: (w, x) => noted.push(x.key), queue: { jobs: [], on() {} }, fetch: async (u) => new Response(u.endsWith("a.jpg") ? "big picture" : "", { status: u.endsWith("a.jpg") ? 200 : 404 }) }, async () => t);
  const app = (n, more = {}) => ({ key: `github.com/a/${n}#${n}`, title: n, version: "2.0", kind: "nro", url: `https://github.com/a/${n}/releases/download/2/${n}.nro`, target: `/switch/${n}/${n}.nro`, source: "s", sha256: "b".repeat(64), size: 9, ...more });
  store.load = async () => {}; store.apps = [["one", {}], ["packed", { kind: "zip", target: "/switch/packed", member: "x/run.nro" }], ["plug", { kind: "plugin" }], ["manual", {}]].map(([n, m]) => ({ key: `github.com/a/${n}`, title: n, author: "a", description: 'é "x"', category: "Tools", stars: 7, icon: n === "one" ? "https://x.test/a.jpg" : null, blocked: n === "manual" ? "by hand" : null, packages: [app(n, m)] }));
  await store.toCard("h", async () => t); const F = R + "/switch/nx2upload/data/store.json", j = JSON.parse(fs.readFileSync(F, "utf8")), at = fs.statSync(F).mtimeMs;
  ok("the list for Companion's Store", j.apps.map((a) => a.title).join() === "one,packed" && j.no.join() === "github.com/a/manual" && j.apps[0].sha256 && !j.apps[1].url && j.apps[1].target === "/switch/packed/run.nro" && j.apps[0].icon === jpg.toString("base64"), JSON.stringify(j));
  ok("with its stars", j.apps.every((a) => a.stars === 7), JSON.stringify(j));
  await store.toCard("h", async () => t); ok("is written only when it changed", fs.statSync(F).mtimeMs === at);
  const W = R + "/switch/nx2upload/data/wanted.txt", got = []; store.install = async (k) => { got.push(k); if (/packed/.test(k)) throw new Error("no"); }; fs.writeFileSync(W, "github.com/a/one#one\ngithub.com/a/packed#packed\ngithub.com/a/plug#plug\nrubbish\n");
  ok("what was chosen on the console is installed once, and never a plugin", await store.wanted("h", t) === 1 && got.join() === "github.com/a/one#one,github.com/a/packed#packed" && !fs.existsSync(W) && noted.length === 3 && await store.wanted("h", t) === 0, JSON.stringify([got, noted])); }
// The picture of an app that no catalog has one for: from a part of the program on the server.
{ const pic = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(3000, 7)]), code = Buffer.alloc(200_000, 1), nro = (p) => { const h = Buffer.from(code), a = Buffer.alloc(0x38); h.write("NRO0", 0x10); h.writeUInt32LE(h.length, 0x18); a.write("ASET"); a.writeBigUInt64LE(0x38n, 8); a.writeBigUInt64LE(BigInt(p.length), 16); return Buffer.concat([h, a, p, Buffer.alloc(500_000, 3)]); };
  const zip = (name, b, method) => { const d = method ? deflateRawSync(b) : b, n = Buffer.from(name), l = Buffer.alloc(30), c = Buffer.alloc(46), e = Buffer.alloc(22); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(method, 8); l.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(b.length, 24); c.writeUInt16LE(n.length, 28); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + n.length, 12); e.writeUInt32LE(30 + n.length + d.length, 16); return Buffer.concat([l, n, d, c, n, e]); };
  let sent = 0; const from = (b, partial = true) => async (u, o) => { const [, x, y] = /bytes=(\d+)-(\d+)/.exec(o.headers.range).map(Number), p = b.subarray(x, y + 1); sent += p.length; return partial ? new Response(p, { status: 206, headers: { "content-range": `bytes ${x}-${x + p.length - 1}/${b.length}` } }) : new Response(b, { status: 200 }); }, is = async (b, m) => { const r = await pictureInside("https://x.test/a", m, from(b)); return r === null ? "none" : r.equals(pic) ? "yes" : "other"; };
  const plain = await is(nro(pic), null), read = sent, all = [plain, await is(zip("switch/a.nro", nro(pic), 0), "switch/a.nro"), await is(zip("switch/a.nro", nro(pic), 8), "switch/a.nro"), await is(zip("switch/a.nro", nro(pic), 8), "b.nro"), await is(nro(Buffer.alloc(0)), null), await is(Buffer.alloc(5000), null), await is(Buffer.alloc(5000), "a.nro")].join();
  ok("the picture inside a program on a server", all === "yes,yes,yes,none,none,none,none" && read < 120_000, `${all} ${read}`); ok("a server that sends whole files is not used", await pictureInside("https://x.test/a", null, from(nro(pic), false)).then(() => false, () => true)); }
{ const of = (...l) => projectPicture(l.map(([path, size = 9000]) => ({ path, size }))), got = [of(["icon.png"], ["docs/icon.jpg"]), of(["vita3k/switch2/icon.jpg"], ["switch-launcher/icon.jpg"], ["icon0.png"]), of(["platform/desktop/icon.png"], ["platform/switch/icon.jpg"]), of(["res/a/icon.png", 377], ["a/b/c/icon.png"], ["bootlogo.jpg"])].join(); ok("the picture in a project", got === "icon.png,switch-launcher/icon.jpg,platform/switch/icon.jpg,", got); }
// Pictures of the Store are kept small on this computer.
{ const dir = fs.mkdtempSync(path.join(process.cwd(), "pictures-")), J = (n) => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(n, 7)]), U = "https://x.test/a.jpg"; let up = true, asked = 0;
  const open = () => { const s = new Homebrew({ dataDir: dir, changed() {}, news() {}, small: (b) => (b.length > 500 ? J(100) : b), queue: { jobs: [], on() {} }, fetch: async () => { asked++; return new Response(up ? J(90_000) : "", { status: up ? 200 : 404 }); } }, async () => { throw new Error("no console"); }); s.apps = [{ key: "k", icon: U, packages: [] }]; return s; }, len = async () => { const p = await open().icon("k"); return p ? Buffer.from(p.split(",")[1], "base64").length : 0; };
  const one = await len(), two = await len(), I = dir + "/icons", f = `${I}/${fs.readdirSync(I)[0]}`; ok("a picture is fetched once and kept small", one === 102 && two === 102 && asked === 1 && fs.statSync(f).size === 102 && fs.readdirSync(I).length === 1, [one, two, asked]);
  fs.writeFileSync(f, J(90_000)); ok("one that was kept whole gets small", await len() === 102 && asked === 1 && fs.statSync(f).size === 102); const old = new Date(Date.now() - 40 * 86_400_000); up = false; fs.utimesSync(f, old, old); ok("after a month it is asked for again, and stays when there is no answer", await len() === 102 && asked === 2, asked); }
// A whole SD card is not an app, also when it is all that a project publishes for Switch 2.
{ const K = "github.com/a/overlay", as = (n) => ({ url: `https://${K}/releases/download/1/${n}`, name: n, sha256: null, size: 5, downloads: 9 }), of = async (...names) => (await new GitHub({ load: () => ({ [K]: { stars: 1, starsAt: 1, downloads: 9, downloadsAt: 1, tag: "1", published: 1, assets: names.map(as), description: "for Switch 2", gone: false, now: null, history: [] } }), save() {} }, fetch).offers({ source: "x", repo: K, link: "https://" + K, title: "", description: "" }, async () => true)).map((o) => o.url.split("/").pop()).join();
  const got = [await of("sdout.zip", "sdout-ounce.zip"), await of("sdout.zip", "overlay-switch2.zip"), await of("sdoutlet.zip")]; ok("whole SD cards are not in the Store", got.join("|") === "|overlay-switch2.zip|sdoutlet.zip", got.join("|")); }
{ // a short interruption is not a missing record: Home would offer an update that is not needed
  const { helperState } = await import(D + "dist/core/plugins.js"), rec = Buffer.from(JSON.stringify({ version: "0.1.2", sha256: "0".repeat(64), size: 7 })), reads = [];
  const t = { alive: true, stat: async (p) => p.endsWith("/nx2upload.nso") ? { type: 1, size: 7 } : p.endsWith("/helper.json") ? { type: 1, size: rec.length } : { type: 0, size: 0 }, readRange: async (p) => { reads.push(p); if (reads.length === 1) throw new Error("interrupted"); return rec; } };
  const r = await helperState(t, null).catch((e) => e); ok("the record of the helper is read once more after an interruption", r.installed?.version === "0.1.2" && reads.length === 2, JSON.stringify([r, reads, String(r)])); }
{ // a project that only has whole SD cards: one entry that leads to its page. Two versions of one file: the newer one
  const { parseCatalog, mergeOffers } = await import(new URL("../dist/core/catalog.js", import.meta.url));
  const of = (t) => mergeOffers([parseCatalog("s", t).offers], new Map(), (r) => r), at = "https://github.com/some/overlay/releases/latest/download/";
  const [c, ...more] = of(`Quick: get [\`sdout.zip\`](${at}sdout.zip) for the old one\n2. Get [\`sdout-ounce.zip\`](${at}sdout-ounce.zip) for the new one`);
  ok("whole SD cards of a list are one entry without an install", !more.length && c.packages.length === 1 && /sdout-ounce/.test(c.packages[0].url) && /whole SD card/.test(c.blocked) && c.title === "overlay" && /^Get /.test(c.description), JSON.stringify(c));
  const [d] = of(`[card](${at}sdout.zip)\n[app](${at}tool.nro)`); ok("beside an app they are left out", d.packages.length === 1 && d.packages[0].kind === "nro" && !d.blocked, JSON.stringify(d));
  const v = (n) => ({ name: "x" + n, title: n === "0.8.2" ? "Flow" : "flow game", version: n, url: "https://github.com/some/flow", download_url: `https://github.com/some/flow/releases/download/v${n}/flow-${n}.zip` }), [f] = of(JSON.stringify({ packages: [v("0.4.0"), v("0.8.2")] }));
  ok("two versions of one file are one app, the newer", f.packages.length === 1 && f.packages[0].version === "0.8.2", JSON.stringify(f.packages));
  const [g] = of(JSON.stringify({ packages: [{ ...v("1.0.0"), download_url: "https://github.com/some/flow/releases/download/v1/a.nro" }, { ...v("1.0.1"), title: "Other", download_url: "https://github.com/some/flow/releases/download/v1/b.nro" }] })); ok("two different programs stay two", g.packages.length === 2, JSON.stringify(g.packages)); }
{ // nx2upload Companion is in the Store too: it counts as installed, and only Home changes it
  const at = "/switch/nx2upload/nx2upload.nro", key = "github.com/nx2upload/nx2upload#nx2upload", pack = { key, title: "nx2upload Companion", version: "9.9.9", kind: "nro", target: at, source: "s", sources: ["s"], sha256: "a", size: 5, url: "https://github.com/nx2upload/nx2upload" };
  const t = { alive: true, list: async () => [], stat: async (p) => p === at && there ? { type: 1, size: 7 } : { type: 0, size: 0 }, readRange: async () => Buffer.alloc(0) }; let there = true;
  const store = new Homebrew({ dataDir: process.cwd(), changed() {}, news() {}, meta: async () => ({ title: "nx2upload Companion", version: "0.1.6", switch2: true }), queue: { jobs: [], on() {} }, fetch: async () => new Response("", { status: 404 }) }, async () => t);
  store.apps = [{ key: "github.com/nx2upload/nx2upload", packages: [pack] }];
  const [a, ...more] = await store.present(t); ok("Companion counts as installed, and has no update of the Store", a?.key === key && a.own && a.version === "0.1.6" && a.state === "current" && !more.length, JSON.stringify([a, more]));
  there = false; ok("and not when it is not there", !(await store.present(t)).length); }
{ const dir = fs.mkdtempSync(path.join(process.cwd(), "behind-")), at = "https://github.com/some/app/releases", file = (v) => `${at}/download/${v}/app-${v}.zip`, asked = [], hash = "a".repeat(64);
  const list = JSON.stringify([{ tag_name: "1.10.0", published_at: "2026-01-02T00:00:00Z", body: "- New", assets: [{ name: "app-1.10.0.zip", browser_download_url: file("1.10.0"), size: 5, digest: `sha256:${hash}` }] }]);
  const store = new Homebrew({ dataDir: dir, changed() {}, news() {}, queue: { jobs: [], on() {} }, fetch: async (u) => { asked.push(u); if (u === at + "/latest") { const r = new Response(""); Object.defineProperty(r, "url", { value: at + "/tag/1.10.0" }); return r; } return new Response(u.startsWith("https://api.github.com/repos/some/app/releases") ? list : "", { status: u.startsWith("https://api.") ? 200 : 404 }); } }, async () => { throw new Error("no console"); });
  const o = { source: "x", id: "app", title: "App", author: "", description: "", category: "Other", version: "1.9.0", repo: "github.com/some/app", link: at, kind: "zip", url: file("1.9.0"), sha256: "b".repeat(64), size: 4, member: "switch/app.nro", memberSha: "c".repeat(64), roots: [], target: "/switch/app", exeSize: null, icon: null, published: null, stars: null, downloads: null };
  store.lists = [[o]]; ok("a new release is noticed", await store.github.newer([o.repo]) && !(await store.github.newer([o.repo])) && asked.length === 2, asked.join()); await store.build(); const p = store.apps[0].packages[0];
  ok("and offered, with its checksum", p.version === "1.10.0" && p.url === file("1.10.0") && p.sha256 === hash && p.memberSha === null, JSON.stringify(p));
  const said = await store.releaseNotes(o.repo, "1.9.0"); ok("with what is new in it", said.length === 1 && said[0].tag === "1.10.0" && said[0].notes === "- New" && asked.length === 2, JSON.stringify(said));
  store.lists = [[{ ...o, member: "app-1.9.0/app.nro" }]]; await store.build(); ok("not when its place in the archive changes", store.apps[0].packages[0].version === "1.9.0"); }

// ---- one folder on this computer ----
{ const { oneFolder, movedPath, folderOf, inFolder } = await import("../dist/core/folder.js"), { isClosed, isPrivate } = await import("../dist/core/files.js");
  const at = (n) => { const home = `${process.cwd()}/${n}`; fs.mkdirSync(home + "/Documents", { recursive: true }); fs.mkdirSync(home + "/Downloads", { recursive: true }); return { home, downloads: home + "/Downloads", documents: home + "/Documents" }; }, w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); }, r = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };
  const a = at("pc"), D1 = a.downloads + "/nx2upload", B1 = a.documents + "/nx2upload backups", N = a.home + "/nx2upload"; w(D1 + "/Captures/1.jpg", "c"); w(B1 + "/Game saves/g/1.zip", "s"); w(a.documents + "/mine.txt", "m");
  const x = await oneFolder({ downloadDir: D1, backupDir: B1 }, a); ok("both folders are in one now", x.downloadDir === N + "/Downloads" && x.backupDir === N + "/Backups" && r(N + "/Downloads/Captures/1.jpg") === "c" && r(N + "/Backups/Game saves/g/1.zip") === "s" && !fs.existsSync(D1) && !fs.existsSync(B1) && r(a.documents + "/mine.txt") === "m");
  ok("noted paths follow, others do not", movedPath(D1 + "/Captures/1.jpg", x.moved) === N + "/Downloads/Captures/1.jpg" && movedPath(a.documents + "/mine.txt", x.moved) === a.documents + "/mine.txt" && folderOf(x) === N);
  w(D1 + "/Captures/1.jpg", "other"); w(D1 + "/Captures/2.jpg", "2"); await oneFolder(x, a); await oneFolder({}, a); ok("an older version's folder comes in too, and nothing is replaced", r(N + "/Downloads/Captures/1.jpg") === "c" && r(N + "/Downloads/Captures/2.jpg") === "2" && r(D1 + "/Captures/1.jpg") === "other");
  const b = at("own"); w(b.home + "/disk/a", "a"); w(b.documents + "/nx2upload backups/b", "b"); const y = await oneFolder({ downloadDir: b.home + "/disk", backupDir: b.documents + "/nx2upload backups" }, b); ok("a folder that the user chose stays", y.downloadDir === b.home + "/disk" && r(b.home + "/disk/a") === "a" && r(b.home + "/nx2upload/Backups/b") === "b" && folderOf(y) === null);
  const c = at("shut"); w(c.downloads + "/nx2upload/a", "a"); fs.writeFileSync(c.home + "/nx2upload", "a file"); const z = await oneFolder({}, c); ok("one that cannot be moved is used where it is", z.downloadDir === c.downloads + "/nx2upload" && r(z.downloadDir + "/a") === "a" && z.failed.length === 1, JSON.stringify(z));
  ok("a new computer", JSON.stringify(inFolder(at("fresh").home + "/nx2upload")) === JSON.stringify((({ downloadDir, backupDir }) => ({ downloadDir, backupDir }))(await oneFolder({}, at("fresh")))));
  ok("the app's keys stay closed, in the old folder and the new one", ["/config/nx2upload/token", "/switch/nx2upload/data/token", "/Switch/NX2upload/data/ssh_host_key"].every((p) => isPrivate(p) && isClosed(p)) && isClosed("/switch/nx2upload/data/fast") && isClosed("/switch/nx2upload/data") && isClosed("/switch/prod.keys") && !isClosed("/switch/nx2upload/logs/a.txt") && !isClosed("/switch/a.nro")); }

// ---- backups: one thing, one version ----
{ const B = process.cwd() + "/backups", K = process.cwd() + "/bcard", put = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); }, read = (p) => { try { return fs.readFileSync(K + p, "utf8"); } catch { return null; } };
  const card = new CardTransport(K), queue = new TransferQueue({ transport: async () => card, settings: () => ({ retries: 0, ftpReadBack: false }) }), wait = async (f) => { for (let i = 0; i < 100; i++) { if (await f()) return true; await sleep(50); } return false; };
  const idle = () => wait(async () => { if (queue.jobs.some((j) => !["done", "skipped", "failed"].includes(j.state))) return false; await sleep(150); return !queue.jobs.some((j) => !["done", "skipped", "failed"].includes(j.state)); });
  put(K + "/config/sphaira/a.ini", "one"); put(K + "/config/other/b.ini", "other one"); put(K + "/switch/nx2upload/data/helper.json", "{}"); put(K + "/kaihen/config/save.zip", "save one");
  await backup.startBackup(queue, card, "x", B, ["config", "kaihen"], new Date(2026, 0, 1)); await idle(); put(K + "/config/sphaira/a.ini", "two!"); put(K + "/config/other/b.ini", "other two"); await backup.startBackup(queue, card, "x", B, ["config"], new Date(2026, 0, 2)); await idle();
  put(B + "/Game saves/A Game [0100000000010000]/2026-01-01 10.00.00 Ann.zip", "z"); put(B + "/Game saves/A Game [0100000000010000]/2026-01-02 10.00.00 Ann 2.zip", "z"); put(B + "/Game saves/A Game [0100000000010000]/2026-01-02 10.00.00 shared.zip", "z");
  const list = await backup.listItems(B), it = (k) => list.find((i) => i.key === k); ok("each thing is listed, with its versions", list.map((i) => `${i.key}=${i.versions.length}`).sort().join() === "config:/config/other=2,config:/config/sphaira=2,kaihen:/kaihen/config/save.zip=1,save:0100000000010000:ann=2,save:0100000000010000:shared=1", list.map((i) => `${i.key}=${i.versions.length}`).join());
  put(K + "/config/sphaira/a.ini", "three"); put(K + "/config/sphaira/new.ini", "mine"); const s = it("config:/config/sphaira"); let why = ""; await backup.restoreItem(queue, card, "x", B, s, s.versions[1].id, (w) => { why = w; }); ok("the older version comes back", await wait(() => read("/config/sphaira/a.ini") === "one"), why); await idle();
  ok("nothing else changes", read("/config/other/b.ini") === "other two" && read("/config/sphaira/new.ini") === "mine"); const after = (await backup.listItems(B)).find((i) => i.key === s.key); ok("what it replaced is a version now", after.versions.length === 3 && fs.readFileSync(`${B}/${after.versions[0].id}/sd/config/sphaira/a.ini`, "utf8") === "three");
  // the present files cannot be copied: nothing is replaced
  const get = card.get; card.get = async () => { throw new Error("broken"); }; await backup.restoreItem(queue, card, "x", B, s, s.versions[0].id, (w) => { why = w; }); ok("no copy, no restore", await wait(() => !!why) && read("/config/sphaira/a.ini") === "one", why); card.get = get;
  const m = `${B}/${s.versions[0].id}/manifest.json`, j = JSON.parse(fs.readFileSync(m, "utf8")); for (const f of j.files) if (/sphaira/.test(f.remote)) f.local = "../../secret"; fs.writeFileSync(m, JSON.stringify(j)); ok("a list that points outside its folder is refused", await backup.restoreItem(queue, card, "x", B, s, s.versions[0].id, () => {}).then(() => false, (e) => /damaged/.test(e.message)));
  // a plugin: with its settings, and the present one is kept
  const nso = Buffer.alloc(0x200); nso.write("NSO0"); put(B + "/Plugins/tool 2026-01-01-10-00-00-000Z/tool/tool.nso", nso); put(B + "/Plugins/tool 2026-01-01-10-00-00-000Z/tool/toolbox.json", "{\"old\":1}"); put(K + "/kaihen/plugins/tool/tool.nso", "now"); put(K + "/kaihen/plugins/tool/toolbox.json", "{}");
  { const { listPlugins, setPlugin, carryStarts } = await import("../dist/core/plugins.js"), Q = K + "/kaihen/plugins/", on = async (n) => (await listPlugins(card)).plugins.find((x) => x.name === n).autoStart, flag = (n) => fs.existsSync(`${Q}${n}/flags/manual.flag`), sys = (version) => put(K + "/kaihen/system.json", JSON.stringify({ version }));
    put(Q + "offold/offold.nso", "x"); put(Q + "offold/toolbox.json", '{"auto_start":false,"load_priority":3}'); put(Q + "onold/onold.nso", "x");
    ok("before 1.0.0 toolbox.json counts", !(await on("offold")) && (await on("onold")));
    const none = await carryStarts(card); ok("before an update the choice is noted in the new way", !none.length && flag("offold") && !flag("onold") && !(await on("offold")), none.join());
    sys("1.0.0"); ok("and holds with 1.0.0", !(await on("offold")) && (await on("onold")));
    await setPlugin(card, "onold", { autoStart: false }); await setPlugin(card, "offold", { autoStart: true }); ok("the switch works with 1.0.0", flag("onold") && !flag("offold") && !(await on("onold")) && (await on("offold")));
    fs.rmSync(Q + "onold/flags/manual.flag"); ok("1.0.0 ignores auto_start", await on("onold")); await carryStarts(card); sys("20261219.1"); ok("and back to an older build", (await on("onold")) && (await on("offold")));
    for (const [v, now] of [["20261219.1", false], ["20270105.1", true], ["1.0.1", true], ["dev", true]]) { sys(v); put(Q + "onold/toolbox.json", '{"auto_start":false}'); ok(`version ${v}`, (await on("onold")) === now); }
    for (const n of ["offold", "onold"]) fs.rmSync(Q + n, { recursive: true }); fs.rmSync(K + "/kaihen/system.json"); }
  { const { slowCrc32 } = await import("../dist/android/zlib.js"), z = await import("node:zlib"), b = (await import("node:crypto")).randomBytes(3e6); let same = slowCrc32("abc") === z.crc32("abc"); for (const [i, n] of [[0, 0], [1, 1], [3, 7], [5, 8], [2, 9], [1, 65537], [0, 3e6]]) same &&= slowCrc32(b.subarray(i, i + n), 12345) === z.crc32(b.subarray(i, i + n), 12345); ok("the phone's checksum is the same", same); const t = Date.now(); for (let i = 0; i < 30; i++) slowCrc32(b); console.log(`   ${Math.round(9e4 / (Date.now() - t))} MB/s here`); }
  { // an update on Android: checked, then handed to Android's installer
    const { Updater } = await import("../dist/core/update.js"), { createHash } = await import("node:crypto"), apk = Buffer.from("the new app"), dir = `${process.cwd()}/apk-update`, name = "nx2upload-9.0.0-android-arm64.apk"; let says = true, given = [], sha = createHash("sha256").update(apk).digest("hex");
    const u = new Updater({ version: "0.0.1", arch: "arm64", copy: { kind: "apk", dir }, shell: null, changed() {}, busy: () => false, quit() {}, installApk: async (f) => { given.push(fs.readFileSync(f, "utf8")); return says; }, fetcher: async (a) => (/api\.github/.test(String(a)) ? Response.json([{ tag_name: "v9.0.0", draft: false, prerelease: false, body: "New", assets: [{ name, size: apk.length, digest: "sha256:" + sha, browser_download_url: "https://github.com/nx2upload/nx2upload/releases/download/v9.0.0/" + name }] }]) : new Response(apk)) });
    await u.check(); ok("Android: a new version is found", u.state.phase === "available" && u.state.byHand === null, JSON.stringify(u.state)); await u.install(); ok("and handed to the installer", given.join() === "the new app" && !fs.existsSync(dir), JSON.stringify(u.state));
    u.state.phase = "available"; says = false; await u.install(); ok("after a no it is still offered", u.state.phase === "available", JSON.stringify(u.state)); sha = "0".repeat(64); await u.check(); given = []; await u.install(); ok("a wrong checksum is never handed over", !given.length && u.state.phase === "failed", JSON.stringify(u.state)); }
  { // what an app brings along outside /switch
    const { bringFiles, takeAway, bringable } = await import("../dist/core/homebrew.js"), so = Buffer.alloc(80); so.writeUInt32BE(0x7f454c46, 0); so[4] = 2; so.writeUInt16LE(183, 18);
    const pack = (files) => { const l = [], c = []; let at = 0; for (const [n, b] of Object.entries(files)) { const name = Buffer.from(n), h = Buffer.alloc(30), d = Buffer.alloc(46); h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(b.length, 18); h.writeUInt32LE(b.length, 22); h.writeUInt16LE(name.length, 26); d.writeUInt32LE(0x02014b50, 0); d.writeUInt32LE(b.length, 20); d.writeUInt32LE(b.length, 24); d.writeUInt16LE(name.length, 28); d.writeUInt32LE(at, 42); l.push(h, name, b); c.push(d, name); at += 30 + name.length + b.length; } const cd = Buffer.concat(c), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(c.length / 2, 8); e.writeUInt16LE(c.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...l, cd, e]); };
    let n = 0; const bring = (files) => { const f = `${process.cwd()}/bring-${++n}.zip`; fs.writeFileSync(f, pack(files)); return bringFiles(card, f, `${process.cwd()}/bring-${n}`); }, isThere = (p) => fs.existsSync(K + p);
    put(K + "/kaihen/bin/hen/main", "hen"); put(K + "/config/tone/a.ini", "mine");
    const got = await bring({ "README.md": Buffer.from("x"), "switch/pad.nro": Buffer.from("x"), "kaihen/plugins/pad.nso": nso, "kaihen/preload/libpad.so": so, "kaihen/bin/hen/main": Buffer.from("evil"), "kaihen/bootstrap.bin": Buffer.from("evil"), "kaihen/plugins/nx2upload.nso": nso, "config/tone/a.ini": Buffer.from("theirs"), "config/tone/b.ini": Buffer.from("b") });
    ok("an app's plugin, library and settings are added", got.join() === "/kaihen/preload/libpad.so,/config/tone/b.ini,/kaihen/plugins/pad/pad.nso" && got.every(isThere), got.join());
    ok("kaiHEN, the helper and files that are there stay as they are", read("/kaihen/bin/hen/main") === "hen" && read("/config/tone/a.ini") === "mine" && !isThere("/kaihen/bootstrap.bin") && !fs.existsSync(K + "/kaihen/plugins/nx2upload.nso") && !bringable("/kaihen/lib/libounce.so.1") && !bringable("/kaihen/plugins/a/../../bin/hen/main"));
    ok("a second time there is nothing to add", await bring({ "kaihen/plugins/pad.nso": nso }).then(() => false, (e) => /nothing to add/.test(e.message)));
    await takeAway(card, got); ok("Undo takes away only these", !got.some(isThere) && !isThere("/kaihen/plugins/pad") && read("/config/tone/a.ini") === "mine");
    ok("a broken library is refused before anything is written", await bring({ "kaihen/plugins/pad.nso": nso, "kaihen/preload/libbad.so": Buffer.from("not a library at all") }).then(() => false, (e) => /not a library/.test(e.message)) && !isThere("/kaihen/plugins/pad/pad.nso"));
    put(K + "/kaihen/plugins/loose.nso", "x"); ok("a plugin that waits beside its folder counts as there", await bring({ "kaihen/plugins/loose.nso": nso }).then(() => false, (e) => /nothing to add/.test(e.message))); fs.rmSync(K + "/kaihen/plugins/loose.nso"); fs.rmSync(K + "/config/tone", { recursive: true }); fs.rmSync(K + "/kaihen/bin", { recursive: true }); }
  const p = (await backup.listItems(B)).find((i) => i.kind === "plugin"); await restorePlugin(card, p.title, `${B}/Plugins/${p.versions[0].id}`, B); ok("a plugin comes back with its settings", fs.readFileSync(K + "/kaihen/plugins/tool/tool.nso").equals(nso) && read("/kaihen/plugins/tool/toolbox.json") === "{\"old\":1}"); ok("and the replaced one is kept", (await backup.listItems(B)).find((i) => i.kind === "plugin").versions.length === 2);
}

// ---- NetLoader ----
const nro = crypto.randomBytes(300_000); nro.write("NRO0", 0x10); nro.writeUInt32LE(200_000, 0x18);
const helper = crypto.randomBytes(90_000), loader = crypto.randomBytes(120_000), token = crypto.randomBytes(32).toString("hex");
fs.writeFileSync("helper.bin", helper); fs.writeFileSync("loader.bin", loader);
const receiver = (answer) => { let got = null; const srv = net.createServer((s) => {
  let b = Buffer.alloc(0), step = 0, name, size, z = []; const i32 = (n) => { const x = Buffer.alloc(4); x.writeInt32LE(n); s.write(x); };
  s.on("error", () => {}); s.on("data", (d) => { b = Buffer.concat([b, d]);
    for (;;) {
      if (step === 0) { if (b.length < 4) return; const n = b.readUInt32LE(0); if (b.length < 8 + n) return; name = b.toString("utf8", 4, 4 + n); size = b.readUInt32LE(4 + n); b = b.subarray(8 + n); i32(answer); if (answer) return s.end(); step = 1; }
      else if (step === 1) { if (b.length < 4) return; const n = b.readUInt32LE(0); if (n > 16384) { got = "chunk too large"; return s.destroy(); } if (b.length < 4 + n) return; z.push(b.subarray(4, 4 + n)); b = b.subarray(4 + n);
        let out; try { out = inflateSync(Buffer.concat(z)); } catch { continue; } if (out.length === size) { got = { name, file: out }; i32(0); step = 2; } }
      else return;
    } }); }); return { srv, get got() { return got; } }; };
const listen = (s, p) => new Promise((r) => s.listen(p, "127.0.0.1", r));
const sent = Buffer.concat([nro, Buffer.from(`NX2UPLOAD-TOKEN:${token}`)]);
{ const u = dgram.createSocket("udp4"); await new Promise((r) => u.bind(28741, "127.0.0.1", r)); u.on("message", (m, r) => { if (String(m) === "nxboot") u.send("bootnx", 28742, r.address); });
  const l = await findNetLoaders(700, ["127.0.0.1"], 28741, 28742); ok("finds an open NetLoader", l.length === 1 && l[0] === "127.0.0.1", l.join()); u.close();
  ok("finds none when none is open", (await findNetLoaders(400, ["127.0.0.1"], 28741, 28742)).length === 0); }
{ const r = receiver(0); await listen(r.srv, 28743); await sendByNetLoader("127.0.0.1", "nx2upload.nro", sent, 28743); ok("sends the file whole", r.got?.name === "nx2upload.nro" && r.got.file.equals(sent)); r.srv.close();
  const f = receiver(-2); await listen(f.srv, 28744); const e = await sendByNetLoader("127.0.0.1", "x.nro", sent, 28744).catch((x) => x.message); ok("says why it was refused", /card is full/.test(e), e); f.srv.close();
  const g = await sendByNetLoader("127.0.0.1", "x.nro", sent, 28745).catch((x) => x.message); ok("says when nothing answers", /does not answer/.test(g), g); }

// ---- Companion installs what it carries ----
const SELF = "/switch/nx2upload.nro", AT = "/switch/nx2upload/nx2upload.nro", NSO = "/kaihen/plugins/nx2upload/nx2upload.nso", TOKEN = "/switch/nx2upload/data/token", STAMP = "/switch/nx2upload/data/helper.json";
const card = (n, file = sent) => { const R = `${process.cwd()}/${n}`; for (const d of ["switch", "kaihen/plugins"]) fs.mkdirSync(`${R}/${d}`, { recursive: true }); fs.writeFileSync(R + SELF, file); return R; };
const there = (p) => fs.existsSync(p), read = (p) => (there(p) ? fs.readFileSync(p) : Buffer.alloc(0));
const put = (p, d) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); };
const run = (R, script, env = {}) => { fs.mkdirSync("out", { recursive: true }); const p = spawn(D + "plugin/build/nx2app-host", [R, process.env.FONT, "out", script], { env: { ...process.env, PORT: String(HP), USB_PORT: String(HP + 1), SELF, PACK_HELPER: "helper.bin", PACK_LOADER: "loader.bin", ...env } });
  p.text = ""; p.stdout.on("data", (d) => (p.text += d)); p.stderr.on("data", (d) => (p.text += d)); p.end = new Promise((r) => p.on("exit", (c) => r(c))); return p; };
const bundle = { version: V, sha256: sha(helper), size: helper.length, app: sha(nro), appSize: nro.length, loader: sha(loader), loaderSize: loader.length };
const state = (R) => helperState(new CardTransport(R), bundle);
const enters = async (t) => { for (let i = 0; i < 20; i++) { const c = new Nx2dClient({ host: "127.0.0.1", port: HP, token: t }); try { await c.connect(); await c.stat("/switch"); return true; } catch { await sleep(150); } finally { await c.close(); } } return false; };
{ const R = card("new"), p = run(R, "..aw" + ".".repeat(60));
  ok("installed, and the computer that sent it gets in", await enters(token)); ok("it ends well", (await p.end) === 0, p.text.slice(-300));
  ok("every file is there", read(R + NSO).equals(helper) && read(R + "/switch/nx2upload/nx2-game.nro").equals(loader) && read(R + AT).equals(nro));
  ok("the token is out of the program, and the sent file is gone", !there(R + SELF) && read(R + TOKEN).toString() === token);
  const h = await state(R); ok("nx2upload sees nothing left to do", h.change === "none" && h.installed?.version === V, JSON.stringify(h));
  ok("no leftovers", !fs.readdirSync(R, { recursive: true }).some((f) => String(f).endsWith(".new"))); }
{ const R = card("later"), p = run(R, "..ra...."); ok("Not now", (await p.end) === 0 && !there(R + NSO) && !there(R + TOKEN), p.text.slice(-300)); }
{ const R = card("plain", nro), p = run(R, "..aw..."); ok("copied by hand: it makes a token of its own", (await p.end) === 0 && /^[0-9a-f]{64}$/.test(read(R + TOKEN).toString()) && read(R + AT).equals(nro) && !there(R + SELF), p.text.slice(-300)); }
{ const R = card("no-hen"); fs.rmSync(R + "/kaihen", { recursive: true }); const p = run(R, "..aw..."); ok("no kaihen folder: nothing is written", (await p.end) === 0 && !there(R + "/kaihen") && there(R + SELF), p.text.slice(-300)); }
{ const R = card("old", nro), other = "b".repeat(64); put(R + NSO, "old"); put(R + TOKEN, other); put(R + STAMP, JSON.stringify({ version: "0.1.0", sha256: sha("old"), size: 3 })); put(R + "/kaihen/plugins/nx2upload/toolbox.json", "{}");
  const p = run(R, "..aw..."); ok("updates an older helper, keeps token and settings", (await p.end) === 0 && read(R + NSO).equals(helper) && read(R + TOKEN).toString() === other && read(R + "/kaihen/plugins/nx2upload/toolbox.json").toString() === "{}", p.text.slice(-300)); }
{ const R = card("moves", nro), was = R + "/config/nx2upload", home = R + "/switch/nx2upload"; put(R + NSO, "old"); put(was + "/token", token); put(was + "/trash/1798534532735-f5854f/0/a.nro", "in the trash"); put(was + "/authorized_keys", "key"); put(R + "/nx2upload-logs/console 1.txt", "log"); put(R + "/the helper's log", "sw2"); put(R + "/config/other/a.ini", "a");
  const p = run(R, "..aw" + ".".repeat(60)); ok("an update from before 0.1.3: the same computer still gets in", await enters(token)); ok("it ends", (await p.end) === 0, p.text.slice(-300));
  ok("every file of this app is in /switch/nx2upload now", !there(was) && !there(R + "/nx2upload-logs") && !there(R + "/the helper's log") && String(read(R + TOKEN)) === token && String(read(home + "/data/trash/1798534532735-f5854f/0/a.nro")) === "in the trash" && String(read(home + "/data/authorized_keys")) === "key" && String(read(home + "/logs/console 1.txt")) === "log" && String(read(home + "/logs/sw2transfer.log")) === "sw2", fs.readdirSync(R, { recursive: true }).join());
  ok("and others keep theirs", String(read(R + "/config/other/a.ini")) === "a"); }
{ const R = card("known"), other = "c".repeat(64); put(R + NSO, helper); put(R + TOKEN, other); put(R + STAMP, JSON.stringify({ version: V, sha256: sha(helper), size: helper.length }));
  const p = run(R, "..a...."); ok("a console that is set up keeps its token", (await p.end) === 0 && read(R + TOKEN).toString() === other && !there(R + SELF) && read(R + AT).equals(nro), p.text.slice(-300)); }
{ const R = card("broken", nro); put(R + AT, nro); fs.rmSync(R + SELF); put(R + NSO, "damaged"); put(R + STAMP, JSON.stringify({ version: V, sha256: sha(helper), size: helper.length }));
  const p = run(R, "waw....", { SELF: AT, PLUGIN_ONCE: "202" }); ok("0x202: installing again repairs it", (await p.end) === 0 && read(R + NSO).equals(helper) && /action nx2upload/.test(p.text), p.text.slice(-300));
  const l = read(R + "/switch/nx2upload/data/app.log").toString(); ok("and the log says at which step", /0x202, while/.test(l)); }

// ---- the token when the helper is installed over FTP ----
{ const { installHelper, cardToken } = await import("../dist/core/plugins.js"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "nx2bundle-")), C = fs.mkdtempSync(path.join(os.tmpdir(), "nx2card-")), card = new CardTransport(C);
  const NSO = path.resolve(import.meta.dirname, "../plugin/nx2upload.nso"); if (!fs.existsSync(NSO)) console.log("no built helper here: skipped"); else {
  for (const f of ["nx2upload.nso", "nx2upload.nro", "toolbox.json", "VERSION"]) fs.copyFileSync(path.join(path.dirname(NSO), f), path.join(dir, f));
  ok("a new card has no token", (await cardToken(card)) === ""); const a = await installHelper(card, dir, null); ok("an install makes one", /^[0-9a-f]{64}$/.test(a) && (await cardToken(card)) === a);
  ok("another device's install keeps it", (await installHelper(card, dir, null, true)) === a && (await cardToken(card)) === a); }
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(C, { recursive: true, force: true }); }

// ---- FTP with room for three connections, that drops one now and then ----
{ let open = 0, most = 0, refused = 0, lists = 0; const body = crypto.randomBytes(400_000);
  const srv = net.createServer((s) => { s.on("error", () => {}); if (open >= 3) { refused++; s.end("421 Too many connections\r\n"); return; } most = Math.max(most, ++open); s.on("close", () => open--);
    let rest = 0, pasv = null; const say = (t) => s.write(t + "\r\n"); say("220 ready");
    s.on("data", async (d) => { for (const line of String(d).split("\r\n").filter(Boolean)) { const [c] = line.split(" ");
      if (c === "USER") say("230 in"); else if (c === "FEAT") say("211-\r\n MLST type;size;\r\n211 end"); else if (c === "REST") { rest = Number(line.slice(5)); say("350 ok"); }
      else if (c === "EPSV") { pasv = net.createServer(); const conn = new Promise((r) => pasv.once("connection", r)); pasv.conn = conn; await listen(pasv, 0); say(`229 (|||${pasv.address().port}|)`); }
      else if (c === "MLSD" || c === "RETR") { if (c === "MLSD" && ++lists % 4 === 0) { pasv.close(); s.destroy(); return; } const x = await pasv.conn; x.on("error", () => {}); say("150 go"); x.end(c === "MLSD" ? "type=file;size=400000; a.bin\r\n" : body.subarray(rest), () => { pasv.close(); if (!s.destroyed) say("226 done"); }); }
      else say("200 ok"); } }); });
  await listen(srv, 28750); const t = new FtpTransport({ host: "127.0.0.1", port: 28750 }); await t.connect();
  let good = 0; for (let i = 0; i < 12; i++) if ((await t.stat("/a.bin")).size === 400000) good++; ok("listings survive dropped connections", good === 12, `${good} of 12`);
  const parts = await Promise.all(Array.from({ length: 40 }, (_, i) => t.readRange("/a.bin", i * 1000, 5000).then((b) => b.equals(body.subarray(i * 1000, i * 1000 + 5000)), () => false)));
  ok("40 partial reads at once", parts.every(Boolean), `${parts.filter(Boolean).length} right, ${most} connections at most, ${refused} refused`); ok("never more than three connections", most <= 3 && refused < 6);
  await t.close(); await sleep(600); ok("closed stays closed", !t.alive && (await t.list("/").then(() => false, () => true)) && !t.alive); srv.close(); }
{ // small pictures of captures
  const { SmallShots } = await import("../dist/core/shots.js"), d = fs.mkdtempSync(path.join(os.tmpdir(), "nx2shots-")), J = (t) => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from(t)]), c = (n, size = 9) => ({ name: `${n}.jpg`, size }), q = new SmallShots(d, (b) => (b[0] === 0xff ? J("small") : null), 2);
  ok("a capture has no small copy at first", (await q.get(c("a"))) === null); await q.put(c("a"), J("whole")); ok("then it is kept", (await q.get(c("a")))?.equals(J("small"))); ok("another size is another picture", (await q.get(c("a", 8))) === null);
  const odd = Buffer.from("odd!"); ok("what is not a picture is not kept", (await q.put(c("odd"), odd)) === odd && (await q.get(c("odd"))) === null);
  await sleep(20); await q.put(c("b"), J("x")); await sleep(20); await q.put(c("c"), J("x")); await sleep(20); await q.get(c("a")); await sleep(50); fs.writeFileSync(d + "/captures/x.part", "x"); await q.tidy(); ok("the one not looked at for longest goes first", fs.readdirSync(d + "/captures").length === 2 && !!(await q.get(c("a"))) && (await q.get(c("b"))) === null);
  await q.drop([c("a")]); ok("deleted with the capture", (await q.get(c("a"))) === null && !!(await q.get(c("c")))); await sleep(50); fs.rmSync(d, { recursive: true, force: true }); }
console.log(bad ? "BAD " + bad : "setup ALL OK"); process.exit(bad ? 1 : 0);
