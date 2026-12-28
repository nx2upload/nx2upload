// Cheats for Switch 1 games, for KaiCheat (github.com/Bryce4643/KaiCheat). Written from its
// documentation: KaiCheat is GPL-2.0-only, so none of its code is here. Its module comes with this app as a
// separate, unchanged file with its source (plugin/kaicheat). The cheats come from
// HamletDuFromage/switch-cheats-db at the moment the user asks, and are not part of this app.
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { EntryType, joinSd, Transport } from "../transport/types.js";
import { readSmall, writeSmall } from "./files.js";
import { compareVersions } from "./plugins.js";

const DB = "https://raw.githubusercontent.com/HamletDuFromage/switch-cheats-db/master";
const ROOT = "/kaihen/contents", SEEN = "/kaihen/kaicheat/games", MAX = 4 * 1024 * 1024;
const ID = /^01[0-9A-F]{11}000$/, BUILD = /^[0-9A-F]{16}$/;
export interface CheatGame { id: string; title: string; files: number; module: boolean; /** Build that ran last, as KaiCheat noted it. */ build: string | null }
export interface CheatBuild { build: string; version: string; names: string[]; onCard: { names: string[]; same: boolean } | null; current: boolean }
export interface CheatDetail { id: string; title: string; build: string | null; module: boolean; /** This app has a newer KaiCheat than the game. */ outdated: boolean; builds: CheatBuild[]; on: string[]; online: string | null }

type Db = Record<string, Record<string, string>>;
const dir = (id: string): string => `${ROOT}/${id}/cheats`;
const need = (id: string): string => { const v = id.toUpperCase(); if (!ID.test(v)) throw new Error("Cheats work with Switch 1 games only. Their title ID starts with 01."); return v; };
const needBuild = (b: string): string => { const v = b.toUpperCase(); if (!BUILD.test(v)) throw new Error("not a build ID"); return v; };
/** Civilization VII starts kaiHEN on a cartridge console: nothing may be put into it. */
const CIV = "0100C3601518C000", MODULE_MAX = 512 * 1024;
const needChange = (id: string): string => { const v = need(id); if (v === CIV) throw new Error("This game starts kaiHEN, so nx2upload does not change it."); return v; };
export interface KaiCheat { version: string; data: Buffer }
/** The KaiCheat that comes with this app. Null when this copy has none; a changed file is an error. */
export async function readKaiCheat(dir: string): Promise<KaiCheat | null> {
  const [data, info] = await Promise.all([readFile(join(dir, "kaicheat", "subsdk9")), readFile(join(dir, "kaicheat", "module.json"), "utf8")]).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return [null, ""] as const; throw e; });
  if (!data) return null;
  const j = JSON.parse(info) as { version: string; sha256: string };
  if (createHash("sha256").update(data).digest("hex") !== j.sha256) throw new Error("KaiCheat in this copy of nx2upload is damaged");
  return { version: j.version, data };
}
/** One LZ4 block, as in the parts of an NSO. */
function unlz4(src: Buffer, size: number): Buffer {
  const out = Buffer.alloc(size);
  let i = 0, o = 0;
  const more = (n: number): number => { if (n === 15) { let b; do { b = src[i++] ?? 0; n += b; } while (b === 255); } return n; };
  while (i < src.length) {
    const k = src[i++], lit = more(k >> 4);
    if (i + lit > src.length || o + lit > size) break;
    src.copy(out, o, i, i + lit); i += lit; o += lit;
    if (i + 2 > src.length) break;
    const back = src.readUInt16LE(i); i += 2;
    const len = more(k & 15) + 4;
    if (!back || back > o || o + len > size) break;
    for (let n = 0; n < len; n++, o++) out[o] = out[o - back];
  }
  return out;
}
/** Tells KaiCheat from another mod's module by the folder it names in its read-only data. */
export function isKaiCheat(b: Buffer): boolean {
  if (b.length < 0x100 || b.toString("latin1", 0, 4) !== "NSO0") return false;
  const at = b.readUInt32LE(0x20), size = b.readUInt32LE(0x28), packed = b.readUInt32LE(0x64), lz = (b.readUInt32LE(0x0c) & 2) !== 0;
  if (size > 4 * 1024 * 1024 || at + (lz ? packed : size) > b.length) return false;
  return (lz ? unlz4(b.subarray(at, at + packed), size) : b.subarray(at, at + size)).includes("kaihen/kaicheat");
}
const listOf = async (t: Transport, p: string) => ((await t.stat(p)).type === EntryType.Dir ? t.list(p) : []);

/** "[name]" or "{name}" starts an entry. The rest of its lines are codes. */
export function cheatNames(text: string): string[] { return text.split(/\r?\n/).map((l) => /^\s*[[{](.+)[\]}]\s*$/.exec(l)?.[1].trim()).filter((x): x is string => !!x); }
function looksLikeCheats(text: string): boolean { return cheatNames(text).length > 0 && /^\s*[0-9a-f]{8}(\s+[0-9a-f]{8})+\s*$/im.test(text); }
function toggles(text: string): Map<string, boolean> {
  const out = new Map<string, boolean>(), l = text.split(/\r?\n/).map((x) => x.trim());
  l.forEach((x, i) => { const n = /^\[(.+)\]$/.exec(x)?.[1]; if (n) out.set(n, /^(true|1|on)$/i.test(l[i + 1] ?? "")); });
  return out;
}

export class Cheats {
  private cache = new Map<string, unknown>();
  constructor(private readonly backupDir: () => string, private readonly base = DB, private readonly bundled: () => Promise<KaiCheat | null> = async () => null) {}
  private async db<T>(kind: "cheats" | "versions", id: string): Promise<T | null> {
    const k = `${kind}/${id}`;
    if (!this.cache.has(k)) {
      const r = await fetch(`${this.base}/${k}.json`, { signal: AbortSignal.timeout(20_000) });
      if (r.status !== 404 && !r.ok) throw new Error(`the cheat database answered ${r.status}`);
      if (Number(r.headers.get("content-length") ?? 0) > 32 * MAX) throw new Error("the cheat file is too large");
      this.cache.set(k, r.ok ? await r.json() : null);
    }
    return this.cache.get(k) as T | null;
  }
  private async seen(t: Transport, id: string): Promise<{ build: string | null; title: string }> {
    const text = async (ext: string): Promise<string> => { const p = `${SEEN}/${id}.${ext}`; return (await t.stat(p)).type === EntryType.File ? (await readSmall(t, p, 4096)).toString("utf8") : ""; };
    const b = /build_id=([0-9a-f]{16})/i.exec(await text("txt"))?.[1].toUpperCase() ?? null;
    return { build: b, title: (await text("name")).trim().slice(0, 100) };
  }
  /** The module's place in one folder of /kaihen/contents, or null. KaiCheat's manager and this app leave a note
   *  next to it. One that was put there by hand has no note, so its contents decide. */
  private async at(t: Transport, id: string): Promise<{ path: string; version: string | null } | null> {
    const names = await listOf(t, `${ROOT}/${id}`), ex = `${ROOT}/${id}/exefs`;
    if (names.some((e) => e.name.toLowerCase() === "kaicheat.txt")) {
      const note = (await readSmall(t, `${ROOT}/${id}/kaicheat.txt`, 4096)).toString("utf8"), path = `${ex}/${/module=(subsdk\d)/.exec(note)?.[1] ?? "subsdk9"}`;
      if ((await t.stat(path)).type === EntryType.File) return { path, version: /version=(\d+\.\d+\.\d+)/.exec(note)?.[1] ?? null };
    }
    if (!names.some((e) => e.type === EntryType.Dir && e.name.toLowerCase() === "exefs")) return null;
    for (const e of await t.list(ex)) if (e.type === EntryType.File && /^subsdk\d$/i.test(e.name) && e.size <= MODULE_MAX && isKaiCheat(await readSmall(t, joinSd(ex, e.name), MODULE_MAX))) return { path: joinSd(ex, e.name), version: null };
    return null;
  }
  /** A game with a Switch 2 Edition runs under a second ID, which needs the module as well. */
  private async places(t: Transport, id: string): Promise<string[]> {
    const two = `04${id.slice(2)}`;
    return (await t.stat(`${ROOT}/${two}`)).type === EntryType.Dir || (await t.stat(`${SEEN}/${two}.txt`)).type === EntryType.File ? [id, two] : [id];
  }
  private async module(t: Transport, id: string): Promise<boolean> { for (const p of await this.places(t, id)) if (!(await this.at(t, p))) return false; return true; }
  /** Older than the one in this app. A newer one is left alone. */
  private async outdated(t: Transport, id: string): Promise<boolean> {
    const m = await this.bundled();
    if (m) for (const p of await this.places(t, id)) {
      const a = await this.at(t, p);
      if (a && (!a.version || compareVersions(a.version, m.version) <= 0) && !(await readSmall(t, a.path, 1024 * 1024)).equals(m.data)) return true;
    }
    return false;
  }
  /** Puts KaiCheat into a game, or updates it. Never writes over another mod's module. */
  async addModule(t: Transport, gid: string): Promise<void> {
    const id = needChange(gid), m = await this.bundled();
    if (!m) throw new Error("KaiCheat is missing from this copy of nx2upload.");
    for (const p of await this.places(t, id)) {
      const a = await this.at(t, p), ex = `${ROOT}/${p}/exefs`;
      if (a?.version && compareVersions(a.version, m.version) > 0) continue;
      let to = a?.path;
      if (!to) {
        const taken = new Set((await listOf(t, ex)).map((e) => e.name.toLowerCase())), free = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((n) => `subsdk${n}`).find((n) => !taken.has(n));
        if (!free) throw new Error("Other mods use every place that KaiCheat could take in this game.");
        to = `${ex}/${free}`;
      }
      const name = to.slice(to.lastIndexOf("/") + 1);
      await writeSmall(t, to, m.data);
      await writeSmall(t, `${ROOT}/${p}/kaicheat.txt`, Buffer.from(`Installed by nx2upload. Delete exefs/${name} and this file to remove it.\nmodule=${name}\nversion=${m.version}\n`));
    }
  }
  /** Takes KaiCheat out again. The cheat files stay. */
  async removeModule(t: Transport, gid: string): Promise<void> {
    const id = need(gid);
    for (const p of await this.places(t, id)) {
      const a = await this.at(t, p), note = `${ROOT}/${p}/kaicheat.txt`;
      if (a) await t.del(a.path);
      if ((await t.stat(note)).type === EntryType.File) await t.del(note);
    }
  }
  /** What the cheat database calls a game, for one that neither the console nor the card can name. */
  async titleOf(gid: string): Promise<string> { try { return ID.test(gid.toUpperCase()) ? String((await this.db<Record<string, string | number>>("versions", gid.toUpperCase()))?.title ?? "").trim().slice(0, 100) : ""; } catch { return ""; } }
  /** also: games that are on the console, whether they have cheats or not. */
  async games(t: Transport, also: string[] = []): Promise<CheatGame[]> {
    const ids = new Set<string>(also.map((x) => x.toUpperCase()).filter((x) => ID.test(x)));
    for (const e of await listOf(t, ROOT)) if (e.type === EntryType.Dir && ID.test(e.name.toUpperCase())) ids.add(e.name.toUpperCase());
    for (const e of await listOf(t, SEEN)) { const id = e.name.slice(0, 16).toUpperCase(); if (ID.test(id)) ids.add(id); }
    const out: CheatGame[] = [];
    for (const id of ids) { const s = await this.seen(t, id); out.push({ id, ...s, files: (await listOf(t, dir(id))).filter((e) => BUILD.test(e.name.slice(0, -4).toUpperCase()) && /\.txt$/i.test(e.name)).length, module: await this.module(t, id) }); }
    return out.filter((g) => g.id !== CIV).sort((a, b) => Number(!a.title) - Number(!b.title) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  }
  async game(t: Transport, gid: string): Promise<CheatDetail> {
    const id = need(gid), s = await this.seen(t, id);
    let db: Db | null = null, versions: Record<string, string | number> | null = null, online: string | null = null;
    try { [db, versions] = await Promise.all([this.db<Db>("cheats", id), this.db<Record<string, string | number>>("versions", id)]); if (!db) online = "The database has no cheats for this game."; } catch (e) { online = `The cheat database cannot be reached: ${(e as Error).message}`; }
    const builds = new Map<string, CheatBuild>(), entry = (b: string): CheatBuild => { if (!builds.has(b)) builds.set(b, { build: b, version: "", names: [], onCard: null, current: b === s.build }); return builds.get(b)!; };
    for (const [b, c] of Object.entries(db ?? {})) if (BUILD.test(b.toUpperCase()) && c && typeof c === "object") entry(b.toUpperCase()).names = Object.keys(c).map((n) => n.replace(/^[[{]|[\]}]$/g, ""));
    for (const [v, b] of Object.entries(versions ?? {})) if (/^\d+$/.test(v) && builds.has(String(b).toUpperCase())) entry(String(b).toUpperCase()).version = Number(v) ? `Update ${Number(v) / 65536}` : "Without update";
    const files = await listOf(t, dir(id));
    for (const e of files) {
      const b = e.name.slice(0, -4).toUpperCase();
      if (!/\.txt$/i.test(e.name) || !BUILD.test(b) || e.size > MAX) continue;
      const text = (await readSmall(t, joinSd(dir(id), e.name), MAX)).toString("utf8"), x = entry(b);
      x.onCard = { names: cheatNames(text), same: text === this.text(db, b) };
    }
    const tog = files.some((e) => e.name.toLowerCase() === "toggles.txt") ? toggles((await readSmall(t, `${dir(id)}/toggles.txt`, MAX)).toString("utf8")) : new Map<string, boolean>();
    return { id, title: s.title || String(versions?.title ?? ""), build: s.build, module: await this.module(t, id), outdated: await this.outdated(t, id), online, on: [...tog].filter(([, v]) => v).map(([k]) => k),
      builds: [...builds.values()].sort((a, b) => Number(b.current) - Number(a.current) || Number(!!b.onCard) - Number(!!a.onCard) || b.version.localeCompare(a.version, undefined, { numeric: true })) };
  }
  private text(db: Db | null, build: string): string | null { const c = Object.entries(db ?? {}).find(([b]) => b.toUpperCase() === build)?.[1]; return c ? Object.values(c).join("") : null; }
  /** Keeps a copy of a file that is about to be replaced or deleted. */
  private async keep(t: Transport, id: string, name: string): Promise<void> {
    const p = `${dir(id)}/${name}`;
    if ((await t.stat(p)).type !== EntryType.File) return;
    const to = join(this.backupDir(), "Cheats", id);
    await mkdir(to, { recursive: true });
    await writeFile(join(to, `${name.replace(/\.txt$/i, "")} ${new Date().toISOString().replace(/[:.T]/g, "-")}.txt`), await readSmall(t, p, MAX), { flag: "wx" });
  }
  private async put(t: Transport, id: string, build: string, text: string): Promise<void> {
    await this.keep(t, id, `${build}.txt`);
    await writeSmall(t, `${dir(id)}/${build}.txt`, Buffer.from(text));
    if (!(await this.module(t, id)) && (await this.bundled())) await this.addModule(t, id);
  }
  async install(t: Transport, gid: string, b: string): Promise<void> {
    const id = needChange(gid), build = needBuild(b), text = this.text(await this.db<Db>("cheats", id), build);
    if (!text || !looksLikeCheats(text)) throw new Error("The database has no cheats for this version.");
    await this.put(t, id, build, text);
  }
  async addFile(t: Transport, gid: string, local: string): Promise<string> {
    const id = needChange(gid);
    if (!isAbsolute(local)) throw new Error("bad local path");
    if ((await stat(local)).size > MAX) throw new Error("The file is too large for a cheat file.");
    const text = await readFile(local, "utf8"), build = /(?:^|[^0-9a-f])([0-9a-f]{16})(?:[^0-9a-f]|$)/i.exec(basename(local).replace(new RegExp(id, "i"), ""))?.[1];
    if (!looksLikeCheats(text)) throw new Error("This is not a cheat file.");
    if (!build) throw new Error("The file's name must be the build ID of the game's version, for example 03FD1524E17A841C.txt.");
    await this.put(t, id, build.toUpperCase(), text);
    return build.toUpperCase();
  }
  async remove(t: Transport, gid: string, b: string): Promise<void> { const id = need(gid), n = `${needBuild(b)}.txt`; await this.keep(t, id, n); await t.del(`${dir(id)}/${n}`); }
  async toggle(t: Transport, gid: string, name: string, on: boolean): Promise<void> {
    const id = need(gid), p = `${dir(id)}/toggles.txt`;
    if (!name || /[\r\n[\]]/.test(name)) throw new Error("bad cheat name");
    const m = (await t.stat(p)).type === EntryType.File ? toggles((await readSmall(t, p, MAX)).toString("utf8")) : new Map<string, boolean>();
    m.set(name, on);
    await writeSmall(t, p, Buffer.from([...m].map(([k, v]) => `[${k}]\n${v}\n`).join("")));
  }
}
