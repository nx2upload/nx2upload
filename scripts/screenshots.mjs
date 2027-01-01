// Makes the pictures in the README, docs/images/desktop-light.png, desktop-dark.png, companion-light.png and companion-dark.png, with invented games and apps.
// electron --no-sandbox scripts/screenshots.mjs [folder], after "make -C plugin host" and "npm run build". FONT: any .ttf file.
import { app, BrowserWindow, nativeImage } from "electron";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tidy } from "../test/tidy.mjs";

const D = fileURLToPath(new URL("../", import.meta.url)), OUT = path.resolve(process.argv.slice(2).find((a) => !a.startsWith("-") && !a.endsWith(".mjs")) ?? D + "docs/images");
const U = fs.mkdtempSync(path.join(os.tmpdir(), "nx2window-")), R = U + "/card", HP = 28290, UP = 28762;
tidy(U);
const sleep = (n) => new Promise((r) => setTimeout(r, n));
// Nothing here may reach a network, and nothing of this computer may be in the pictures.
os.networkInterfaces = () => ({});
dgram.Socket.prototype.send = function (...a) { const cb = a.at(-1); if (typeof cb === "function") cb(null); };
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) { const o = Array.isArray(a[0]) ? a[0][0] : a[0]; if (o && typeof o === "object" && o.host && o.host !== "127.0.0.1") { o.host = "127.0.0.1"; o.port = 1; } return connect.apply(this, a); };

/** A drawn scene: a sky, a sun and hills in one hue. */
function picture(w, h, hue) {
  const b = Buffer.alloc(w * h * 4), rgb = (H, s, l) => [0, 8, 4].map((n) => { const k = (n + H / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); });
  const u = Math.min(w, h), sun = [w * 0.66, h * 0.34, u * 0.15], hill = (x, i) => h * (0.62 + i * 0.13) + Math.sin(x / u * (3 + i * 1.3) + hue + i * 2) * u * 0.08;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c = rgb((hue + 40 * (1 - y / h)) % 360, 0.65, 0.3 + 0.38 * (y / h));
    if (Math.hypot(x - sun[0], y - sun[1]) < sun[2]) c = rgb((hue + 45) % 360, 0.9, 0.86);
    for (let i = 0; i < 3; i++) if (y > hill(x, i)) c = rgb((hue + 12 * i) % 360, 0.5, 0.36 - i * 0.1);
    b.set([c[2], c[1], c[0], 255], (y * w + x) * 4);
  }
  return nativeImage.createFromBitmap(b, { width: w, height: h }).toJPEG(90);
}
const put = (p, d, t) => { fs.mkdirSync(path.dirname(R + p), { recursive: true }); fs.writeFileSync(R + p, d); if (t) fs.utimesSync(R + p, t, t); };
/** A console record: the name in every language, the version, then the icon. */
function record(name, by, version) { const n = Buffer.alloc(0x4000); for (let i = 0; i < 16; i++) { n.write(name, i * 0x300); n.write(by, i * 0x300 + 0x200); } n.write(version, 0x3060); return n; }
function program(name, by, version, hue) {
  const head = Buffer.alloc(0x2000), a = Buffer.alloc(0x38), icon = picture(256, 256, hue), n = record(name, by, version);
  head.write("NRO0", 0x10); head.writeUInt32LE(0x2000, 0x18); head.write("OUN0", 0x200);
  a.write("ASET"); a.writeBigUInt64LE(0x38n, 8); a.writeBigUInt64LE(BigInt(icon.length), 16); a.writeBigUInt64LE(BigInt(0x38 + icon.length), 24); a.writeBigUInt64LE(BigInt(n.length), 32);
  return Buffer.concat([head, a, icon, n]);
}
const GAMES = [["0400000000010000", "Harbor Lights", 200], ["0400000000020000", "Moss and Stone", 120], ["0400000000030000", "Paper Rally", 20], ["0400000000040000", "Night Orchard", 275]];
const APPS = [["Cloud Notes", "1.4.0", 205], ["Pixel Paint", "2.1.3", 330], ["Tiny Synth", "0.9.2", 275], ["Star Map", "1.0.6", 235], ["Chess Club", "3.2.0", 30], ["Weather", "1.1.0", 180], ["Book Reader", "2.0.1", 95]];

put("/kaihen/plugins/nx2upload/nx2upload.nso", "x");
const now = Math.floor(Date.now() / 1000);
GAMES.forEach(([id, name], i) => { put(`/games/${name} [${id}].nup`, Buffer.alloc((9 - i * 2) * 1e6, 1)); put(`/nx2-flow/${id}/save/main.sav`, Buffer.alloc(3e5, i + 1), now - i * 90000 - 4000); const s = `/.saves/00000000000000a${i}`; put(s + "/info", `${id} 1 1048576 1048576 Player`); put(s + "/data/main.sav", `save ${i}`); });
APPS.forEach(([name, v, hue]) => { const f = name.toLowerCase().replace(" ", "-"); put(`/switch/${f}/${f}.nro`, program(name, "Demo", v, hue)); });
const day = new Date(now * 1000), two = (n) => String(n).padStart(2, "0");
[200, 120, 20, 275].forEach((hue, i) => put(`/Nintendo/Album/${day.getFullYear()}/${two(day.getMonth() + 1)}/${two(day.getDate())}/${day.getFullYear()}${two(day.getMonth() + 1)}${two(day.getDate())}10${two(i * 7)}0000-0123456789ABCDEF0123456789ABCD${two(i)}.jpg`, picture(1280, 720, hue)));
for (const d of ["data", "out"]) fs.mkdirSync(`${U}/${d}`);
app.getPreferredSystemLanguages = () => ["en-US"];
app.setPath("userData", U + "/data");
app.setPath("home", U);
fs.writeFileSync(U + "/data/settings.json", JSON.stringify({ backupDir: U + "/backups", downloadDir: U + "/downloads", autoUpdate: false }));
process.env.NX2_USB_TCP = String(UP);

const { Nx2dClient } = await import(pathToFileURL(D + "dist/transport/frame.js").href), info = Nx2dClient.prototype.sysinfo;
Nx2dClient.prototype.sysinfo = async function () { return { ...(await info.call(this)), freeBytes: 318e9, totalBytes: 512e9 }; };
Nx2dClient.prototype.appInfo = async (id) => { const g = GAMES.find((x) => x[0] === id.toLowerCase()); if (!g) throw new Error("the console has no name for this game"); return Buffer.concat([record(g[1], "Demo", "1.0.0"), picture(256, 256, g[2])]); };

const { Kaihen } = await import(pathToFileURL(D + "dist/core/kaihen.js").href), state = Kaihen.prototype.state;
Kaihen.prototype.state = async function (...a) { return { ...(await state.apply(this, a)), present: true, match: "exact", build: { repo: "ouncebrew/kaihen", tag: "20261219.1", published: 1 }, forks: [], unfinished: null }; };

const host = (script, port, usb) => spawn(D + "plugin/build/nx2app-host", [R, process.env.FONT, U + "/out", script], { stdio: "ignore", env: { ...process.env, PORT: String(port), USB_PORT: String(usb) } });
const h = host(".".repeat(900), HP, UP);
setTimeout(() => { console.log("FAIL took too long"); h.kill("SIGKILL"); process.exit(1); }, 60_000);
await import(pathToFileURL(D + "dist/desktop/main.js").href);
app.whenReady().then(async () => {
  try {
    const until = async (f, ms = 15000) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(80)) if (await f()) return; throw new Error("not on the page: " + f); };
    let w;
    await until(() => (w = BrowserWindow.getAllWindows().find((x) => /index\.html/.test(x.webContents.getURL()))));
    const js = (c) => w.webContents.executeJavaScript(c, true);
    await until(() => js(`[...document.querySelectorAll("h1")].some(h=>h.textContent==="Home")`));
    for (let i = 0; i < 12; i++) { await js(`[...document.querySelectorAll(".dialog button")].find(b=>b.textContent==="Not now")?.click()`); await sleep(250); }
    w.setSize(1280, 800);
    await until(() => js(`/backed up/.test(document.body.innerText)&&document.querySelectorAll(".shots.few img").length>0`));
    await sleep(2500);
    // The stand-in's console memory holds a capture that is no picture, and the name of a USB console is a placeholder.
    await js(`[...document.querySelectorAll(".shots.few img")].filter(i=>!i.naturalWidth).forEach(i=>i.closest(".shots.few > *").remove());for(const e of document.querySelectorAll(".side *"))if(!e.children.length&&e.textContent==="Switch 2 by USB")e.textContent="Switch 2"`);
    fs.mkdirSync(OUT, { recursive: true });
    await w.webContents.insertCSS("* { transition: none !important; }"); // a colour that still fades would be in the picture
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme="${theme}"`);
      for (let i = 0; i < 3; i++) { w.webContents.invalidate(); await w.webContents.capturePage(); await sleep(300); } // a window behind others draws anew only when asked
      fs.writeFileSync(`${OUT}/desktop-${theme}.png`, (await w.webContents.capturePage()).resize({ width: 1600, quality: "best" }).toPNG());
    }
    h.kill("SIGKILL");
    const c = host("wdd....r..scs", HP + 5, UP + 5); // c: the console's theme changes from black to white
    await new Promise((r) => c.on("exit", r));
    fs.readdirSync(U + "/out").filter((f) => f.endsWith(".ppm")).sort().slice(-2).forEach((f, n) => {
      const raw = fs.readFileSync(`${U}/out/${f}`), m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(raw.toString("latin1", 0, 40)), px = raw.subarray(m[0].length), bmp = Buffer.alloc(m[1] * m[2] * 4, 255);
      for (let i = 0; i < m[1] * m[2]; i++) { bmp[i * 4] = px[i * 3 + 2]; bmp[i * 4 + 1] = px[i * 3 + 1]; bmp[i * 4 + 2] = px[i * 3]; }
      fs.writeFileSync(`${OUT}/companion-${n ? "light" : "dark"}.png`, nativeImage.createFromBitmap(bmp, { width: +m[1], height: +m[2] }).toPNG());
    });
    console.log("made", OUT);
    app.exit(0);
  } catch (e) { console.log("FAIL", e.stack); for (const x of BrowserWindow.getAllWindows()) console.log(await x.webContents.executeJavaScript("document.body.innerText").catch(() => "")); h.kill("SIGKILL"); app.exit(1); }
});
