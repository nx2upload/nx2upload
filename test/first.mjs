// The first start after 0.1.3: the window works while the system still asks about the user's folders.
// electron --no-sandbox test/first.mjs, after "npm run build". Everything is in a temporary folder.
import { tidy } from "./tidy.mjs";
import { app, BrowserWindow } from "electron"; app.commandLine.appendSwitch("mute-audio"); import dgram from "node:dgram"; import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; import net from "node:net"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url";
process.on("uncaughtException", (e) => { console.log("UNCAUGHT", e.stack); process.exit(1); });
const U = fs.mkdtempSync(path.join(os.tmpdir(), "nx2first-")), D = path.resolve(import.meta.dirname, ".."), sleep = (n) => new Promise((r) => setTimeout(r, n));
tidy(U);
os.networkInterfaces = () => ({}); dgram.Socket.prototype.send = function (...a) { const cb = a.at(-1); if (typeof cb === "function") cb(null); };
const connect = net.Socket.prototype.connect; net.Socket.prototype.connect = function (...a) { const o = Array.isArray(a[0]) ? a[0][0] : a[0]; if (o && typeof o === "object" && o.host && o.host !== "127.0.0.1") { o.host = "127.0.0.1"; o.port = 1; } return connect.apply(this, a); };
globalThis.fetch = async () => { throw new Error("no network in this test"); };
const put = (p, d) => { fs.mkdirSync(path.dirname(U + p), { recursive: true }); fs.writeFileSync(U + p, d); }, read = (p) => { try { return fs.readFileSync(U + p, "utf8"); } catch { return null; } };
put("/Documents/nx2upload backups/Game saves/a.zip", "save"); put("/Downloads/nx2upload/Captures/1.jpg", "shot"); put("/data/settings.json", JSON.stringify({ autoUpdate: false }));
put("/data/queue.json", JSON.stringify([{ id: "1", kind: "download", host: "192.0.2.1", remote: "/1.jpg", local: path.join(U, "Downloads", "nx2upload", "Captures", "1.jpg"), name: "1.jpg", size: 4, done: 4, rate: 0, state: "done", attempts: 0, error: "", finishedAt: 1 }]));
for (const [k, d] of [["userData", "/data"], ["home", ""], ["downloads", "/Downloads"], ["documents", "/Documents"]]) app.setPath(k, path.join(U, d));
delete process.env.NX2_DATA_DIR;
// The question of macOS: the first use of a folder in Documents waits for its answer.
let asked = false, answer; const wait = new Promise((r) => (answer = r)), rename = fs.promises.rename;
fs.promises.rename = async (a, b) => { if (String(a).includes("nx2upload backups")) { asked = true; await wait; } return rename(a, b); }; syncBuiltinESMExports();
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, c ? "" : x); if (!c) bad++; }, until = async (f, ms = 12_000) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(50)) if (await f()) return true; return false; };
setTimeout(() => { console.log("FAIL took too long"); process.exit(1); }, 50_000);
await import(pathToFileURL(D + "/dist/desktop/main.js").href);
app.whenReady().then(async () => {
  let w; await until(() => (w = BrowserWindow.getAllWindows().find((x) => /index\.html/.test(x.webContents.getURL())))); const js = (c) => w.webContents.executeJavaScript(c, true);
  ok("the question comes", await until(() => asked)); ok("the window is there and shows the app", (await until(() => w.isVisible())) && (await until(() => js("document.body.innerText.length>40"))));
  await js(`[...document.querySelectorAll("button,a")].find((x)=>/^(Settings|Einstellungen)$/.test(x.textContent.trim()))?.click()`); ok("it reacts", await until(() => js("document.body.innerText.length>200")));
  ok("nothing has moved yet", read("/Documents/nx2upload backups/Game saves/a.zip") === "save");
  answer(); ok("then both folders move", await until(() => read("/nx2upload/Backups/Game saves/a.zip") === "save" && read("/nx2upload/Downloads/Captures/1.jpg") === "shot" && !fs.existsSync(U + "/Documents/nx2upload backups")));
  ok("the list of transfers follows", await until(() => JSON.parse(read("/data/queue.json"))[0]?.local === path.join(U, "nx2upload", "Downloads", "Captures", "1.jpg")), read("/data/queue.json")); ok("and it is kept", JSON.parse(read("/data/settings.json")).backupDir === path.join(U, "nx2upload", "Backups"), read("/data/settings.json"));
  console.log(bad ? `first BAD ${bad}` : "first ALL OK"); app.exit(bad ? 1 : 0);
});
