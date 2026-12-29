// The app's window against Companion on this computer: dragging on the Files page.
// xvfb-run electron --no-sandbox test/window.mjs, after "make -C plugin host" and "npm run build". FONT: any .ttf file.
import { app, BrowserWindow, shell } from "electron"; import { spawn } from "node:child_process"; import dgram from "node:dgram"; import fs from "node:fs"; import net from "node:net"; import os from "node:os"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
process.on("uncaughtException", (e) => { console.log("UNCAUGHT", e.stack); process.exit(1); });
const D = fileURLToPath(new URL("../", import.meta.url)), U = fs.mkdtempSync(path.join(os.tmpdir(), "nx2window-")), R = U + "/card", HP = 28761, UP = 28762;
// nothing here may reach a network
os.networkInterfaces = () => ({}); dgram.Socket.prototype.send = function (...a) { const cb = a.at(-1); if (typeof cb === "function") cb(null); };
const connect = net.Socket.prototype.connect; net.Socket.prototype.connect = function (...a) { const o = Array.isArray(a[0]) ? a[0][0] : a[0]; if (o && typeof o === "object" && o.host && o.host !== "127.0.0.1") { o.host = "127.0.0.1"; o.port = 1; } return connect.apply(this, a); };
for (const d of ["/kaihen/plugins/nx2upload", "/config/nx2upload", "/games", "/other/deep"]) fs.mkdirSync(R + d, { recursive: true });
fs.writeFileSync(R + "/kaihen/plugins/nx2upload/nx2upload.nso", "x"); fs.writeFileSync(R + "/config/nx2upload/token", "c".repeat(64));
for (const f of ["one.txt", "two.txt", "three.txt"]) fs.writeFileSync(`${R}/${f}`, f);
fs.writeFileSync(U + "/local.txt", "from the computer"); for (const d of ["data", "out"]) fs.mkdirSync(`${U}/${d}`);
app.setPath("userData", U + "/data"); app.setPath("home", U); fs.writeFileSync(U + "/data/settings.json", JSON.stringify({ backupDir: U + "/backups", downloadDir: U + "/downloads", autoUpdate: false }));
process.env.NX2_USB_TCP = String(UP);
const h = spawn(D + "plugin/build/nx2app-host", [R, process.env.FONT, U + "/out", ".".repeat(900)], { stdio: "ignore", env: { ...process.env, PORT: String(HP), USB_PORT: String(UP) } });
const sleep = (n) => new Promise((r) => setTimeout(r, n)), there = (p) => fs.existsSync(R + p);
const limit = setTimeout(() => { console.log("FAIL took too long"); h.kill("SIGKILL"); process.exit(1); }, 110_000);
await import(pathToFileURL(D + "dist/desktop/main.js").href);
app.whenReady().then(async () => {
  let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, x); if (!c) bad++; };
  const until = async (f, ms = 9000) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(60)) if (await f()) return true; return false; };
  try {
    let w; await until(() => (w = BrowserWindow.getAllWindows().find((x) => /index\.html/.test(x.webContents.getURL())))); w.webContents.on("console-message", (e) => { if (/rror/.test(e.message)) console.log("UI:", e.message); });
    const js = (c) => w.webContents.executeJavaScript(c, true), rows = () => js(`[...document.querySelectorAll("tr[data-name]")].map(r=>r.dataset.name).join()`), has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`), click = (t) => js(`[...document.querySelectorAll("button")].filter(x=>x.textContent.trim()===${JSON.stringify(t)}).pop()?.click()`);
    const front = () => js(`[...document.querySelectorAll("h1")].some(h=>h.textContent==="Home")`); ok("connects by itself", await until(front, 15000), (await front()) ? "" : (await js(`document.body.innerText`)).slice(0, 600)); await until(async () => { await click("Files"); await sleep(150); return (await rows()).includes("one.txt"); }); ok("lists the card", (await rows()).includes("one.txt"), await rows());
    const row = (n) => `document.querySelector('tr[data-name="${n}"]')`, crumb = (t) => `[...document.querySelectorAll(".crumbs button")].find(b=>b.getAttribute("aria-label")===${JSON.stringify(t)}||b.textContent.trim()===${JSON.stringify(t)})`;
    // one drag, as the browser reports it; says what lit up on the way
    const drag = (from, to, data) => js(`(async()=>{const d=new DataTransfer(),a=${from},b=${to},go=(x,t)=>{const e=new DragEvent(t,{bubbles:true,cancelable:true,dataTransfer:d,clientX:200,clientY:200});x.dispatchEvent(e);return e.defaultPrevented};
      ${data ? `d.setData("application/x-nx2",${JSON.stringify(JSON.stringify(data))});` : `go(a,"dragstart");`}await new Promise(r=>setTimeout(r,80));const takes=go(b,"dragover");await new Promise(r=>setTimeout(r,120));const lit=[...document.querySelectorAll('[data-into="on"]')].map(x=>x.dataset.name??x.textContent.trim()).join(),big=!!document.querySelector(".dropping");if(takes)go(b,"drop");if(a)go(a,"dragend");await new Promise(r=>setTimeout(r,80));return{takes,lit,big,left:document.querySelectorAll('[data-into="on"],.dropping').length}})()`);
    let r = await drag(row("one.txt"), row("games")); ok("a file on a folder: it lights up alone", r.takes && r.lit === "games" && !r.big && !r.left, JSON.stringify(r)); ok("and the file moves", await until(() => there("/games/one.txt") && !there("/one.txt")));
    ok("the list follows", await until(async () => !(await rows()).includes("one.txt"))); await click("Undo"); ok("Undo puts it back", await until(() => there("/one.txt") && !there("/games/one.txt"))); await until(async () => (await rows()).includes("one.txt"));
    await js(`${row("two.txt")}.click()`); await js(`${row("three.txt")}.click()`); await sleep(100); r = await drag(row("two.txt"), row("games")); ok("a selection moves together", await until(() => there("/games/two.txt") && there("/games/three.txt")) && !there("/two.txt"));
    r = await drag(row("games"), row("games")); ok("not into itself", !r.takes && !r.lit && there("/games/two.txt"), JSON.stringify(r)); r = await drag(row("games"), row("one.txt")); ok("a file takes nothing", !r.takes && !r.big && there("/games"), JSON.stringify(r));
    r = await drag("null", row("other"), { from: "computer", paths: [U + "/local.txt"] }); ok("from the computer into a folder", r.lit === "other" && !r.big && await until(() => there("/other/local.txt")), JSON.stringify(r)); ok("and only there", !there("/local.txt"));
    r = await drag("null", row("one.txt"), { from: "computer", paths: [U + "/local.txt"] }); ok("beside the folders: into the open one", r.big && await until(() => there("/local.txt")), JSON.stringify(r));
    await js(`${row("other")}.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))`); await until(async () => (await rows()).includes("deep")); r = await drag(row("local.txt"), crumb("SD card")); await sleep(500); ok("a name that is taken: nothing moves", there("/other/local.txt") && fs.readFileSync(R + "/local.txt", "utf8") === "from the computer" && await has("already exists"));
    r = await drag(row("deep"), crumb("SD card")); ok("a folder to the path at the top", r.takes && await until(() => there("/deep") && !there("/other/deep")), JSON.stringify(r));
    await click("Transfers"); const heads = () => js(`[...document.querySelectorAll("table.shelf th button")].map(b=>b.textContent.replace(/[↑↓]/g,"")).join()`), cells = () => js(`[...document.querySelectorAll("table.shelf tbody tr")].map(r=>[...r.querySelectorAll("td")].map(c=>c.textContent))`);
    ok("transfers in columns", await until(async () => (await heads()) === "File,Status,Size,Speed,Duration,Started,Finished"), await heads()); const done = await cells(); ok("with the date and time of start and end", done.length === 2 && done.every((c) => c[1] === "Done" && /^\d+:\d\d$/.test(c[4]) && /\d.*\d:\d\d/.test(c[5]) && /\d.*\d:\d\d/.test(c[6])), JSON.stringify(done));
    fs.writeFileSync((process.env.SHOTS ?? U) + "/transfers.png", (await w.webContents.capturePage()).toPNG());
    // a problem: a new issue, with nothing in its address but versions
    let went = ""; shell.openExternal = async (u) => { went = u; }; await js(`navigator.clipboard.writeText=async t=>{window.copied=t};0`); await click("Home"); await until(front); await click("Report a problem"); await until(() => went); const body = new URL(went || "x:").searchParams.get("body") ?? "";
    ok("Report a problem opens a new issue", went.startsWith("https://github.com/nx2upload/nx2upload/issues/new?") && /nx2upload \d/.test(body) && /USB cable/.test(body) && went.length < 4000, went.slice(0, 60)); ok("the report waits on the clipboard, without the token", await js(`/== App ==/.test(window.copied)&&!/c{64}/.test(window.copied)`));
    // Backups: versions of one thing
    for (const [d, t] of [["2026-01-01-00-00-00", "one"], ["2026-01-02-00-00-00", "two"]]) { fs.mkdirSync(`${U}/backups/${d}/sd/config/thing`, { recursive: true }); fs.writeFileSync(`${U}/backups/${d}/sd/config/thing/a.ini`, t); fs.writeFileSync(`${U}/backups/${d}/manifest.json`, JSON.stringify({ version: 1, host: "x", created: Date.parse(d.slice(0, 10)), sources: ["Homebrew settings"], files: [{ remote: "/config/thing/a.ini", local: "sd/config/thing/a.ini", size: 3 }], failed: [], complete: true })); }
    fs.mkdirSync(R + "/config/thing"); fs.writeFileSync(R + "/config/thing/a.ini", "now"); await click("Backups"); ok("each thing in one row, with its versions", await until(async () => (await cells()).some((c) => c[0].startsWith("thing") && c[2] === "2")), JSON.stringify(await cells()));
    fs.writeFileSync((process.env.SHOTS ?? U) + "/backups.png", (await w.webContents.capturePage()).toPNG());
    await js(`[...document.querySelectorAll("table.shelf tbody tr")].find(r=>r.textContent.startsWith("thing")).querySelector("button.btn").click()`); await until(() => js(`document.querySelectorAll(".dialog .row").length===2`)); await js(`document.querySelectorAll(".dialog .row button")[1].click()`); await until(() => has("Restore thing from")); await click("Restore");
    ok("the older version comes back", await until(() => fs.readFileSync(R + "/config/thing/a.ini", "utf8") === "one")); ok("what was there is a third version", await until(async () => (await cells()).some((c) => c[0].startsWith("thing") && c[2] === "3")), JSON.stringify(await cells()));
    // Escape closes the top dialog, also when nothing in it has the focus
    const dialogs = () => js(`document.querySelectorAll(".dialog").length`), esc = () => js(`document.activeElement?.blur();document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`);
    await click("Store"); await until(() => js(`!!document.querySelector('button[aria-label="Store sources"]')`)); await js(`document.querySelector('button[aria-label="Store sources"]').click()`); ok("the store's sources open", await until(async () => (await dialogs()) === 1));
    await until(() => js(`![...document.querySelectorAll(".dialog button")].find(b=>b.textContent.includes("Add a source")||b.textContent.includes("Working"))?.disabled`)); await click("Add a source"); ok("a second dialog on top", await until(async () => (await dialogs()) === 2));
    await esc(); await sleep(200); ok("Escape closes only the top one", (await dialogs()) === 1, String(await dialogs())); await esc(); ok("and then the other", await until(async () => (await dialogs()) === 0));
  } catch (e) { console.log("DRIVER", e.stack); bad++; }
  clearTimeout(limit); h.kill("SIGKILL"); console.log(bad ? "BAD " + bad : "window ALL OK"); app.exit(bad ? 1 : 0);
});
