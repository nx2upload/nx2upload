// Mods for kaiHEN's LayeredFS. The rules, folders and records are KaiMods' (vendor/kaimods), and
// its code decides every step, so this app and KaiMods on the console manage the same mods.
import { randomUUID } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { AbortedError, EntryType, Transport } from "../transport/types.js";
import { ARCHIVE, innerFolder, unpack } from "./archive.js";
import { KAIMODS_WASM } from "./generated/kaimods.js";
import { clearLeftover, readSmall } from "./files.js";
import { CardView, growthOf, Op, PlanResult, replay, ReplayError, runOnCard } from "./sdplan.js";

export type ModState = "off" | "on" | "partial" | "undo";
export interface Mod {
  slug: string; name: string; author: string; version: string; gameVersion: string; summary: string; source: string; notes: string; undoNote: string;
  state: ModState; kinds: number; files: number; bytes: number; missing: number; pending: number; hasUndo: boolean;
  conflicts: Array<{ slug: string; name: string }>; conflictFile: string; conflictFiles: number;
}
export interface ModList { mods: Mod[]; unmanaged: { files: number; bytes: number; example: string }; /** A change was cut off. "recover" ends it. */ unfinished: boolean }
export interface ModOption { name: string; files: number; bytes: number; kinds: number; madeFor: string; selected: boolean; clashes: number[] }
export interface ModOffer { name: string; options: ModOption[]; titleHint: string; skipped: string; ok: boolean; message: string }
export interface ModJob { what: string; path: string; done: number; total: number }
export type ModAction = "on" | "off" | "finish" | "delete" | "adopt" | "recover";
type Done = { ok: boolean; message: string };

const ALLOWED = /^\/kaihen\/(mods|contents|exefs_patches|nro_patches)(\/|$)/i;
const CODE: Record<ModAction, number> = { on: 1, off: 2, finish: 3, delete: 4, adopt: 5, recover: 6 };
const FOLDER = /^0[0-9a-f]{12}000$/;
export const isGameFolder = (v: string): boolean => FOLDER.test(v);

export class Mods {
  job: ModJob | null = null;
  private module: WebAssembly.Module | null = null;
  private abort: AbortController | null = null;
  private view: { t: Transport; card: CardView } | null = null;
  private offer: { id: string; dir: string; root: string; name: string; folder: string; version: string; source: string } | null = null;
  constructor(private readonly deps: { dataDir: string; readBack: () => boolean; changed: () => void }) {}

  private get engine(): WebAssembly.Module { return (this.module ??= new WebAssembly.Module(Buffer.from(KAIMODS_WASM, "base64"))); }
  private card(t: Transport, fresh: boolean): CardView { if (fresh || this.view?.t !== t) this.view = { t, card: new CardView(t) }; return this.view!.card; }
  private folder(v: string): string { const f = v.toLowerCase(); if (!isGameFolder(f)) throw new Error("not a game's folder"); return f; }

  /** Games with mods, from the folder names, and how many mods each has. The names are what KaiMods and KaiCheat noted. */
  async games(t: Transport): Promise<Array<{ folder: string; name: string; mods: number }>> {
    const folders = async (p: string): Promise<string[]> => ((await t.stat(p)).type === EntryType.Dir ? (await t.list(p)).filter((e) => e.type === EntryType.Dir && !e.name.startsWith(".")).map((e) => e.name.toLowerCase()) : []);
    const out = new Map<string, number>();
    for (const f of await folders("/kaihen/contents")) if (isGameFolder(f)) out.set(f, 0);
    for (const f of await folders("/kaihen/mods")) if (isGameFolder(f)) out.set(f, (await folders(`/kaihen/mods/${f}`)).length);
    const text = async (p: string): Promise<string> => ((await t.stat(p)).type === EntryType.File ? (await readSmall(t, p, 16_384)).toString("utf8") : "");
    const l: Array<{ folder: string; name: string; mods: number }> = [];
    for (const [folder, mods] of out) l.push({ folder, mods, name: (/^\s*name\s*=\s*(.+?)\s*$/m.exec(await text(`/kaihen/mods/${folder}/game.ini`))?.[1] ?? (await text(`/kaihen/kaicheat/games/${folder.toUpperCase()}.name`)).trim()).slice(0, 100) });
    return l;
  }
  /** Looking changes nothing, even where KaiMods would write a record at this point. */
  async list(t: Transport, folder: string): Promise<ModList> {
    const f = this.folder(folder);
    if ((await t.stat("/kaihen")).type !== EntryType.Dir) throw new Error("This SD card has no kaiHEN.");
    const card = this.card(t, true), l = (await runOnCard<Omit<ModList, "unfinished">>(this.engine, card, "scan", [f])).answer;
    return { ...l, unfinished: card.leftovers().length > 0 || (card.dir(`/kaihen/mods/.state/${f}`) ?? []).some((e) => e.name.endsWith(".journal")) };
  }

  async act(t: Transport, folder: string, slug: string, action: ModAction, free: number | null): Promise<string> {
    const f = this.folder(folder);
    if (!(action in CODE)) throw new Error("unknown mod command");
    if (slug.includes("/") || slug.startsWith(".")) throw new Error("bad mod name");
    return this.work({ on: "Turning on", off: "Turning off", finish: "Finishing", delete: "Deleting", adopt: "Taking over", recover: "Tidying up" }[action], async (signal) => {
      // The card refuses to delete a file that a running game has open. The code then has to know,
      // because it keeps a list of such files for later.
      const refused = new Set<string>();
      for (;;) {
        const card = this.card(t, true), r = await runOnCard<Done>(this.engine, card, "act", [f, slug, CODE[action]], { refused, signal });
        const left = card.leftovers();
        if (left.length) { for (const p of left) if (ALLOWED.test(p)) await clearLeftover(t, p); continue; } // the plan above missed what these hide
        try { if (r.answer.ok || action === "off" || action === "finish" || action === "delete") await this.play(t, r, free, signal); return this.result(r); } catch (e) {
          const gone = e instanceof ReplayError && e.step.op === "remove" && t.alive && refused.size < 5000 ? e.step.path : null;
          if (!gone || (await t.stat(gone)).type !== EntryType.File) throw e;
          refused.add(gone.toLowerCase());
        }
      }
    });
  }
  private result(r: PlanResult<Done>): string { if (!r.answer.ok) throw new Error(r.answer.message || "KaiMods' code gave no reason."); return r.answer.message; }
  private async play(t: Transport, r: PlanResult<Done>, free: number | null, signal: AbortSignal): Promise<void> {
    const need = growthOf(r.ops);
    if (free !== null && need > free) throw new Error("The SD card does not have enough free space.");
    let shown = 0;
    await replay(t, r.ops, { allowed: ALLOWED, readBack: this.deps.readBack(), temp: join(this.deps.dataDir, "mod-copy-"), signal,
      onProgress: (done, total, path) => { if (!this.job) return; Object.assign(this.job, { done, total, path }); if (Date.now() - shown > 200) { shown = Date.now(); this.deps.changed(); } } });
  }
  private async work<T>(what: string, f: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.job) throw new Error("Wait for the other mod first.");
    this.job = { what, path: "", done: 0, total: 0 };
    this.abort = new AbortController();
    this.deps.changed();
    try { await mkdir(this.deps.dataDir, { recursive: true }); return await f(this.abort.signal); } catch (e) {
      if (e instanceof AbortedError) throw new Error("Cancelled. What was done so far is on record, and is undone or finished the next time.");
      throw e;
    } finally { this.job = null; this.abort = null; this.view = null; this.deps.changed(); }
  }
  cancel(): void { this.abort?.abort(); }

  /** Unpacks a download on this computer and says what it holds. Nothing goes to the card yet. */
  async read(t: Transport, local: string, folder: string, version: string): Promise<ModOffer> {
    const f = this.folder(folder);
    if (!isAbsolute(local)) throw new Error("bad local path");
    if (version && !/^\d{1,3}(\.\d{1,3}){0,3}$/.test(version)) throw new Error("Write the game's version like 1.2.0, or leave it empty.");
    await this.dropOffer();
    return this.work("Unpacking", async (signal) => {
      const id = randomUUID(), dir = join(this.deps.dataDir, "mod-stage", id), isDir = (await stat(local)).isDirectory();
      try {
        // KaiMods looks at a folder that holds the mod's files, so a chosen folder is read in place.
        let root = isDir ? local : join(dir, "x");
        if (!isDir) {
          if (!ARCHIVE.test(local)) throw new Error("Choose an archive (zip, 7z, rar, tar) or a folder.");
          await mkdir(dirname(root), { recursive: true });
          await unpack(local, root, signal);
          root = await innerFolder(root, local);
        }
        const name = basename(local).replace(ARCHIVE, "").replace(/[_]+/g, " ").trim().slice(0, 100) || "Mod";
        const r = await runOnCard<Omit<ModOffer, "name">>(this.engine, this.card(t, true), "analyze", ["in:/", f, version, ""], { input: root, signal });
        this.offer = { id, dir, root, name, folder: f, version, source: `inbox:${basename(local)}`.slice(0, 190) };
        return { ...r.answer, name };
      } catch (e) { await rm(dir, { recursive: true, force: true }); throw e; }
    });
  }
  async dropOffer(): Promise<void> { const o = this.offer; this.offer = null; if (o) await rm(o.dir, { recursive: true, force: true }); }
  /** Puts the chosen parts into the library on the card, turned off. */
  async add(t: Transport, name: string, chosen: boolean[], free: number | null): Promise<{ slug: string; notes: string }> {
    const o = this.offer;
    if (!o) throw new Error("Choose the file again.");
    return this.work("Adding", async (signal) => {
      const r = await runOnCard<Done & { slug: string; notes: string }>(this.engine, this.card(t, true), "build", ["in:/", o.folder, o.version, "", chosen.map((c) => (c ? "1" : "0")).join(""), name.trim().slice(0, 100) || o.name, o.source], { input: o.root, signal });
      this.result(r);
      await this.play(t, r, free, signal);
      await this.dropOffer();
      return { slug: r.answer.slug, notes: r.answer.notes };
    });
  }
}
export type { Op };
