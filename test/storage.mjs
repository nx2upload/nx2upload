// The app's window against Companion on this computer: Home, automatic backups of saves, and the Storage page.
// xvfb-run electron --no-sandbox test/storage.mjs, after "make -C plugin host" and "npm run build". FONT: any .ttf file.
import { app, BrowserWindow, ipcMain, nativeImage, shell } from "electron"; import { spawn } from "node:child_process"; import dgram from "node:dgram"; import fs from "node:fs"; import net from "node:net"; import os from "node:os"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
process.on("uncaughtException", (e) => { console.log("UNCAUGHT", e.stack); process.exit(1); });
const D = fileURLToPath(new URL("../", import.meta.url)), U = fs.mkdtempSync(path.join(os.tmpdir(), "nx2window-")), R = U + "/card", HP = 28290, UP = 28762;
// nothing here may reach a network
os.networkInterfaces = () => ({}); dgram.Socket.prototype.send = function (...a) { const cb = a.at(-1); if (typeof cb === "function") cb(null); };
const connect = net.Socket.prototype.connect; net.Socket.prototype.connect = function (...a) { const o = Array.isArray(a[0]) ? a[0][0] : a[0]; if (o && typeof o === "object" && o.host && o.host !== "127.0.0.1") { o.host = "127.0.0.1"; o.port = 1; } return connect.apply(this, a); };
for (const d of ["/kaihen/plugins/nx2upload", "/games", "/other/deep"]) fs.mkdirSync(R + d, { recursive: true });
fs.writeFileSync(R + "/kaihen/plugins/nx2upload/nx2upload.nso", "x");
for (const f of ["one.txt", "two.txt", "three.txt"]) fs.writeFileSync(`${R}/${f}`, f);
fs.mkdirSync(R + "/nx2-flow/0400000000010000/save", { recursive: true }); fs.writeFileSync(R + "/nx2-flow/0400000000010000/save/main.sav", "flow"); fs.mkdirSync(R + "/.saves/00000000000000a1/data", { recursive: true }); fs.writeFileSync(R + "/.saves/00000000000000a1/info", "0400000000010000 1 1048576 1048576 Ann"); fs.writeFileSync(R + "/.saves/00000000000000a1/data/main.sav", "home");
fs.mkdirSync(R+"/switch/apps/deep",{recursive:true}); for (const [f,n] of [["/games/Big [0400000000010000].nup",9e6],["/games/Second.nup",4e6],["/switch/apps/a.nro",3e6],["/switch/apps/deep/b.bin",2e6],["/other/deep/c.zip",1.5e6],["/movie.mp4",2.5e6]]) fs.writeFileSync(R+f,Buffer.alloc(n,1));
fs.mkdirSync(R + "/Nintendo/Album/2026/12/30", { recursive: true }); fs.writeFileSync(R + "/Nintendo/Album/2026/12/30/2026123010000000-0123456789ABCDEF0123456789ABCDEF.jpg", nativeImage.createFromBitmap(Buffer.alloc(640 * 360 * 4, 0x60), { width: 640, height: 360 }).toJPEG(80)); fs.writeFileSync(R + "/long.txt", Array.from({ length: 3000 }, (_, i) => `line ${i}\n`).join("")); fs.writeFileSync(R + "/fake.png", "not a picture"); { const i = nativeImage.createFromBitmap(Buffer.alloc(640 * 360 * 4, 0x90), { width: 640, height: 360 }); fs.writeFileSync(R + "/shot.png", i.toPNG()); fs.writeFileSync(R + "/photo.jpeg", i.toJPEG(80)); }
fs.writeFileSync(U + "/local.txt", "from the computer"); for (const d of ["data", "out"]) fs.mkdirSync(`${U}/${d}`);
app.getPreferredSystemLanguages = () => ["fr-FR", "de-DE"]; // the first has no translation, so the window is in English
app.setPath("userData", U + "/data"); app.setPath("home", U); fs.writeFileSync(U + "/data/settings.json", JSON.stringify({ backupDir: U + "/backups", downloadDir: U + "/downloads", autoUpdate: false, autoSaves: false, backupSaves: false }));
process.env.NX2_USB_TCP = String(UP);
const h = spawn(D + "plugin/build/nx2app-host", [R, process.env.FONT, U + "/out", ".".repeat(900)], { stdio: "ignore", env: { ...process.env, PORT: String(HP), USB_PORT: String(UP) } });
const sleep = (n) => new Promise((r) => setTimeout(r, n)), there = (p) => fs.existsSync(R + p);
let slow = false; const handle = ipcMain.handle.bind(ipcMain); ipcMain.handle = (n, f) => handle(n, async (ev, m, ...a) => { const r = await f(ev, m, ...a); if (slow && m === "move") await sleep(900); return r; });
const limit = setTimeout(() => { console.log("FAIL took too long"); h.kill("SIGKILL"); process.exit(1); }, 70_000);
await import(pathToFileURL(D + "dist/desktop/main.js").href);
app.whenReady().then(async () => {
  let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, x); if (!c) bad++; };
  const until = async (f, ms = 9000) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(60)) if (await f()) return true; return false; };
  try {
    let w; await until(() => (w = BrowserWindow.getAllWindows().find((x) => /index\.html/.test(x.webContents.getURL())))); w.webContents.on("console-message", (e) => { if (/rror/.test(e.message)) console.log("UI:", e.message); });
    const js = (c) => w.webContents.executeJavaScript(c, true), rows = () => js(`[...document.querySelectorAll("[data-name]")].map(r=>r.dataset.name).join()`), has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`), click = (t) => js(`[...document.querySelectorAll("button")].filter(x=>x.textContent.trim()===${JSON.stringify(t)}).pop()?.click()`);
    const shot = async (n) => fs.writeFileSync((process.env.SHOTS ?? U) + `/${n}.png`, (await w.webContents.capturePage()).toPNG());
    ok("connects", await until(() => js(`[...document.querySelectorAll("h1")].some(h=>h.textContent==="Home")`), 15000));
    for (let i=0;i<2;i++) { await until(() => js(`!!document.querySelector(".dialog")`), 2500); await js(`[...document.querySelectorAll(".dialog button")].find(b=>b.textContent==="Not now")?.click()`); await sleep(300); }
    ok("off: Home says so, and nothing is copied", await until(() => has("Saves are not backed up"), 20000) && !fs.existsSync(U + "/data/saves.json"), `${fs.existsSync(U + "/data/saves.json")} ${await js("document.body.innerText")}`);
    await click("Settings"); await until(() => js(`!!document.querySelector("#as")`)); await js(`document.querySelector("#as").click()`); await click("Home");
    ok("turned on: saves are backed up at once", await until(async () => /\d saves? backed up/.test(await js("document.body.innerText")), 15000), await js("document.body.innerText")); ok("the copies are on the computer", fs.readdirSync(U+"/backups",{recursive:true}).filter(f=>f.endsWith(".zip")).length >= 2);
    ok("Home: recently played", await until(() => has("Recently played"))); await shot("home-new");
    ok("Home: the latest capture", await until(() => js(`!!document.querySelector(".shots.few .see")`))); await js(`document.querySelector(".shots.few .see").click()`);
    ok("one click opens it on Captures", await until(() => js(`[...document.querySelectorAll("h1")].some(h=>h.textContent==="Captures")&&!!document.querySelector("dialog,.dialog,[role=dialog]")`)), await js("document.body.innerText.slice(0,300)")); await sleep(500); await shot("capture-open");
    w.webContents.focus(); w.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" }); w.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" }); await sleep(1500); ok("closing it stays on Captures", await js(`[...document.querySelectorAll("h1")].some(h=>h.textContent==="Captures")&&!document.querySelector("dialog,.dialog,[role=dialog]")`));
    await click("Saves"); await until(() => js(`!!document.querySelector('[aria-label="List view"]')`)); await js(`document.querySelector('[aria-label="List view"]')?.click()`); ok("Saves: a column for the origin", await until(() => js(`/HOME, nx2-flow/.test([...document.querySelectorAll("table.shelf tbody tr")].map(r=>r.cells[1]?.innerText).join())&&[...document.querySelectorAll("table.shelf th")][1]?.innerText.startsWith("Origin")`)), await js(`document.querySelector("table.shelf")?.innerText`)); await sleep(300); await shot("saves-origin");
    await click("Storage"); 
    const list = () => js(`[...document.querySelectorAll(".row.fill .cut")].map(x=>x.textContent.trim()).join()`);
    ok("the largest first", await until(async () => (await list()).startsWith("games,switch,movie.mp4")), await list()); ok("rings", (await js(`document.querySelectorAll(".rings path").length`)) >= 6);
    for (const t of ["dark","light"]) { await js(`document.documentElement.dataset.theme=${JSON.stringify(t)}`); for (const ww of [1180,820]) { w.setSize(ww,860); await sleep(350); await shot(`storage-${t}-${ww}`); const o = await js(`(()=>{const b=document.querySelector(".body");return b.scrollWidth-b.clientWidth})()`); ok(`fits at ${ww} ${t}`, o<=1, String(o)); } }
    await js(`document.querySelectorAll(".row.fill .into")[1].click()`); ok("a folder opens in the list", await until(async () => (await list()).startsWith("apps")), await list());
    await js(`document.querySelector(".rings .up").dispatchEvent(new MouseEvent("click",{bubbles:true}))`); ok("the middle goes back", await until(async () => (await list()).startsWith("games")), await list());
    await js(`document.querySelector('[aria-label="Move movie.mp4 to the trash"]').click()`); await until(() => js(`!!document.querySelector(".dialog")`)); await shot("storage-trash"); await click("Move to trash"); ok("moved to the trash, and gone from the list", await until(async () => !there("/movie.mp4") && !/movie/.test(await list())), await list());
    await js(`document.querySelector('[aria-label="Show games in Files"]').click()`); ok("shown in Files", await until(() => js(`[...document.querySelectorAll("h1")].some(h=>h.textContent==="Files")||!!document.querySelector('[data-name="games"]')`)));
    // the panel beside a selected file
    await click("Files"); await js(`document.querySelector(".crumbs button")?.click()`); const pick = async (n) => { await until(() => js(`!!document.querySelector('.cell[data-name="${n}"]')`)); await js(`document.querySelector('.cell[data-name="${n}"]').click()`); };
    await pick("shot.png"); ok("a PNG shows", await until(() => js(`(document.querySelector("img.look")?.naturalWidth??0)>0`))); for (const ww of [1500, 820]) { w.setSize(ww, 860); await sleep(500); const m = await js(`(()=>{const p=document.querySelector(".about-file"),r=(e)=>e.getBoundingClientRect(),c=getComputedStyle(p),i=r(p.querySelector(".look")),d=r(p.querySelector("section")),a=r(p),l=a.left+parseFloat(c.paddingLeft),w=p.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight);return {full:Math.abs(i.width-w)<2,below:d.top>=i.bottom,narrow:d.width<=421,middle:Math.abs(d.left+d.width/2-l-w/2)<2,fits:p.scrollWidth<=p.clientWidth}})()`); ok(`the preview is as wide as the panel, the details are in the middle at ${ww}`, Object.values(m).every(Boolean), JSON.stringify(m)); await shot("preview-picture-" + ww); }
    await pick("photo.jpeg"); ok("a JPEG shows", await until(() => js(`document.querySelector("img.look")?.src.startsWith("data:image/jpeg")&&document.querySelector("img.look").naturalWidth>0`)));
    await pick("long.txt"); ok("a text shows its beginning", await until(() => js(`/^line 0\\n/.test(document.querySelector("pre.look")?.textContent??"")&&document.querySelector("pre.look").textContent.endsWith("…")`)), await js(`document.querySelector(".about-file")?.innerText.slice(0,200)`)); w.setSize(1500, 860); await sleep(500); await shot("preview-text");
    await pick("fake.png"); await sleep(700); ok("no picture inside: the icon stays", await js(`!document.querySelector(".look")&&!!document.querySelector(".about-file .big")`));
  } catch (e) { console.log("DRIVER", e.stack); bad++; }
  clearTimeout(limit); h.kill("SIGKILL"); console.log(bad ? "BAD " + bad : "storage ALL OK"); app.exit(bad ? 1 : 0);
});
