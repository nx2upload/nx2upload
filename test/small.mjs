// Small updates, with a copy of a built app: node test/small.mjs <nx2upload.app | win-unpacked>, after "npm run build". The app itself is only read.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const D = path.resolve(import.meta.dirname, ".."), from = path.resolve(process.argv[2]), WIN = process.platform === "win32";
const { Updater } = await import(pathToFileURL(D + "/dist/core/update.js").href), { readSmall } = await import(pathToFileURL(D + "/dist/core/small.js").href), { pack } = await import(pathToFileURL(D + "/scripts/small.mjs").href);
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, c ? "" : x); if (!c) bad++; }, sleep = (n) => new Promise((r) => setTimeout(r, n));
const sha = (b) => createHash("sha256").update(b).digest("hex"), ID = "0123456789ab", NEW = "9.9.9";
const T = fs.mkdtempSync(path.join(WIN ? process.env.LOCALAPPDATA : os.tmpdir(), "nx2small-")), src = WIN ? path.join(from, "resources") : path.join(from, "Contents", "Resources");
// The next version: another VERSION, one plugin file more and one less.
const next = path.join(T, "next"); fs.mkdirSync(next); fs.copyFileSync(path.join(src, "app.asar"), path.join(next, "app.asar")); fs.cpSync(path.join(src, "plugin"), path.join(next, "plugin"), { recursive: true });
fs.writeFileSync(path.join(next, "plugin", "VERSION"), NEW + "\n"); fs.writeFileSync(path.join(next, "plugin", "new.txt"), "new"); fs.rmSync(path.join(next, "plugin", "toolbox.json"));
const { data, head } = pack(next, NEW, ID); console.log(`small update: ${(data.length / 1e6).toFixed(1)} MB`);
const refuses = async (n, f) => { try { await f(); ok(n, false, "it was accepted"); } catch (e) { ok(n, /different copy|damaged|ended|Decompression|JSON/i.test(e.message), e.message); } };
await refuses("another version is refused", () => readSmall(data, "9.9.8", ID)); await refuses("other packaging is refused", () => readSmall(data, NEW, "ba9876543210"));
const { brotliCompressSync, brotliDecompressSync } = await import("node:zlib"), raw = brotliDecompressSync(data), again = (h, d = raw.subarray(raw.indexOf(10) + 1)) => brotliCompressSync(Buffer.concat([Buffer.from(JSON.stringify(h) + "\n"), d]), { params: { 1: 1 } });
await refuses("a path outside is refused", () => readSmall(again({ ...head, files: head.files.map((f, i) => (i ? f : { ...f, path: "plugin/../../x" })) }), NEW, ID));
{ const b = Buffer.from(raw); b[b.length - 1] ^= 1; await refuses("a changed byte is refused", () => readSmall(brotliCompressSync(b, { params: { 1: 1 } }), NEW, ID)); }

const make = (n) => { const to = path.join(T, n, WIN ? "app" : "nx2upload.app"); fs.mkdirSync(path.dirname(to)); if (WIN) { fs.cpSync(from, to, { recursive: true }); return path.join(to, "nx2upload.exe"); } execFileSync("/bin/cp", ["-cRp", from, to]); return to; };
const resOf = (t) => (WIN ? path.join(path.dirname(t), "resources") : path.join(t, "Contents", "Resources")), version = (t) => { try { return fs.readFileSync(path.join(resOf(t), "plugin", "VERSION"), "utf8").trim(); } catch { return "none"; } };
const left = (t) => fs.readdirSync(path.dirname(t)).filter((n) => n.startsWith(".nx2upload-update-"));
const OS = WIN ? "win" : "mac", FULL = WIN ? "win-x64-setup.exe" : `mac-${process.arch}.zip`, url = (n) => `https://github.com/nx2upload/nx2upload/releases/download/v${NEW}/${n}`;
const updater = (t, body, { shell = ID, digest = sha(body) } = {}) => { const asked = [], end = { quit: 0 }; const s = `nx2upload-${NEW}-${OS}-small-${ID}.br`, f = `nx2upload-${NEW}-${FULL}`;
  const u = new Updater({ version: "0.0.1", arch: WIN ? "x64" : process.arch, copy: WIN ? { kind: "setup", exe: t } : { kind: "mac", app: t }, shell, stay: true, changed() {}, busy: () => false, quit: () => { end.quit++; },
    fetcher: async (a) => { asked.push(String(a).split("/").pop()); if (String(a).includes("api.github.com")) return new Response(JSON.stringify([{ tag_name: `v${NEW}`, draft: false, prerelease: false, body: "", assets: [{ name: f, size: 9, digest: `sha256:${"0".repeat(64)}`, browser_download_url: url(f) }, { name: s, size: body.length, digest: `sha256:${digest}`, browser_download_url: url(s) }] }])); return String(a).endsWith(s) ? new Response(body) : new Response("no", { status: 500 }); } });
  return { u, asked, end, s, f }; };

{ const t = make("good"), x = updater(t, data); await x.u.check(); const t0 = Date.now(); await x.u.install(); for (let i = 0; i < 80 && (version(t) !== NEW || left(t).length); i++) await sleep(250);
  ok("only the small file is loaded", x.asked.at(-1) === x.s && !x.asked.includes(x.f) && x.end.quit === 1, x.asked + " " + JSON.stringify(x.u.state)); ok("the new version is in place", version(t) === NEW, version(t)); console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  ok("its files are exactly the new ones", fs.existsSync(path.join(resOf(t), "plugin", "new.txt")) && !fs.existsSync(path.join(resOf(t), "plugin", "toolbox.json")) && head.files.every((f) => sha(fs.readFileSync(path.join(resOf(t), f.path))) === f.sha256)); ok("nothing is left beside it", !left(t).length, left(t));
  if (!WIN) { execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", t]); const has = (a) => execFileSync("/usr/bin/codesign", ["-d", "--entitlements", "-", "--xml", a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); ok("signed as before, with the same rights", has(t) === has(from)); ok("macOS sees the new version", execFileSync("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(t, "Contents", "Info.plist")], { encoding: "utf8" }).trim() === NEW); }
  const out = execFileSync(WIN ? t : path.join(t, "Contents", "MacOS", "nx2upload"), ["-e", "console.log(process.versions.electron, JSON.parse(require('fs').readFileSync(process.argv[1] + '/app.asar/package.json', 'utf8')).name)", resOf(t)], { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }).trim(); ok("the program runs and reads its files", /^\d+\S+ nx2upload$/.test(out), out); }
{ const t = make("damaged"), was = version(t), x = updater(t, data, { digest: "1".repeat(64) }); await x.u.check(); await x.u.install(); ok("a damaged one: the whole download follows, and the app is as it was", x.asked.includes(x.s) && x.asked.at(-1) === x.f && x.u.state.phase === "failed" && version(t) === was && !left(t).length && !x.end.quit, x.asked + JSON.stringify(x.u.state) + version(t)); }
{ const t = make("other"), x = updater(t, data, { shell: "ba9876543210" }); await x.u.check(); await x.u.install(); ok("another Electron: the whole one at once", !x.asked.includes(x.s) && x.asked.at(-1) === x.f, x.asked); }
{ const t = make("old"), x = updater(t, data, { shell: null }); await x.u.check(); await x.u.install(); ok("a copy that does not know its Electron: the whole one", !x.asked.includes(x.s) && x.asked.at(-1) === x.f, x.asked); }
if (WIN) { const t = make("locked"), was = version(t), x = updater(t, data); await x.u.check(); // another program holds a file
  const lock = spawn("powershell.exe", ["-NoProfile", "-Command", "$f = [IO.File]::Open($env:LOCK, 'Open', 'Read', 'None'); 'held'; Start-Sleep 30"], { env: { ...process.env, LOCK: path.join(resOf(t), "app.asar") }, stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => lock.stdout.once("data", r));
  await x.u.install(); const mark = () => left(t).some((n) => fs.existsSync(path.join(path.dirname(t), n, "failed"))); for (let i = 0; i < 100 && !mark(); i++) await sleep(250); ok("a locked file: everything is put back", mark() && version(t) === was && fs.existsSync(path.join(resOf(t), "app.asar")), version(t) + left(t)); lock.kill();
  const y = updater(t, data); y.u.start(() => false); await sleep(1500); y.u.end(); await y.u.check(); await y.u.install(); ok("and the next try loads the whole one", !y.asked.includes(y.s) && y.asked.at(-1) === y.f && !left(t).length, y.asked + left(t)); }
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
console.log(bad ? `small BAD ${bad}` : "small ALL OK"); process.exit(bad ? 1 : 0);
