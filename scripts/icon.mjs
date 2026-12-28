// Draws build/icon.svg to the sizes that the installers need: npx electron scripts/icon.mjs
import { app, BrowserWindow } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
app.dock?.hide();
// Electron is not ready until this module has loaded, so this cannot be a top-level await.
void app.whenReady().then(async () => {
const w = new BrowserWindow({ width: 1024, height: 1024, show: false, webPreferences: { sandbox: true } });
await w.loadURL("data:text/html,<body></body>");
const png = async (size) => Buffer.from((await w.webContents.executeJavaScript(`new Promise((ok, no) => { const i = new Image(); i.onerror = no; i.onload = () => { const c = document.createElement("canvas"); c.width = c.height = ${size}; const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(i, 0, 0, ${size}, ${size}); ok(c.toDataURL("image/png")); }; i.src = "data:image/svg+xml;base64,${readFileSync("build/icon.svg").toString("base64")}"; })`)).split(",")[1], "base64");
/** ICO and ICNS both hold PNG images behind a short table. */
const win = await Promise.all([16, 24, 32, 48, 64, 128, 256].map(async (s) => ({ s, d: await png(s) })));
const head = Buffer.alloc(6 + 16 * win.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(win.length, 4);
let at = head.length;
win.forEach(({ s, d }, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s & 255; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(d.length, o + 8); head.writeUInt32LE(at, o + 12); at += d.length; });
writeFileSync("build/icon.ico", Buffer.concat([head, ...win.map((x) => x.d)]));
const box = (t, d) => { const h = Buffer.alloc(8); h.write(t, "latin1"); h.writeUInt32BE(d.length + 8, 4); return Buffer.concat([h, d]); };
const mac = [];
for (const [t, s] of [["icp4", 16], ["icp5", 32], ["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024], ["ic11", 32], ["ic12", 64], ["ic13", 256], ["ic14", 512]]) mac.push(box(t, await png(s)));
writeFileSync("build/icon.icns", box("icns", Buffer.concat(mac)));
writeFileSync("build/icon.png", await png(1024));
app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
