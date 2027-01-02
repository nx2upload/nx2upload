// Save data of the games on the console, read and replaced by the helper (plugin/source/saves.c).
// A backup on this computer is a plain ZIP of the save's files, as other save managers write it.
import { createHash } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import yauzl from "yauzl";
import { CardSave, ConsoleGame, ConsoleSave, Nx2dClient } from "../transport/frame.js";
import { DirEntry, EntryType } from "../transport/types.js";
import { readSmall, safeLocalName } from "./files.js";
import { errorOf, log } from "./log.js";
import { JsonStore } from "./store.js";

const DIR = "/switch/nx2upload/data/saves", MAX = 1024 ** 3;
/** path without a leading slash; data null = a folder. */
interface Item { path: string; data: Buffer | null }
export interface SaveBackup { file: string; name: string; created: number; bytes: number }
export interface GameSave extends ConsoleSave { /** The console made it when the game was first opened, and nothing was saved yet. */ empty?: boolean; title: string; icon: string | null; backups: SaveBackup[] }
/** A save that nx2-flow or BreRun keeps on the card. used: the one that nx2-flow loads. */
export interface FlowSave extends CardSave { title: string; icon: string | null; backups: SaveBackup[]; used: boolean }

// ---- the helper's archive ----

export function readArchive(b: Buffer): Item[] {
  const broken = (): never => { throw new Error("The copy of the save arrived damaged. Try again."); };
  if (b.length < 41 || b.toString("latin1", 0, 8) !== "NX2SAVE1" || !createHash("sha256").update(b.subarray(0, -32)).digest().equals(b.subarray(-32))) broken();
  const out: Item[] = [], end = b.length - 33;
  let at = 8;
  while (at < end) {
    const type = b[at], n = b.readUInt16LE(at + 1), size = Number(b.readBigUInt64LE(at + 3));
    const path = b.toString("utf8", at + 11, at + 11 + n);
    at += 11 + n;
    if (at + size > end || !path.startsWith("/")) broken();
    out.push({ path: path.slice(1), data: type === 1 ? null : b.subarray(at, at + size) });
    at += size;
  }
  return out;
}
export function writeArchive(items: Item[]): Buffer {
  const out: Buffer[] = [Buffer.from("NX2SAVE1")];
  for (const i of items) {
    const p = Buffer.from("/" + i.path), h = Buffer.alloc(11);
    h[0] = i.data ? 2 : 1;
    h.writeUInt16LE(p.length, 1);
    h.writeBigUInt64LE(BigInt(i.data?.length ?? 0), 3);
    out.push(h, p, ...(i.data ? [i.data] : []));
  }
  out.push(Buffer.from([0]));
  const b = Buffer.concat(out);
  return Buffer.concat([b, createHash("sha256").update(b).digest()]);
}

// ---- ZIP ----

export function writeZip(items: Item[], now = new Date()): Buffer {
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  const out: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const i of items) {
    const name = Buffer.from(i.path + (i.data ? "" : "/")), raw = i.data ?? Buffer.alloc(0), small = deflateRawSync(raw), pack = small.length < raw.length, data = pack ? small : raw;
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(pack ? 8 : 0, 4); h.writeUInt16LE(time, 6); h.writeUInt16LE(date, 8);
    h.writeUInt32LE(crc32(raw), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(raw.length, 18); h.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(i.data ? 0 : 0x10, 6); tail.writeUInt32LE(at, 10);
    list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), h, tail, name);
    out.push(Buffer.from("PK\x03\x04", "latin1"), h, name, data);
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(list), e = Buffer.alloc(22);
  if (items.length > 65_000) throw new Error("The save has too many files.");
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(items.length, 8); e.writeUInt16LE(items.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...out, dir, e]);
}
/** Reads a ZIP of a save. The description files that other save managers add are left out. */
export async function readZip(file: string): Promise<Item[]> {
  const zip = await yauzl.openPromise(file, { validateEntrySizes: true });
  const out: Item[] = [], seen = new Set<string>();
  let total = 0;
  try {
    for await (const e of zip.eachEntry()) {
      const dir = e.fileName.endsWith("/"), path = e.fileName.replace(/\/$/, "");
      if (/^\.?nx_save_meta\.bin$|^\.sfmeta/i.test(path) || path.startsWith("__MACOSX/") || basename(path) === ".DS_Store") continue;
      if (!path || path.split("/").some((p) => !p || p === "." || p === "..") || /[\\:\0]/.test(path) || seen.has(path)) throw new Error("This ZIP has file names that cannot be in a save.");
      if (((e.externalFileAttributes >>> 16) & 0xf000) === 0xa000) throw new Error("This ZIP has links in it.");
      seen.add(path);
      if ((total += e.uncompressedSize) > MAX || out.length > 20_000) throw new Error("This ZIP is too large for a save.");
      if (dir) { out.push({ path, data: null }); continue; }
      const c: Buffer[] = [];
      for await (const b of await zip.openReadStreamPromise(e)) c.push(b as Buffer);
      const data = Buffer.concat(c);
      if (crc32(data) !== e.crc32) throw new Error("This backup is damaged.");
      out.push({ path, data });
    }
  } finally { zip.close(); }
  if (!out.some((i) => i.data)) throw new Error("There is no save in this ZIP.");
  // Folders first, and every one named: other programs leave them out.
  const dirs = new Set<string>();
  for (const i of out) { const p = i.path.split("/"); if (i.data) p.pop(); while (p.length) { dirs.add(p.join("/")); p.pop(); } }
  if (out.some((i) => i.data && dirs.has(i.path))) throw new Error("This ZIP has file names that cannot be in a save.");
  return [...[...dirs].sort().map((path) => ({ path, data: null })), ...out.filter((i) => i.data)];
}

// ---- names, backups ----

/** The console's own record of a game: names in 16 or 32 languages, then the icon. */
let shrink: ((b: Buffer) => Buffer | null) | undefined;
export interface AppInfo { /** The icon was checked: it is not cut off. */ whole?: boolean; title: string | null; icon: string | null; version: string | null; publisher: string | null; /** The installed version that this was read for. */ of?: number }
export function readAppInfo(b: Buffer): AppInfo {
  let names = b.subarray(0, 0x3000);
  try { if (b[0x3215] === 1) names = inflateRawSync(b.subarray(2, 2 + b.readUInt16LE(0)), { maxOutputLength: 0x10000 }); } catch { names = Buffer.alloc(0); }
  let title: string | null = null, publisher: string | null = null;
  const text = (s: Buffer): string | null => { const end = s.indexOf(0); return s.toString("utf8", 0, end < 0 ? s.length : end).trim() || null; };
  for (let at = 0; !title && at + 0x300 <= names.length; at += 0x300) { title = text(names.subarray(at, at + 0x200)); publisher = text(names.subarray(at + 0x200, at + 0x300)); }
  // An icon that was cut off on its way shows as half a picture, so it only counts when it is whole.
  const raw = b.subarray(0x4000);
  let icon: Buffer | null = raw[0] === 0xff && raw[1] === 0xd8 && raw.lastIndexOf(Buffer.from([0xff, 0xd9])) >= raw.length - 4096 ? raw : null;
  if (icon && shrink) icon = shrink(icon) ?? icon;
  const v = b.subarray(0x3060, 0x3070), end = v.indexOf(0);
  return { title, publisher, version: v.toString("utf8", 0, end < 0 ? 16 : end).replace(/[^\x20-\x7e]/g, "").trim() || null, icon: icon ? `data:image/jpeg;base64,${icon.toString("base64")}` : null, whole: true };
}
export const savesRoot = (backups: string): string => join(backups, "Game saves");
/** The name that a game had when a save of it was backed up. */
async function nameOnDisk(root: string, app: string): Promise<string> {
  for (const d of await readdir(root).catch(() => [] as string[])) { const m = /^(.+) \[([0-9a-f]{16})\]$/i.exec(d); if (m && m[2].toLowerCase() === app.toLowerCase() && !/^Game [0-9a-f]{16}$/i.test(m[1])) return m[1]; }
  return "";
}
const STAMP = /^(\d{4})-(\d\d)-(\d\d) (\d\d)\.(\d\d)\.(\d\d) /;
/** When a backup was made. Its name says it: the file's own date changes when the folder is copied. */
export const madeAt = (name: string, mtime: number): number => { const x = STAMP.exec(name); return x ? new Date(+x[1], +x[2] - 1, +x[3], +x[4], +x[5], +x[6]).getTime() : mtime; };
async function backupsOf(root: string, app: string): Promise<SaveBackup[]> {
  const out: SaveBackup[] = [];
  for (const d of await readdir(root).catch(() => [] as string[])) {
    if (!d.toLowerCase().endsWith(`[${app}]`)) continue;
    for (const f of await readdir(join(root, d))) if (/\.zip$/i.test(f)) { const s = await stat(join(root, d, f)); out.push({ file: join(root, d, f), name: f.replace(/\.zip$/i, ""), created: madeAt(f, s.mtimeMs), bytes: s.size }); }
  }
  return out.sort((a, b) => b.created - a.created);
}

const info = new Map<string, AppInfo>();
let kept: JsonStore<Record<string, AppInfo>> | null = null;
/** Names and icons stay on this computer: the list opens at once, and a game card that is out of the slot keeps its name. */
export function keepNames(dataDir: string, small?: (b: Buffer) => Buffer | null): void {
  shrink = small;
  kept = new JsonStore(dataDir, "games.json", {});
  info.clear();
  asked.clear();
  for (const [k, v] of Object.entries(kept.load() ?? {})) if (/^[0-9a-f]{16}$/.test(k) && typeof v?.title === "string") info.set(k, v.whole ? v : { ...v, icon: null }); // older helpers cut large icons
}
/** Ask the console? Also once more in each session for a game that has a name but no icon. */
const asked = new Set<string>();
const lacks = (app: string): boolean => { const i = info.get(app); return !i?.title || (!i.icon && !asked.has(app)); };
const keep = (): void => { try { kept?.save(Object.fromEntries([...info].filter(([, v]) => v.title))); } catch (e) { log("names of games could not be kept", errorOf(e)); } };
/**
 * Names the card already knows, for games the console will not name: files of games ("Name [ID].nup") in /games or beside it, and KaiCheat notes each game it has seen in
 * /kaihen/kaicheat/games/<ID>.name. Read once a refresh.
 */
async function cardNames(t: Nx2dClient, apps: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(), want = new Set(apps.map((a) => a.toUpperCase()));
  const add = (id: string, name: string): void => { const k = id.toUpperCase(), n = name.replace(/\s+/g, " ").trim().slice(0, 100); if (want.has(k) && n && !/^(0x)?[0-9a-f]{16}$/i.test(n) && !out.has(k)) out.set(k, n); };
  for (const dir of ["/games", "/"]) try { for (const e of (await t.stat(dir)).type === EntryType.Dir ? await t.list(dir) : []) { if (e.type !== EntryType.File) continue; const m = /^(.+?)\s*\[([0-9a-f]{16})\]/i.exec(e.name); if (m) add(m[2], m[1]); } } catch (e) { if (!t.alive) throw e; }
  for (const id of want) {
    if (out.has(id)) continue;
    const p = `/kaihen/kaicheat/games/${id}.name`;
    try { if ((await t.stat(p)).type === EntryType.File) add(id, (await readSmall(t, p, 4096)).toString("utf8")); } catch { /* not seen by KaiCheat */ }
  }
  return out;
}
/** Names of games by ID, as the saves page finds them: the console's, else the card's. */
export async function gameNames(t: Nx2dClient, apps: string[], known = false): Promise<Map<string, string>> {
  const out = new Map<string, string>(), ids = [...new Set(apps.map((a) => a.toLowerCase()))];
  for (const a of ids) {
    if (!known && !info.get(a)?.title) { try { info.set(a, readAppInfo(await t.appInfo(a))); } catch (e) { if (!t.alive) throw e; info.delete(a); } }
    const n = info.get(a)?.title; if (n) out.set(a.toUpperCase(), n);
  }
  const rest = ids.filter((a) => !out.has(a.toUpperCase()));
  if (rest.length) for (const [k, v] of await cardNames(t, rest)) out.set(k, v);
  return out;
}
/** How a list shows a game. named: false when only its ID is known. here: it is on the console. */
export interface Face { id: string; title: string; named: boolean; publisher: string | null; icon: string | null; here: boolean }
/** Names and covers for lists of games by ID. t: null without the helper, then only what this computer remembers. */
export async function faces(t: Nx2dClient | null, ids: string[], here: Set<string>, other: (id: string) => string | Promise<string>): Promise<Map<string, Face>> {
  const out = new Map<string, Face>(), names = t ? await gameNames(t, ids) : new Map<string, string>();
  if (t) keep();
  for (const x of ids) {
    const id = x.toLowerCase(), i = info.get(id), title = names.get(id.toUpperCase()) || i?.title || (await other(id));
    out.set(id, { id, title: title || `Game ${id.toUpperCase()}`, named: !!title, publisher: i?.publisher ?? null, icon: i?.icon ?? null, here: here.has(id) });
  }
  return out;
}
export interface HomeGame extends ConsoleGame { title: string; publisher: string | null; /** false: only its ID is known. */ named: boolean; icon: string | null; shown: string | null; /** Why it cannot be deleted. */ keep: string | null }
/** The games on the HOME Menu, with the names and icons that the console has for them. */
export async function homeGames(t: Nx2dClient): Promise<HomeGame[]> {
  const list = await t.games();
  let news = false;
  for (const g of list) { // an update can change the name, the icon and the version
    if (!lacks(g.id) && info.get(g.id)?.of === g.version) continue;
    asked.add(g.id);
    try { info.set(g.id, { ...readAppInfo(await t.appInfo(g.id)), of: g.version }); news = true; } catch (e) { if (!t.alive) throw e; log("games: the console has no name", { app: g.id, ...errorOf(e), stack: undefined }); }
  }
  if (news) keep();
  const names = await gameNames(t, list.map((g) => g.id), true), own = new Set((await t.titles()).map((x) => x.app.toLowerCase())), running = (await t.sysinfo()).runningApp.toLowerCase();
  return list.map((g) => {
    const i = info.get(g.id);
    const keep = g.id === "0100c3601518c000" ? "Its save starts kaiHEN" : own.has(g.id) ? "Installed by nx2upload: remove it on the Install tab" : g.id === running ? "It is running" : g.card && !g.nand && !g.sd ? "It is on a game card" : null;
    return { ...g, title: names.get(g.id.toUpperCase()) ?? `Game ${g.id.toUpperCase()}`, named: names.has(g.id.toUpperCase()), publisher: i?.publisher ?? null, icon: i?.icon ?? null, shown: i?.version ?? null, keep };
  }).sort((a, b) => a.title.localeCompare(b.title));
}
export async function gameSaves(t: Nx2dClient, root: string): Promise<GameSave[]> {
  const out: GameSave[] = [], list = await t.saves();
  for (const s of list) {
    if (!lacks(s.app)) continue;
    asked.add(s.app);
    try { info.set(s.app, readAppInfo(await t.appInfo(s.app))); } catch (e) { if (!t.alive) throw e; log("saves: the console has no name", { app: s.app, ...errorOf(e) }); if (!info.get(s.app)?.title) info.delete(s.app); }
  }
  keep();
  const missing = [...new Set(list.filter((s) => !info.get(s.app)?.title).map((s) => s.app))], names = missing.length ? await cardNames(t, missing) : new Map<string, string>();
  for (const s of list) {
    const i = info.get(s.app);
    out.push({ ...s, title: i?.title || names.get(s.app.toUpperCase()) || (await nameOnDisk(root, s.app)) || `Game ${s.app.toUpperCase()}`, icon: i?.icon ?? null, backups: await backupsOf(root, s.app) });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}
/** The saves on the card. Older helpers cannot list them: none. */
export async function flowSaves(t: Nx2dClient, root: string): Promise<FlowSave[]> {
  let list: CardSave[];
  try { list = await t.cardSaves(); } catch (e) { if (!t.alive) throw e; log("saves: none from the card", errorOf(e)); return []; }
  const ids = [...new Set(list.map((s) => s.app))], look = await faces(t, ids, new Set(), (id) => nameOnDisk(root, id)), kept = new Map<string, SaveBackup[]>();
  for (const id of ids) kept.set(id, await backupsOf(root, id));
  return list.map((s) => ({ ...s, title: look.get(s.app)!.title, icon: look.get(s.app)!.icon, backups: kept.get(s.app)!, used: /\/save$/i.test(s.path) }));
}
async function readFolder(t: Nx2dClient, root: string, dir = "", out: Item[] = [], depth = 0): Promise<Item[]> {
  if (depth > 32) throw new Error("The save has too many folders inside each other.");
  for (const e of await t.list(`${root}${dir && `/${dir}`}`)) {
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (e.type === EntryType.Dir) { out.push({ path, data: null }); await readFolder(t, root, path, out, depth + 1); continue; }
    const data = await fetchArchive(t, `${root}/${path}`);
    if (data.length !== e.size) throw new Error("The save changed while it was copied. Close the game, then try again.");
    out.push({ path, data });
  }
  return out;
}
export async function backupFlow(t: Nx2dClient, root: string, s: Pick<FlowSave, "app" | "title" | "user" | "path" | "origin">, now = new Date()): Promise<string> {
  return keepZip(root, s, flowName(s), await readFolder(t, s.path), now);
}
const flowName = (s: Pick<FlowSave, "user" | "path" | "origin">): string => `${s.user ? `${s.user} ` : ""}${s.origin}${/\d+$/.exec(s.path) ? ` ${/\d+$/.exec(s.path)![0]}` : ""}`;
/** Takes a save of nx2-flow out of use, as Companion does: into the game's save-backups, under the next free number. */
export async function dropFlow(t: Nx2dClient, s: Pick<FlowSave, "path" | "app" | "origin">): Promise<string> {
  const m = /^(\/nx2-flow\/[0-9a-f]{16})\/save(-slots\/\d{4})?$/i.exec(s.path);
  if (!m) throw new Error("Only saves of nx2-flow can be deleted here. Use BreRun for its own.");
  const dir = `${m[1]}/save-backups`;
  await t.mkdir(dir);
  const last = Math.max(0, ...(await t.list(dir)).map((e) => Number(/^\d{4}/.exec(e.name)?.[0] ?? 0)));
  if (last > 9998) throw new Error("The folder save-backups of this game is full.");
  const to = `${dir}/${String(last + 1).padStart(4, "0")}`;
  await t.rename(s.path, to);
  if ((await t.stat(`${s.path}.who`)).type === EntryType.File) await t.rename(`${s.path}.who`, `${to}.who`);
  return to;
}
async function fetchArchive(t: Nx2dClient, path: string): Promise<Buffer> {
  const c: Buffer[] = [], sink = new PassThrough();
  sink.on("data", (b: Buffer) => c.push(b));
  await t.get(path, sink);
  return Buffer.concat(c);
}
export async function backupSave(t: Nx2dClient, root: string, s: Pick<GameSave, "id" | "app" | "title" | "user">, now = new Date()): Promise<string> { return keepZip(root, s, s.user || "shared", await readSave(t, s.id), now); }
async function readSave(t: Nx2dClient, id: string): Promise<Item[]> {
  const tmp = `${DIR}/${id}.nxs`;
  try {
    await t.saveBackup(id, tmp);
    return readArchive(await fetchArchive(t, tmp));
  } finally { if (t.alive) await t.del(tmp).catch(() => {}); }
}
async function keepZip(root: string, s: { title: string; app: string }, who: string, items: Item[], now: Date): Promise<string> {
  if (!items.some((i) => i.data)) throw new Error("This save is empty.");
  const dir = join(root, safeLocalName(`${s.title} [${s.app}]`)), p = (n: number): string => String(n).padStart(2, "0");
  await mkdir(dir, { recursive: true });
  const name = safeLocalName(`${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}.${p(now.getSeconds())} ${who}`);
  let file = join(dir, `${name}.zip`);
  for (let n = 2; await stat(file).then(() => true, () => false); n++) file = join(dir, `${name} ${n}.zip`);
  await writeFile(`${file}.part`, writeZip(items, now), { flag: "w" });
  await readZip(`${file}.part`); // a backup that cannot be read is none
  await rename(`${file}.part`, file).catch(async (e: Error) => { await rm(`${file}.part`, { force: true }); throw e; });
  return file;
}
export async function restoreSave(t: Nx2dClient, id: string, file: string): Promise<void> {
  const b = writeArchive(await readZip(file)), tmp = `${DIR}/${id}-in.nxs`;
  try {
    await t.put(tmp, Readable.from([b]), b.length);
    await t.saveRestore(id, tmp);
  } finally { if (t.alive) await t.del(tmp).catch(() => {}); }
}
/** Puts back what a save was before the last restore. */
export const undoRestore = (t: Nx2dClient, id: string): Promise<void> => t.saveRestore(id, `${DIR}/before-${id}.nxs`);

// ---- SeedSwap saves ----
// SeedSwap (Hinoaaaaaf212/SeedSwap) runs Switch 1 games on the console and keeps each game's save on
// the SD card at <root>/saves/<id>/<user>, with the game's name in <root>/games/<id>/game.ini. New
// installs use /switch/seedswap, older ones /seedswap. These are plain files, so they are read and
// written over the file transport, with no help from the console-side plugin.
const SWAP_ROOTS = ["/switch/seedswap", "/seedswap"];
export interface SwapSave { app: string; user: string; title: string; icon: string | null; path: string; origin: "SeedSwap"; bytes: number; backups: SaveBackup[] }
async function folderSize(t: Nx2dClient, path: string, depth = 0): Promise<number> {
  if (depth > 32) return 0;
  let n = 0;
  for (const e of await t.list(path).catch(() => [])) n += e.type === EntryType.Dir ? await folderSize(t, `${path}/${e.name}`, depth + 1) : e.size;
  return n;
}
async function swapName(t: Nx2dClient, base: string, id: string): Promise<string> {
  try {
    const m = /^[ \t]*name[ \t]*=[ \t]*(.+?)[ \t\r]*$/im.exec((await readSmall(t, `${base}/games/${id}/game.ini`, 65536)).toString("utf8"));
    return m?.[1].slice(0, 80) || id;
  } catch { return id; }
}
/** The SeedSwap saves on the card. Empty when SeedSwap is not installed. */
export async function swapSaves(t: Nx2dClient, root: string): Promise<SwapSave[]> {
  const out: SwapSave[] = [];
  for (const base of SWAP_ROOTS) {
    let games: DirEntry[];
    try { games = await t.list(`${base}/saves`); } catch { continue; } // not this root, or none
    for (const g of games) {
      if (g.type !== EntryType.Dir) continue;
      const id = g.name, title = await swapName(t, base, id), backups = await backupsOf(root, id);
      let users: DirEntry[];
      try { users = await t.list(`${base}/saves/${id}`); } catch { continue; }
      for (const u of users) if (u.type === EntryType.Dir) { const path = `${base}/saves/${id}/${u.name}`; out.push({ app: id, user: u.name, title, icon: null, path, origin: "SeedSwap", bytes: await folderSize(t, path), backups }); }
    }
  }
  return out;
}
export async function backupSwap(t: Nx2dClient, root: string, s: Pick<SwapSave, "app" | "title" | "user" | "path">, now = new Date()): Promise<string> {
  return keepZip(root, s, s.user || "save", await readFolder(t, s.path), now);
}
/** Writes a backup back into the SeedSwap save folder. The ZIP is checked first, so a damaged one
 *  changes nothing; then its files overwrite those in the folder. Close the game in SeedSwap first. */
export async function restoreSwap(t: Nx2dClient, path: string, file: string): Promise<void> {
  const items = await readZip(file);
  await t.mkdir(path);
  for (const i of items) {
    const p = `${path}/${i.path}`;
    if (i.data === null) { await t.mkdir(p); continue; }
    await t.put(p, Readable.from([i.data]), i.data.length);
  }
}

// ---- automatic backups ----

/** What was last copied of each save: when it was changed and its size, its content, and the ZIPs that were made by itself. */
export type SeenSaves = Record<string, { mark: string; hash: string; files: string[] }>;
export interface AutoSaves { /** Saves with a copy of what they are now. */ safe: number; total: number; copied: number; /** Games whose save could not be copied. */ failed: string[] }
const KEEP = 10;
type Any = GameSave | FlowSave;
const keyOf = (s: Any): string => ("id" in s ? `home:${s.app}:${s.id}` : `card:${s.path.toLowerCase()}`);
/** Without a time, its content is compared once a day. */
const markOf = (s: Any, now: Date): string => `${s.saved || `day ${now.toISOString().slice(0, 10)}`}:${s.bytes}`;
/** Leaves out what holds nothing: folders without files, and games whose only saves are the empty ones that the console makes. */
export function withContent(home: GameSave[], card: FlowSave[], seen: SeenSaves, now = new Date()): { home: GameSave[]; card: FlowSave[] } {
  const full = card.filter((c) => c.bytes > 0), all = home.map((h) => { const s = seen[keyOf(h)]; return { ...h, empty: !h.broken && !h.undo && (!h.bytes || (!!s && !s.files.length && s.mark === markOf(h, now))) }; });
  const some = new Set([...full, ...all.filter((h) => !h.empty)].map((s) => s.app.toLowerCase()));
  return { home: all.filter((h) => some.has(h.app.toLowerCase())), card: full };
}
/**
 * Copies every save that changed since the last time, those on the card too. One that is the same as its last copy makes
 * no new one. Of the copies that this made, the newest ten of each save stay. Those that the user made always stay.
 */
export async function autoSaves(t: Nx2dClient, root: string, store: Pick<JsonStore<SeenSaves>, "load" | "save">, go: () => boolean, say: (title: string) => void, now = (): Date => new Date()): Promise<AutoSaves> {
  const seen = store.load(), home = (await gameSaves(t, root)).filter((s) => !s.broken && s.bytes > 0), card = await flowSaves(t, root), out: AutoSaves = { safe: 0, total: home.length + card.length, copied: 0, failed: [] };
  const running = (await t.sysinfo()).runningApp.toLowerCase(), there = (f: string | undefined): Promise<boolean> => (f ? stat(f).then(() => true, () => false) : Promise.resolve(false));
  for (const s of [...home, ...card]) {
    const own = "id" in s, key = keyOf(s), had = seen[key];
    const mark = markOf(s, now());
    if (had?.mark === mark && (await there(had.files[0]))) { out.safe++; continue; }
    if (had?.mark === mark && !had.files.length) { out.total--; continue; } // still empty
    if (!go()) continue; // the user has something to do: the rest comes the next time
    if (s.app.toLowerCase() === running) { log("a save waits until its game is closed", { app: s.app }); continue; } // it is being played, and changes
    say(s.title);
    try {
      const items = own ? await readSave(t, s.id) : await readFolder(t, s.path);
      if (!items.some((i) => i.data)) { out.total--; seen[key] = { mark, hash: "", files: [] }; store.save(seen); continue; } // nothing was saved yet
      const h = createHash("sha256");
      for (const i of [...items].sort((a, b) => (a.path < b.path ? -1 : 1))) h.update(`${i.path}\0${i.data?.length ?? "folder"}\0`).update(i.data ?? "");
      const hash = h.digest("hex"), same = had?.hash === hash && (await there(had.files[0]));
      const files = same ? had.files : [await keepZip(root, s, own ? s.user || "shared" : flowName(s), items, now()), ...(had?.files ?? [])];
      if (!same) out.copied++;
      for (const f of files.splice(KEEP)) if (resolve(f).startsWith(resolve(root) + sep)) await rm(f, { force: true });
      seen[key] = { mark, hash, files };
      store.save(seen);
      out.safe++;
    } catch (e) { if (!t.alive) throw e; out.failed.push(s.title); log("a save was not copied", { app: s.app, ...errorOf(e) }); }
  }
  return out;
}
