// The table of saves: before a game starts and the same through the helper as
// the computer uses it. npm run test:saves, after "make -C plugin host" and "npm run build". FONT: any .ttf file.
import { randomBytes } from "node:crypto"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
import { Nx2dClient } from "../dist/transport/frame.js"; import { autoSaves, backupFlow, dropFlow, flowSaves, gameSaves, withContent, readZip, undoRestore } from "../dist/core/saves.js";
const D = fileURLToPath(new URL("../", import.meta.url)); process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "nx2saves-")));
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, c ? "" : x); if (!c) bad++; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const limit = setTimeout(() => { console.log("FAIL took too long"); process.exit(1); }, 100_000);
const ID = "0400000000010000", HOME = "00000000000000a1", TOKEN = randomBytes(32).toString("hex"), GAME = `/games/Test Game [${ID}].nup`, SHOTS = process.env.SHOTS;
let port = 28771;
const put = (p, d, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); if (t) fs.utimesSync(p, t, t); }, read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };
// One game with a save of nx2-flow, played last, one of BreRun, and Ann's on HOME.
// Companion starts the helper at first, and takes no buttons meanwhile: each script begins with w.
const card = (name) => { const R = `${process.cwd()}/${name}`;
  put(R + "/kaihen/plugins/nx2upload/nx2upload.nso", "x"); put(R + "/switch/nx2upload/data/token", TOKEN); put(R + GAME, "nup"); put(R + "/switch/nx2upload/nx2-game.nro", "loader");
  put(`${R}/nx2-flow/${ID}/save/sub/main.sav`, "flow", 1791000000); put(`${R}/switch/nx2-brerun/contents/${ID.toUpperCase()}/saves/direct/slot-1/main.sav`, "brerun", 1780000000);
  put(`${R}/.console/${ID}/Ann/main.sav`, "home"); put(`${R}/.console/${ID}/.Ann`, HOME); put(`${R}/.saves/${HOME}/info`, `${ID} 1 1048576 1048576 Ann`); put(`${R}/.saves/${HOME}/data/main.sav`, "home"); return R; };
const run = async (R, script, name) => { const out = `${process.cwd()}/out-${path.basename(R)}-${port}`; fs.mkdirSync(out); const p = spawn(D + "plugin/build/nx2app-host", [R, process.env.FONT, out, script], { env: { ...process.env, PORT: String(port++), USB_PORT: String(port++) } });
  let t = ""; for (const s of [p.stdout, p.stderr]) s.on("data", (b) => { t += b; }); const code = await new Promise((r) => p.on("exit", r));
  if (SHOTS && name) for (const f of fs.readdirSync(out)) fs.copyFileSync(`${out}/${f}`, `${SHOTS}/${name}-${f}`); return { code, t }; };
const NRO = Buffer.alloc(0x2000); NRO.write("NRO0", 0x10); NRO.writeUInt32LE(0x2000, 0x18); NRO.write("OUN0", 0x200); // enough to be listed as a Switch 2 app
const flow = (R, p) => read(`${R}/nx2-flow/${ID}/${p}`), PLAYED = `launch game ${GAME}`, OPEN = "wdr..a..";
await Promise.all([
  async () => { const R = card("touch"); for (let i = 10; i < 40; i++) put(`${R}/switch/app${i}/app${i}.nro`, NRO); const at = (r) => Number(/launch \S*app(\d\d)\.nro/.exec(r.t)?.[1] ?? 0);
    // the finger starts on a button: that must not press it
    const one = await run(R, "wdd..m918 600 250a.."); ok("after a finger scrolled, the first button only shows the chosen row", at(one) === 0, one.t.slice(-600));
    const r = await run(R, "wdd..m918 600 250sasa..", "swipe"); ok("a finger that moves scrolls the apps and opens none", at(r) > 14, r.t.slice(-600)); },
  async () => { const R = card("tap"); for (let i = 10; i < 40; i++) put(`${R}/switch/app${i}/app${i}.nro`, NRO); const r = await run(R, "wdd..m918 600 250m918 250 700m918 250 700t918 197..", "tap"); ok("back at the top, a finger that stays in place opens the first app", /launch \S*app10\.nro/.test(r.t), r.t.slice(-600)); },
  async () => { const R = card("newest"), r = await run(R, OPEN + "sa..", "table"); ok("the save played last comes first, and is played", r.code === 0 && r.t.includes(PLAYED) && flow(R, "save/sub/main.sav") === "flow", r.t.slice(-600)); ok("with a copy of it first", flow(R, "save-backups/0001/sub/main.sav") === "flow"); },
  async () => { const R = card("home"), r = await run(R, OPEN + "da.."); ok("HOME's save is copied and played", r.code === 0 && r.t.includes(PLAYED) && flow(R, "save/main.sav") === "home" && flow(R, "save.who") === "Ann", r.t.slice(-600)); ok("the other one stays in the table", flow(R, "save-slots/0001/sub/main.sav") === "flow");
    const b = await run(R, OPEN + "dsa..", "slots"); ok("and can be played again", b.t.includes(PLAYED) && flow(R, "save/sub/main.sav") === "flow" && flow(R, "save-slots/0002/main.sav") + flow(R, "save-slots/0001/main.sav") !== "nullnull", b.t.slice(-600)); },
  async () => { const R = card("none"), r = await run(R, OPEN + "dddsa..", "new"); ok("without a save", r.t.includes(PLAYED) && !fs.existsSync(`${R}/nx2-flow/${ID}/save`) && flow(R, "save-slots/0001/sub/main.sav") === "flow", r.t.slice(-600)); },
  async () => { const R = card("brerun"), r = await run(R, OPEN + "dda.."); ok("BreRun's save is copied and played", r.t.includes(PLAYED) && flow(R, "save/main.sav") === "brerun" && read(`${R}/switch/nx2-brerun/contents/${ID.toUpperCase()}/saves/direct/slot-1/main.sav`) === "brerun", r.t.slice(-600)); },
  async () => { const R = card("delete"), r = await run(R, OPEN + "s.rra..sla...", "page"); ok("deleted in the table: it goes to the backups", r.code === 0 && flow(R, "save/sub/main.sav") === null && flow(R, "save-backups/0001/sub/main.sav") === "flow", r.t.slice(-600)); },
  async () => { const R = card("cancel"); await run(R, OPEN + ".rra..a..."); ok("Cancel is chosen at first", flow(R, "save/sub/main.sav") === "flow"); },
  async () => { const R = card("tohome"), r = await run(R, OPEN + ".ra..la" + "w".repeat(3) + "s", "done"); ok("copied to HOME", read(`${R}/.saves/${HOME}/data/sub/main.sav`) === "flow" && read(`${R}/.saves/${HOME}/data/main.sav`) === null, r.t.slice(-600)); ok("with a copy of the one before", fs.existsSync(`${R}/switch/nx2upload/data/saves/before-${HOME}.nxs`)); },
  async () => { const R = card("clear"), r = await run(R, OPEN + ".dra..la" + "w".repeat(3)); ok("HOME's save is deleted, with a copy", fs.existsSync(`${R}/.saves/${HOME}/data`) && read(`${R}/.saves/${HOME}/data/main.sav`) === null && fs.existsSync(`${R}/switch/nx2upload/data/saves/before-${HOME}.nxs`), r.t.slice(-600)); },
  // The computer replaces Companion while it is open, and its version stays the same.
  async () => { const R = card("renewed"), own = R + "/switch/nx2upload/nx2upload.nro"; put(own, "old", 1780000000); setTimeout(() => { put(own + ".new", "new", 1791000000); fs.renameSync(own + ".new", own); }, 2000); const r = await run(R, "w".repeat(7) + "sa..", "renewed"); ok("a new Companion on the card: the open one offers it", r.code === 0 && r.t.includes("launch /switch/nx2upload/nx2upload.nro"), r.t.slice(-600)); },
  async () => { const R = card("again"), own = R + "/switch/nx2upload/nx2upload.nro"; put(own, "old", 1780000000); setTimeout(() => { put(own + ".new", "new", 1791000000); fs.renameSync(own + ".new", own); }, 2000); const r = await run(R, "wwwra..www", "again"); ok("the helper restarted after an update: the new Companion opens by itself", r.t.includes("launch /switch/nx2upload/nx2upload.nro"), r.t.split("=====")[0].slice(-600) + (read(R + "/switch/nx2upload/data/app.log") ?? "").slice(-1500)); },
  async () => { const R = card("theme"), color = (i, x, y) => { const b = fs.readFileSync(`${process.cwd()}/${fs.readdirSync(".").find((d) => d.startsWith("out-theme"))}/0${i}.ppm`); return [...b.subarray(b.length - 1280 * 720 * 3 + (y * 1280 + x) * 3).subarray(0, 3)].join(); };
    await run(R, "wscsddscs", "theme"); const all = [1, 2, 3, 4].map((i) => color(i, 1275, 4)); ok("Companion follows the console's theme while it is open", all.join(" ") === "22,24,28 244,245,246 244,245,246 22,24,28", all.join(" ")); },
  async () => { const R = card("choose"), F = R + "/switch/nx2upload/data/theme", color = (i) => { const b = fs.readFileSync(`${process.cwd()}/${fs.readdirSync(".").filter((d) => d.startsWith("out-choose-")).sort().at(-1)}/0${i}.ppm`); return [...b.subarray(b.length - 1280 * 720 * 3 + (4 * 1280 + 1275) * 3).subarray(0, 3)].join(); }, D = "22,24,28", L = "244,245,246";
    await run(R, "wrddsascasas", "choose"); const all = [1, 2, 3, 4].map((i) => color(i)).join(" "); ok("Theme on Home: the console's, light, dark, the console's, at once", all === [D, L, D, L].join(" ") && !fs.existsSync(F), all + " " + read(F));
    await run(R, "wrdda.", "choosea"); const kept = String(read(F)); await run(R, "ws", "chooseb"); ok("and it is kept", kept === "light" && color(1) === L, kept + " " + color(1)); },
  async () => { const R = card("same"), own = R + "/switch/nx2upload/nx2upload.nro"; put(own, "old", 1780000000); const r = await run(R, "w".repeat(7) + "sa..", "same"); ok("the same file: nothing is offered", !r.t.includes("launch /switch"), r.t.slice(-600)); },
].map((f) => f()));

const R = card("helper"), civ = "00000000000000c7", P = port++; put(`${R}/.saves/${civ}/info`, "0100c3601518c000 1 1048576 1048576 Ann"); put(`${R}/.saves/${civ}/data/x`, "civ"); put(`${R}/nx2-flow/0100c3601518c000/save/x`, "other");
const h = spawn(D + "plugin/build/nx2d-host", [R, String(P)], { stdio: ["ignore", "ignore", "pipe"] }); let err = ""; h.stderr.on("data", (b) => { err += b; });
const t = await (async () => { for (let n = 0; ; n++) { const c = new Nx2dClient({ host: "127.0.0.1", port: P, token: TOKEN }); try { await c.connect(); return c; } catch (e) { await c.close(); if (n > 40) throw e; await sleep(100); } } })();
const no = (f) => f.then(() => false, () => true), data = (p) => read(`${R}/.saves/${HOME}/data/${p}`);
const l = await flowSaves(t, "zips"), mine = l.find((s) => s.app === ID && s.origin === "nx2-flow"), br = l.find((s) => s.origin === "BreRun");
ok("the helper lists the saves on the card", l.length === 3 && mine?.used && mine.bytes === 4 && mine.saved === 1791000000 && br?.path.endsWith("/slot-1"), JSON.stringify(l)); ok("and when HOME's were saved", (await t.saves())[0].saved > 0);
ok("a save on the card is backed up", (await readZip(await backupFlow(t, "zips", mine))).some((i) => i.path === "sub/main.sav" && String(i.data) === "flow"));
await t.saveFrom(HOME, br.path); ok("BreRun's save goes to HOME", data("main.sav") === "brerun"); await undoRestore(t, HOME); ok("and back", data("main.sav") === "home");
ok("no other folder", (await no(t.saveFrom(HOME, "/games"))) && (await no(t.saveFrom(HOME, `/nx2-flow/${ID}/save/../../../games`))) && (await no(t.saveFrom(HOME, "/nx2-flow/0100c3601518c000/save"))) && data("main.sav") === "home");
await t.saveClear(HOME); ok("deleted", data("main.sav") === null); ok("not twice: the copy stays", await no(t.saveClear(HOME))); await undoRestore(t, HOME); ok("and it comes back", data("main.sav") === "home");
ok("Civilization VII's save is never changed", (await no(t.saveClear(civ))) && (await no(t.saveFrom(civ, "/nx2-flow/0100c3601518c000/save"))) && read(`${R}/.saves/${civ}/data/x`) === "civ");
// Automatic backups: only what changed, no copy twice, ten at most, and never one of the user's own.
{ let kept = {}, day = 0; const store = { load: () => structuredClone(kept), save: (v) => { kept = structuredClone(v); } }, zips = () => fs.readdirSync("auto", { recursive: true }).filter((f) => f.endsWith(".zip")).map((f) => path.join("auto", f));
  const go = (yes = () => true) => autoSaves(t, "auto", store, yes, () => {}, () => new Date(2026, 0, 1, 0, 0, day++));
  const FLOW = `${R}/nx2-flow/${ID}/save/sub/main.sav`, change = (text, at) => put(FLOW, text, at), all = await go();
  ok("every save is backed up by itself", all.copied === all.total && all.safe === all.total && !all.failed.length && zips().length === all.total, JSON.stringify(all));
  ok("nothing changed: no new copy", (await go()).copied === 0 && zips().length === all.total);
  change("flow", 1791000100); ok("saved again with the same content: no new copy", (await go()).copied === 0 && zips().length === all.total);
  change("flow2", 1791000200); const idle = await go(() => false); ok("the user is busy: it waits", idle.copied === 0 && idle.safe === all.total - 1, JSON.stringify(idle));
  const next = await go(); ok("a changed save gets one new copy", next.copied === 1 && zips().length === all.total + 1, JSON.stringify(next));
  const own = path.join(path.dirname(Object.values(kept).find((k) => k.files.length === 2).files[0]), "mine.zip"); put(own, "mine");
  for (let i = 0; i < 12; i++) { change(`flow ${i}`, 1791000300 + i); await go(); }
  const files = Object.values(kept).find((k) => k.files.length > 2).files; ok("the newest ten stay, and the user's own", files.length === 10 && files.every((f) => fs.existsSync(f)) && zips().length === all.total - 1 + 10 + 1 && read(own) === "mine", String(zips().length));
  ok("the newest has what was saved last", (await readZip(files[0])).some((i) => String(i.data) === "flow 11"));
  // a folder without files, and a save that the console made when a game was first opened
  fs.mkdirSync(`${R}/nx2-flow/0400000000020000/save`, { recursive: true }); put(`${R}/.saves/00000000000000e1/info`, "0400000000030000 1 1048576 1048576 Ann"); fs.mkdirSync(`${R}/.saves/00000000000000e1/data`, { recursive: true }); put(`${R}/Named Game [0400000000040000].nup`, "nup"); put(`${R}/nx2-flow/0400000000040000/save/a`, "a");
  const say = t.appInfo; t.appInfo = async (a) => { if (a.toLowerCase() === "0400000000040000") throw new Error("the console has no name for this game"); return say.call(t, a); };
  const more = await go(), shown = withContent(await gameSaves(t, "auto"), await flowSaves(t, "auto"), kept, new Date(2026, 0, 1)), apps = [...shown.home, ...shown.card].map((s) => s.app);
  ok("empty saves are not counted, backed up or listed", more.copied === 1 && more.safe === more.total && !more.failed.length && !apps.includes("0400000000020000") && !apps.includes("0400000000030000") && apps.includes(ID), JSON.stringify([more, apps, kept]));
  ok("a game that the console cannot name has the name of its file", shown.card.find((s) => s.app === "0400000000040000")?.title === "Named Game", JSON.stringify(shown.card)); fs.rmSync(`${R}/nx2-flow/0400000000040000`, { recursive: true }); fs.rmSync(`${R}/nx2-flow/0400000000020000`, { recursive: true }); fs.rmSync(`${R}/.saves/00000000000000e1`, { recursive: true });
  fs.rmSync(files[0]); ok("a copy that is gone is made again", (await go()).copied === 1); ok("the console's saves are as before", data("main.sav") === "home" && read(FLOW) === "flow 11"); change("flow", 1791000000); }
await dropFlow(t, mine); ok("the computer deletes to the same place", flow(R, "save-backups/0001/sub/main.sav") === "flow" && !fs.existsSync(`${R}/nx2-flow/${ID}/save`)); ok("not BreRun's", await no(dropFlow(t, br)));
await t.close(); h.kill("SIGTERM"); const code = await new Promise((r) => h.on("exit", r)); ok("the helper ends well", code === 0, err.slice(0, 4000));
clearTimeout(limit); console.log(bad ? "BAD " + bad : "saves ALL OK"); process.exit(bad ? 1 : 0);
