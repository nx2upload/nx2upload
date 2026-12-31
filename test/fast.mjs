// Faster transfers: SW2Transfer's server inside the helper. npm run test:fast, after "make -C plugin host"
// and "npm run build". Its password is not asked for from 127.0.0.1, so this uses the computer's own address.
import { tidy } from "./tidy.mjs";
import { randomBytes } from "node:crypto"; import fs from "node:fs"; import net from "node:net"; import os from "node:os"; import path from "node:path";
import { spawn } from "node:child_process"; import { Readable, Writable } from "node:stream"; import { fileURLToPath } from "node:url"; import { crc32 } from "node:zlib";
import { FastClient } from "../dist/transport/fast.js"; import { CardTransport } from "../dist/transport/card.js"; import { setFast, helperState } from "../dist/core/plugins.js";
const D = fileURLToPath(new URL("../", import.meta.url)); process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "nx2fast-")));
tidy(process.cwd());
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, x); if (!c) bad++; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(50)) if (await f()) return true; return false; };
const H = Object.values(os.networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal)?.address; if (!H) throw new Error("this computer has no address");
const R = process.cwd() + "/card", HP = 28741, FP = 28742, TOKEN = randomBytes(32).toString("hex"), U = `http://${H}:${FP}`;
for (const d of ["/switch/nx2upload/data", "/Nintendo", "/up"]) fs.mkdirSync(R + d, { recursive: true });
fs.writeFileSync(R + "/switch/nx2upload/data/token", TOKEN); fs.writeFileSync(R + "/Nintendo/x.bin", "secret");
const start = (env = {}) => { const p = spawn(D + "plugin/build/nx2d-host", [R, String(HP)], { env: { ...process.env, FAST_PORT: String(FP), ...env }, stdio: ["ignore", "inherit", "pipe"] }); p.err = ""; p.stderr.on("data", (b) => { p.err += b; }); p.done = new Promise((r) => p.on("exit", (code) => r(code))); return p; };
const client = async () => { for (let n = 0; ; n++) { const c = new FastClient({ host: H, port: HP, token: TOKEN }); try { await c.connect(); return c; } catch (e) { await c.close(); if (n > 40) throw e; await sleep(100); } } };
const stop = async (p) => { p.kill("SIGTERM"); const c = await Promise.race([p.done, sleep(15000).then(() => "hangs")]); if (c === "hangs") p.kill("SIGKILL"); return `${c}${p.err ? " " + p.err.slice(0, 6000) : ""}`; };
// On a computer SW2Transfer also writes its log to the error output, so only a report of the checks built in counts.
const clean = async (n) => { const r = await stop(h), good = /^0( |$)/.test(r) && !/Sanitizer|runtime error/.test(r); ok(n, good, good ? "" : r); };
const N = 96 * 1024 * 1024 + 4321, big = randomBytes(N), from = (at = 0) => Readable.from((function* () { for (let i = at; i < N; i += 65536) yield big.subarray(i, Math.min(N, i + 65536)); })());
const log = () => fs.readFileSync(R + "/switch/nx2upload/data/helper.log", "utf8"), card = (p) => fs.readFileSync(R + p);
const limit = setTimeout(() => { console.log("FAIL took too long\n" + log().slice(-3000)); process.exit(1); }, 150_000);

let h = start(), t = await client();
ok("on by itself", await until(async () => (await t.sysinfo()).fast === "on"));
const pw = (await helperState(t, null)).fast; ok("with a password of its own", /^[a-z0-9]{12}$/.test(pw ?? "")); await t.close(); await clean("ends cleanly");

h = start(); t = await client(); ok("runs", await until(async () => (await t.sysinfo()).fast === "on"), JSON.stringify(await t.sysinfo()));
ok("its web page and command line", /<html/i.test(await (await fetch(U)).text()) && /python/i.test(await (await fetch(U + "/sw2xfer.py")).text()));
ok("asks for the password", (await fetch(U + "/api/list?path=/")).status === 401 && (await fetch(U + "/dl/switch/nx2upload/data/fast")).status === 401);
const wrong = await fetch(U + "/api/login", { method: "POST", headers: { "X-SW2-Password": "wrongwrong" } }); ok("not any password", !(await wrong.json()).token);
const bearer = (await (await fetch(U + "/api/login", { method: "POST", headers: { "X-SW2-Password": pw } })).json()).token, web = (p, o = {}) => fetch(U + p, { ...o, headers: { Authorization: `Bearer ${bearer}` } });
ok("the right one", !!bearer && (await web("/api/list?path=/")).status === 200);
{ const put = async (p) => { await web(`/ul${p}?offset=0&total=3`, { method: "PUT", body: "abc" }).catch(() => {}); };
  await put("/Nintendo/new.bin"); await put("/switch/nx2upload/data/token"); await web("/api/delete?path=/Nintendo/x.bin", { method: "POST" }).catch(() => {}); await web("/api/delete?path=/kaihen", { method: "POST" }).catch(() => {});
  ok("/Nintendo and the token are closed", !fs.existsSync(R + "/Nintendo/new.bin") && String(card("/Nintendo/x.bin")) === "secret" && String(card("/switch/nx2upload/data/token")) === TOKEN && (await web("/dl/switch/nx2upload/data/token")).status >= 400 && (await web("/dl/switch/nx2upload/data/fast.json")).status >= 400);
  await put("/up/web.txt"); ok("a file from the browser", await until(() => fs.existsSync(R + "/up/web.txt") && String(card("/up/web.txt")) === "abc")); }
{ const say = async (lines) => { const s = net.connect(FP + 1, H); let got = ""; s.on("data", (b) => { got += b; }); s.on("error", () => {}); for (const l of lines) { await sleep(250); s.write(l + "\r\n"); } await sleep(400); s.destroy(); return got; };
  const a = await say(["USER x", "PASS wrongwrong", "PWD"]), b = await say(["USER x", `PASS ${pw}`, "PWD", "SIZE /up/web.txt", "SIZE /switch/nx2upload/data/token", "DELE /Nintendo/x.bin"]);
  ok("FTP, with the password only", !/^257/m.test(a) && /^257/m.test(b) && /^213 3/m.test(b) && !/^213 64/m.test(b) && fs.existsSync(R + "/Nintendo/x.bin"), b.replace(/\r\n/g, " | ")); }

let t0 = Date.now(), last = 0; const speed = () => `${((N / 1e6 / (Date.now() - t0)) * 1000).toFixed(0)} MB/s`;
let c = await t.put("/up/big.bin", from(), N, { size: N, onProgress: (n) => { last = n; } }); ok("96 MB up", c === crc32(big) && last === N && card("/up/big.bin").equals(big) && !fs.existsSync(R + "/up/big.bin.s2xpart"), speed());
ok("it went the fast way", !!t.many); ok("the helper checks it at once", (await t.hash("/up/big.bin")).crc32 === crc32(big));
t0 = Date.now(); const got = []; await t.get("/up/big.bin", new Writable({ write(b, _e, cb) { got.push(Buffer.from(b)); cb(); } }), { size: N }); ok("and down", Buffer.concat(got).equals(big), speed());
await t.del("/up/big.bin"); ok("and deleted at once", !fs.existsSync(R + "/up/big.bin"));
// paused, then continued the same way and the helper's own way
for (const own of [false, true]) {
  const ac = new AbortController(), slow = Readable.from((async function* () { for (let i = 0; i < N; i += 65536) { if (i > N / 3) await sleep(2); yield big.subarray(i, Math.min(N, i + 65536)); } })());
  const r = await t.put("/up/cut.bin", slow, N, { size: N, signal: ac.signal, onProgress: (n) => { if (n > N / 2) ac.abort(); } }).then(() => "done", (e) => e.name);
  const part = await t.partialSize("/up/cut.bin"); ok("paused: what is there has no gap", r === "AbortedError" && part > N / 4 && part < N && card("/up/cut.bin.s2xpart").equals(big.subarray(0, part)), `${r} ${part}`);
  if (own) t.restUntil = Date.now() + 60_000;
  await t.put("/up/cut.bin", from(part), N, { size: N, offset: part }); ok(own ? "continued by the helper alone" : "continued", card("/up/cut.bin").equals(big)); await t.del("/up/cut.bin"); t.restUntil = 0;
}
{ const e = await t.put("/Nintendo/big.bin", from(), N, { size: N }).then(() => "sent", (x) => x.message); ok("a protected folder stays closed", e !== "sent" && !fs.readdirSync(R + "/Nintendo").some((f) => f.startsWith("big")), e); t.restUntil = 0; }
await setFast(t, false); await t.close(); await clean("ends cleanly after all that"); { const o = R + "/switch/nx2upload/data/fast.off", b = fs.readFileSync(o); fs.rmSync(o); const x = new CardTransport(R); await setFast(x, false); ok("turned off before the first start, it stays off", fs.readFileSync(o).length === 12); fs.writeFileSync(o, b); } ok("nothing is left behind", !fs.existsSync(R + "/switch/nx2upload/data/fast.starting") && !log().includes(pw));

h = start(); t = await client(); ok("off again", (await t.sysinfo()).fast === "off"); await t.put("/up/big.bin", from(), N, { size: N }); ok("the helper alone still works", card("/up/big.bin").equals(big) && !t.many);
await setFast(t, true); ok("the same password comes back", (await helperState(t, null)).fast === pw); await t.close(); await stop(h);
// the helper was killed soon after the start: next time it runs without
h = start(); t = await client(); await until(async () => (await t.sysinfo()).fast === "on"); h.kill("SIGKILL"); await h.done; await t.close();
h = start(); t = await client(); await sleep(800); ok("after a crash it stays off, and the helper runs", (await t.sysinfo()).fast === "failed" && (await t.list("/")).length > 0);
await setFast(t, false); await setFast(t, true); await t.close(); await stop(h); h = start(); t = await client(); ok("until it is turned on again", await until(async () => (await t.sysinfo()).fast === "on")); await t.close(); await clean("and ends cleanly");
ok("SW2Transfer's log is part of the helper's, and no file of its own", /sw2: /.test(log()) && ![...fs.readdirSync("."), ...fs.readdirSync(R)].some((n) => /log/.test(n)), fs.readdirSync(".").join());
clearTimeout(limit); if (bad) console.log(log().split("\n").slice(-60).join("\n")); console.log(bad ? `BAD ${bad}` : "fast ALL OK"); process.exit(bad ? 1 : 0);
