// The Android app's core and page on this computer, in a window as large as a phone.
// electron --no-sandbox test/phone.mjs, after "make -C plugin host", "npm run build" and "node scripts/android.mjs".
import { tidy } from "./tidy.mjs";
import { app, BrowserWindow, session } from "electron"; import { spawn } from "node:child_process"; import fs from "node:fs"; import http from "node:http"; import net from "node:net"; import os from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
process.on("uncaughtException", (e) => { console.log("UNCAUGHT", e.stack); process.exit(1); });
const D = fileURLToPath(new URL("../", import.meta.url)), U = fs.mkdtempSync(path.join(os.tmpdir(), "nx2phone-")), R = U + "/card", KEY = "k".repeat(64), TOKEN = "5".repeat(64), NODE = process.env.NODE ?? "node", kids = [];
tidy(U);
for (const d of ["card/switch/nx2upload/data", "card/switch/apps", "card/games", "data", "storage/Download"]) fs.mkdirSync(`${U}/${d}`, { recursive: true });
fs.writeFileSync(R + "/switch/nx2upload/data/token", TOKEN); fs.writeFileSync(R + "/one.txt", "one"); fs.writeFileSync(U + "/storage/Download/from the phone.txt", "phone"); fs.writeFileSync(R + "/clip.mp4", Buffer.alloc(300000, 7));
fs.writeFileSync(U + "/data/consoles.json", JSON.stringify([{ host: "127.0.0.1", name: "Test console", token: TOKEN, lastSeen: 1 }])); fs.writeFileSync(U + "/data/settings.json", JSON.stringify({ autoUpdate: false, backupSaves: false }));
// nothing here may reach a network
fs.writeFileSync(U + "/quiet.mjs", `import net from "node:net"; import dgram from "node:dgram"; import os from "node:os"; import { syncBuiltinESMExports } from "node:module"; import zlib from "node:zlib"; import dns from "node:dns"; dns.setDefaultResultOrder("ipv4first"); /* localhost: the helper listens there */ /* as in the phone's Node */ delete zlib.crc32; for (const k of ["crypto", "navigator", "WebSocket", "Iterator"]) delete globalThis[k]; for (const k of ["map", "filter", "some", "every", "find", "forEach", "toArray", "reduce", "take", "drop"]) delete Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))[k]; os.networkInterfaces = () => ({}); dgram.Socket.prototype.send = function (...a) { const cb = a.at(-1); if (typeof cb === "function") cb(null); }; const c = net.Socket.prototype.connect; net.Socket.prototype.connect = function (...a) { const o = Array.isArray(a[0]) ? a[0][0] : a[0]; if (o && typeof o === "object" && o.host && !["127.0.0.1", "localhost"].includes(o.host)) { o.host = "127.0.0.1"; o.port = 1; } return c.apply(this, a); }; syncBuiltinESMExports();`);
const start = (cmd, a) => { const p = spawn(cmd, a, { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } }); kids.push(p); return p; };
start(D + "plugin/build/nx2d-host", [R]);
start(NODE, ["--import", U + "/quiet.mjs", D + "dist/apk/main.mjs", JSON.stringify({ app: D + "dist/apk", data: U + "/data", storage: U + "/storage", key: KEY, port: U + "/port", system: "test" })]);
const sleep = (n) => new Promise((r) => setTimeout(r, n)), end = (n) => { for (const p of kids) p.kill("SIGKILL"); process.exit(n); };
setTimeout(() => { console.log("FAIL took too long"); end(1); }, 60_000);
app.setPath("userData", U + "/window");
app.whenReady().then(async () => {
  let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, c ? "" : x); if (!c) bad++; };
  const until = async (f, ms = 9000) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(60)) if (await f()) return true; return false; };
  try {
    ok("the core starts", await until(() => fs.existsSync(U + "/port"))); const port = Number(fs.readFileSync(U + "/port", "utf8")), at = `http://127.0.0.1:${port}`;
    const ask = (p, h = {}, method = "GET", body) => new Promise((r, x) => { const q = http.request({ host: "127.0.0.1", port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...h } }, (a) => { a.resume(); a.on("end", () => r(a.statusCode)); }); q.on("error", x); q.end(body); }), good = { cookie: `nx2key=${KEY}` }, call = JSON.stringify(["getState", []]);
    ok("another app gets nothing", (await ask("/")) === 403 && (await ask("/call", {}, "POST", call)) === 403 && (await ask("/", { cookie: "nx2key=" + "x".repeat(64) })) === 403);
    ok("nor does a web page", (await ask("/", { ...good, host: "evil.example" })) === 403 && (await ask("/call", { ...good, origin: "https://evil.example" }, "POST", call)) === 403 && (await ask("/call", good, "POST", call)) === 403 && (await ask("/call", { ...good, origin: at }, "POST", call)) === 200);
    ok("only the page's own files", (await ask("/app.js", good)) === 200 && (await ask("/../main.mjs", good)) === 404 && (await ask("/plugin/VERSION", good)) === 404);
    await session.defaultSession.cookies.set({ url: at, name: "nx2key", value: KEY, httpOnly: true, sameSite: "strict" });
    fs.writeFileSync(U + "/android.cjs", `const { contextBridge } = require("electron"); const seen = []; contextBridge.exposeInMainWorld("NX2Android", { ask: (id, op, arg) => { seen.push([id, op, arg]); }, seen: () => seen });`);
    const w = new BrowserWindow({ width: 412, height: 860, useContentSize: true, webPreferences: { preload: U + "/android.cjs", backgroundThrottling: false, sandbox: true, contextIsolation: true } });
    w.webContents.on("console-message", (e) => { if (/rror|refused/i.test(e.message)) { console.log("UI:", e.message); bad++; } });
    await w.loadURL(at + "/");
    const js = (c) => w.webContents.executeJavaScript(c, true), click = (t) => js(`[...document.querySelectorAll("button")].filter(x=>x.textContent.trim()===${JSON.stringify(t)}).pop()?.click()`), title = (t) => until(() => js(`[...document.querySelectorAll("h1")].some(h=>h.textContent===${JSON.stringify(t)})`));
    const shot = async (n) => { w.webContents.invalidate(); await sleep(250); if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/phone-${n}.png`, (await w.webContents.capturePage()).toPNG()); };
    await until(() => js(`!!document.querySelector(".app")`)); await sleep(600); await shot("first");
    if (!(await js(`[...document.querySelectorAll("h1")].some(h=>h.textContent==="Home")`))) await js(`nx2.call("connect","127.0.0.1")`).then((r) => r?.error && console.log("connect:", r.error));
    ok("connects to a console", await title("Home"), await js("document.body.innerText.slice(0,600)"));
    for (let i = 0; i < 2; i++) { await until(() => js(`!!document.querySelector(".dialog")`), 900); await js(`[...document.querySelectorAll(".dialog button")].find(b=>b.textContent==="Not now")?.click()`); await sleep(200); } await shot("home");
    const cols = () => js(`Math.round(document.querySelector(".side").getBoundingClientRect().width)`), seen = () => js(`document.querySelector(".nav .grow").getBoundingClientRect().width>20`), burger = () => js(`document.querySelector(".burger").click()`);
    ok("the menu is icons at the left", (await cols()) === 44 && !(await seen())); await burger(); await sleep(200); ok("its button shows the names", (await cols()) > 150 && await seen()); await shot("menu"); await click("Games"); await sleep(300); ok("they stay when a page opens", await seen()); await burger(); await sleep(200); ok("until the button is pressed again", (await cols()) === 44 && !(await seen()));
    const wide = {}; for (const t of ["Apps", "Store", "Games", "Saves", "Mods", "Cheats", "Backups", "Captures", "Files", "Storage", "Transfers", "kaiHEN", "Settings"]) { await click(t); await sleep(350); await shot(t); const n = await js(`[...document.querySelectorAll(".app,.main,.head,.side")].some(e=>e.scrollWidth>e.clientWidth+1)||document.documentElement.scrollWidth>innerWidth`); if (n) wide[t] = n; }
    { const nro = Buffer.alloc(0x2000); nro.write("NRO0", 0x10); nro.writeUInt32LE(0x2000, 0x18); nro.write("OUN0", 0x200); fs.mkdirSync(R + "/switch/A tool with a rather long name", { recursive: true }); fs.writeFileSync(R + "/switch/A tool with a rather long name/A tool with a rather long name.nro", nro);
      await js(`[...document.querySelectorAll(".nav")].find(x=>x.textContent.startsWith("Apps")).click()`); await title("Apps"); await js(`document.querySelector("[data-refresh]").click()`); ok("an app is listed", await until(() => js(`document.querySelectorAll(".shelf .name").length>0`)));
      await js(`document.querySelector('[aria-label="List view"]')?.click()`); await until(() => js(`!!document.querySelector("table.shelf tbody tr")`)); await shot("list");
      const cut = await js(`[...document.querySelectorAll("table.shelf button")].filter(b=>b.offsetWidth&&b.getBoundingClientRect().right>innerWidth-4).length`), name = await js(`document.querySelector("table.shelf .name").getBoundingClientRect().width`), n = await js(`document.querySelectorAll("table.shelf tbody tr").length`); ok("in a list every button is on the screen", n > 0 && cut === 0 && name > 90, JSON.stringify({ n, cut, name })); }
    ok("no page is wider than the phone", !Object.keys(wide).length, JSON.stringify(wide));
    await click("Files"); await until(() => js(`document.body.innerText.includes("one.txt")`)); await click("Send files"); let q; await until(async () => (q = (await js("NX2Android.seen()")).find((x) => x[1] === "pick"))); ok("Send files asks Android for files", q?.[2] === "files");
    if (q) await js(`nx2told(${JSON.stringify(q[0])}, ${JSON.stringify([U + "/storage/Download/from the phone.txt"])})`); ok("and sends them", await until(() => fs.existsSync(R + "/from the phone.txt") && fs.readFileSync(R + "/from the phone.txt", "utf8") === "phone"), await js("document.body.innerText.slice(0,500)"));
    ok("Android hears when it works", (await js("NX2Android.seen()")).some((x) => x[1] === "working"));
    ok("Back with nothing open leaves the app", (await js("nx2back()")) === false); await js(`dispatchEvent(new KeyboardEvent("keydown",{key:"k",ctrlKey:true,metaKey:false,bubbles:true}))`); if (await until(() => js(`!!document.querySelector("[role=dialog]")`), 2000)) { await js("nx2back()"); ok("Back closes a dialog", await until(() => js(`!document.querySelector("[role=dialog]")`), 2000)); } else ok("a dialog opens", false);
    const none = await js(`nx2.call("noSuchCall").then(r=>r.error)`); ok("an unknown call is refused", /did not answer/.test(none), none);
    { // the same console under another name, so the app has no token for it. FTP can read the card
      const srv = net.createServer((s) => { s.on("error", () => {}); let pasv, conn, rest = 0; const say = (t) => { if (!s.destroyed) s.write(t + "\r\n"); }; say("220 ready");
        s.on("data", async (d) => { for (const line of String(d).split("\r\n").filter(Boolean)) { const c = line.split(" ")[0], f = R + line.slice(c.length + 1);
          if (c === "USER") say("230 in"); else if (c === "FEAT") say("211-\r\n MLST type;size;\r\n211 end"); else if (c === "REST") { rest = Number(line.slice(5)); say("350 ok"); }
          else if (c === "EPSV") { pasv = net.createServer(); conn = new Promise((r) => pasv.once("connection", r)); await new Promise((r) => pasv.listen(0, "127.0.0.1", r)); say(`229 (|||${pasv.address().port}|)`); }
          else if (c === "MLSD" || c === "RETR") { const x = await conn; x.on("error", () => {}); pasv.close(); if (!fs.existsSync(f)) { x.destroy(); say("550 not there"); continue; } say("150 go");
            x.end(c === "RETR" ? fs.readFileSync(f).subarray(rest) : fs.readdirSync(f).map((n) => { const i = fs.statSync(f + "/" + n); return `type=${i.isDirectory() ? "dir" : "file"};size=${i.size}; ${n}\r\n`; }).join(""), () => say("226 done")); rest = 0; }
          else say("200 ok"); } }); });
      await new Promise((r) => srv.listen(28761, "127.0.0.1", r)); const state = async () => (await js("nx2.call('getState')")).ok;
      fs.mkdirSync(R + "/kaihen/plugins/nx2upload", { recursive: true }); fs.writeFileSync(R + "/kaihen/plugins/nx2upload/nx2upload.nso", "a newer one"); fs.writeFileSync(R + "/switch/nx2upload/data/helper.json", JSON.stringify({ version: "9.9.9", sha256: "0".repeat(64), size: 11 }));
      await js(`nx2.call("connect","localhost:28761")`); const st = await state(); ok("without a token, the helper stays closed", !!st.status && st.status.kind !== "nx2d" && st.status.services.nx2d, JSON.stringify(st.status)?.slice(0, 300));
      await click("Home"); ok("Home offers to let it in", await until(() => js(`[...document.querySelectorAll("button")].some(b=>b.textContent==="Let it in")`)), JSON.stringify([await js(`nx2.call("helper")`), (await state()).status, await js("document.body.innerText.slice(0,600)")]));
      { const f = R + "/switch/nx2upload/data/token"; fs.writeFileSync(f, "6".repeat(64)); const no = await js(`nx2.call("letIn")`); ok("a helper with an older token: it says what to do", /choose Restart/.test(no.error ?? ""), JSON.stringify(no)); await click("Home");
        ok("and Home says it too", await until(() => js(`/Restart the helper on the console/.test(document.body.innerText)`)), await js(`document.body.innerText.slice(0,500)`)); await shot("refused"); fs.writeFileSync(f, TOKEN); }
      const r = await js(`nx2.call("letIn")`); ok("let in with the token of the card", !r?.error && await until(async () => (await state()).status?.kind === "nx2d"), JSON.stringify(r)); ok("which stays as it was", fs.readFileSync(R + "/switch/nx2upload/data/token", "utf8") === TOKEN); srv.close(); }
  } catch (e) { console.log("DRIVER", e); bad++; }
  console.log(bad ? `BAD ${bad}` : "ALL OK"); end(bad ? 1 : 0);
});
