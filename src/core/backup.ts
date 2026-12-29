// Copies save exports and settings from the SD card to dated folders on this computer, and
// back. It handles files on the SD card only: save data inside the console must first be
// exported there with JKSV or Checkpoint.
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { assertSdPath, basenameSd, EntryType, Transport } from "../transport/types.js";
import { isPrivate, isTemp, safeLocalName } from "./files.js";
import type { Job, TransferQueue } from "./queue.js";
import { savesRoot } from "./saves.js";

export const SOURCES = [
  { id: "jksv", label: "JKSV save exports", path: "/JKSV" },
  { id: "checkpoint", label: "Checkpoint save exports", path: "/switch/checkpoint" },
  { id: "kaihen", label: "kaiHEN settings", path: "/kaihen/config" },
  { id: "config", label: "Homebrew settings", path: "/config" },
] as const;
export interface BackupInfo { id: string; dir: string; created: number; sources: string[]; files: number; bytes: number; complete: boolean; failed: number }
interface Manifest { version: 1; host: string; created: number; sources: string[]; files: Array<{ remote: string; local: string; size: number }>; failed: string[]; complete: boolean }

export async function availableSources(t: Transport): Promise<string[]> {
  const out: string[] = [];
  for (const s of SOURCES) if ((await t.stat(s.path)).type === EntryType.Dir) out.push(s.id);
  return out;
}

export async function startBackup(q: TransferQueue, t: Transport, host: string, root: string, ids: string[], now = new Date()): Promise<string> {
  const chosen = SOURCES.filter((s) => ids.includes(s.id));
  if (!chosen.length) throw new Error("nothing chosen");
  return (await copyOf(q, t, host, root, chosen, now)).dir;
}
/** Copies places on the card into a new dated folder. done: whether every file arrived. */
async function copyOf(q: TransferQueue, t: Transport, host: string, root: string, chosen: ReadonlyArray<{ label: string; path: string }>, now = new Date()): Promise<{ dir: string; done: Promise<boolean> }> {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  let id = stamp;
  for (let n = 2; await stat(join(root, id)).then(() => true, () => false); n++) id = `${stamp}-${n}`;
  const dir = join(root, id);
  await mkdir(dir, { recursive: true });
  const manifest: Manifest = { version: 1, host, created: now.getTime(), sources: chosen.map((s) => s.label), files: [], failed: [], complete: false };
  const save = (): Promise<void> => writeFile(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  await save();
  const group = `backup:${id}`;
  let expected = Infinity;
  let seen = 0;
  let tell: (ok: boolean) => void = () => {};
  const done = new Promise<boolean>((r) => { tell = r; });
  const finish = async (): Promise<void> => { q.off("finished", onFinished); manifest.complete = !manifest.failed.length; await save(); tell(manifest.complete); };
  const onFinished = (j: Job): void => {
    if (j.group !== group) return;
    if (j.state === "failed") manifest.failed.push(j.remote);
    else { manifest.files.push({ remote: j.remote, local: relative(dir, j.local).split(sep).join("/"), size: j.size }); manifest.failed = manifest.failed.filter((r) => r !== j.remote); }
    seen = manifest.files.length + manifest.failed.length;
    if (seen >= expected) void finish();
  };
  q.on("finished", onFinished);
  let n = 0;
  for (const s of chosen) n += await q.download(host, t, [s.path], join(dir, "sd", ...s.path.split("/").slice(1, -1).map(safeLocalName)), "replace", group);
  expected = n;
  if (seen >= n) await finish();
  return { dir, done };
}

async function manifestOf(dir: string): Promise<Manifest | null> {
  try { const m = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as Manifest; return m.version === 1 ? m : null; } catch { return null; }
}
export async function listBackups(root: string): Promise<BackupInfo[]> {
  const out: BackupInfo[] = [];
  for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    const m = await manifestOf(join(root, e.name));
    if (!m) continue;
    // Earlier versions asked for the helper's token and SSH key too, which it refuses.
    const failed = m.failed.filter((f) => !isPrivate(f));
    out.push({ id: e.name, dir: join(root, e.name), created: m.created, sources: m.sources, files: m.files.length, bytes: m.files.reduce((a, f) => a + f.size, 0), complete: m.complete || (m.failed.length > 0 && !failed.length), failed: failed.length });
  }
  return out.sort((a, b) => b.created - a.created);
}
/** Sends a backup's files back to where they came from, replacing what is there. */
export async function restoreBackup(q: TransferQueue, host: string, root: string, id: string): Promise<number> {
  const dir = join(root, safeLocalName(id));
  const m = await manifestOf(dir);
  if (!m) throw new Error("not a backup made by this app");
  let n = 0;
  for (const top of await readdir(join(dir, "sd"))) n += await q.upload(host, [join(dir, "sd", top)], "/", "replace", true, `restore:${id}`);
  return n;
}

// ---- one thing at a time: a game's save, a plugin, a settings folder ----

export type ItemKind = "save" | "plugin" | (typeof SOURCES)[number]["id"];
/** id: the dated folder, or the ZIP of a save. missing: files that could not be copied then. */
export interface ItemVersion { id: string; created: number; files: number; bytes: number; missing: number }
export interface BackupItem { key: string; kind: ItemKind; title: string; /** On the SD card; null for a save inside the console. */ path: string | null; /** Of a save: the title ID, and the user as the file's name has it. */ app?: string; user?: string; /** The newest first. */ versions: ItemVersion[] }
/** What a file on the card belongs to. nx2upload's own state is left out: an old one does not fit the helper that runs now. */
export function itemOf(remote: string): { kind: ItemKind; path: string } | null {
  for (const s of SOURCES) {
    if (!remote.toLowerCase().startsWith(s.path.toLowerCase() + "/")) continue;
    const rel = remote.slice(s.path.length + 1).split("/"), n = s.id === "checkpoint" && rel[0].toLowerCase() === "saves" && rel.length > 2 ? 2 : 1;
    const path = `${s.path}/${rel.slice(0, n).join("/")}`;
    return path.toLowerCase() === "/config/nx2upload" ? null : { kind: s.id, path };
  }
  return null;
}
/** The files of one thing in one backup. The list is a file that anyone could change, so its paths are checked. */
function filesOf(dir: string, m: Manifest, path: string): Array<{ remote: string; local: string }> {
  const low = path.toLowerCase(), base = resolve(dir, "sd") + sep;
  return m.files.filter((f) => f.remote.toLowerCase() === low || f.remote.toLowerCase().startsWith(low + "/")).map((f) => {
    assertSdPath(f.remote);
    const local = resolve(dir, f.local);
    if (!local.startsWith(base)) throw new Error("this backup's list of files is damaged");
    return { remote: f.remote, local };
  });
}
const PLUGIN_DIR = /^(.+) (\d{4})-(\d\d)-(\d\d)-(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, SAVE_DIR = /^(.*?)\s*\[([0-9a-f]{16})\]$/i, SAVE_ZIP = /^(\d{4})-(\d\d)-(\d\d) (\d\d)\.(\d\d)\.(\d\d) (.+?)(?: \d+)?\.zip$/i;
const dirs = async (d: string): Promise<string[]> => (await readdir(d, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name);
export async function listItems(root: string): Promise<BackupItem[]> {
  const out = new Map<string, BackupItem>();
  const add = (i: Omit<BackupItem, "versions">, v: ItemVersion): void => { const had = out.get(i.key); if (had) had.versions.push(v); else out.set(i.key, { ...i, versions: [v] }); };
  for (const id of await dirs(root)) {
    const m = await manifestOf(join(root, id));
    if (!m) continue;
    const here = new Map<string, { kind: ItemKind; path: string; v: ItemVersion }>();
    const at = (remote: string): ItemVersion | null => { const i = itemOf(remote); if (!i) return null; const k = i.path.toLowerCase(); if (!here.has(k)) here.set(k, { ...i, v: { id, created: m.created, files: 0, bytes: 0, missing: 0 } }); return here.get(k)!.v; };
    for (const f of m.files) { const v = at(f.remote); if (v) { v.files++; v.bytes += f.size; } }
    for (const f of m.failed) { const v = at(f); if (v) v.missing++; }
    for (const { kind, path, v } of here.values()) if (v.files) add({ key: `${kind}:${path.toLowerCase()}`, kind, title: basenameSd(path), path }, v);
  }
  for (const d of await dirs(join(root, "Plugins"))) {
    const x = PLUGIN_DIR.exec(d);
    if (!x) continue;
    const v: ItemVersion = { id: d, created: Date.UTC(+x[2], +x[3] - 1, +x[4], +x[5], +x[6], +x[7], +x[8]), files: 0, bytes: 0, missing: 0 };
    for (const e of await readdir(join(root, "Plugins", d), { withFileTypes: true, recursive: true })) if (e.isFile() && e.name !== ".DS_Store") { v.files++; v.bytes += (await stat(join(e.parentPath, e.name))).size; }
    if (v.files) add({ key: `plugin:${x[1].toLowerCase()}`, kind: "plugin", title: x[1], path: `/kaihen/plugins/${x[1]}` }, v);
  }
  const saves = savesRoot(root);
  for (const d of await dirs(saves)) {
    const g = SAVE_DIR.exec(d);
    if (g) for (const f of await readdir(join(saves, d))) {
      if (!/\.zip$/i.test(f)) continue;
      const x = SAVE_ZIP.exec(f), s = await stat(join(saves, d, f)), app = g[2].toLowerCase(), user = x?.[7] ?? "";
      add({ key: `save:${app}:${user.toLowerCase()}`, kind: "save", title: g[1] || app.toUpperCase(), path: null, app, user }, { id: join(d, f), created: x ? new Date(+x[1], +x[2] - 1, +x[3], +x[4], +x[5], +x[6]).getTime() : s.mtimeMs, files: 1, bytes: s.size, missing: 0 });
    }
  }
  for (const i of out.values()) i.versions.sort((a, b) => b.created - a.created);
  return [...out.values()].sort((a, b) => a.title.localeCompare(b.title));
}
/** The item and the version, both from a fresh look at the folder: nothing else can be named. */
export async function pickVersion(root: string, key: string, id: string): Promise<{ item: BackupItem; version: ItemVersion }> {
  const item = (await listItems(root)).find((i) => i.key === key), version = item?.versions.find((v) => v.id === id);
  if (!item || !version) throw new Error("This backup is not there any more.");
  return { item, version };
}
/**
 * Sends one thing's files from one backup back to the card. What the card has now is copied first, as a
 * version of its own, and nothing is replaced when that fails. Files that the backup does not have stay.
 */
export async function restoreItem(q: TransferQueue, t: Transport, host: string, root: string, item: BackupItem, id: string, stopped: (why: string) => void): Promise<number> {
  const dir = join(root, safeLocalName(id)), m = await manifestOf(dir);
  if (!m || !item.path) throw new Error("not a backup made by this app");
  const files = await Promise.all(filesOf(dir, m, item.path).filter((f) => !isPrivate(f.remote)).map(async (f) => { const s = await stat(f.local).catch(() => null); if (!s?.isFile()) throw new Error(`This backup is not complete: ${basenameSd(f.remote)} is missing.`); return { ...f, size: s.size, mtime: s.mtimeMs, conflict: "replace" as const }; }));
  if (!files.length) throw new Error("This backup has no files of it.");
  const send = (): void => q.uploadFiles(host, files, true, `restore:${id}`);
  if ((await t.stat(item.path)).type === EntryType.Missing) { send(); return files.length; }
  const { done } = await copyOf(q, t, host, root, [{ label: `${item.title}, before a restore`, path: item.path }]);
  void done.then((ok) => { if (!ok) return stopped(`${item.title} was not restored, because the files on the console could not be copied first.`); send(); }).catch((e: Error) => stopped(`${item.title} was not restored: ${e.message}`));
  return files.length;
}

export const SAVE_SOURCES = ["/JKSV", "/switch/checkpoint/saves"];
/**
 * Copies save exports that this computer does not have yet into <root>/Saves. Nothing is ever
 * deleted there. An export that changed on the card gets a dated copy of the earlier one first.
 */
export async function newSaves(q: TransferQueue, t: Transport, host: string, root: string): Promise<number> {
  const files: Array<{ remote: string; local: string; size: number }> = [];
  const walk = async (remote: string, local: string, depth: number): Promise<void> => {
    for (const e of await t.list(remote)) {
      const r = `${remote}/${e.name}`, l = join(local, safeLocalName(e.name));
      if (isTemp(e.name) || depth > 12) continue;
      if (e.type === EntryType.Dir) { await walk(r, l, depth + 1); continue; }
      const have = await stat(l).then((s) => s.size, () => null);
      if (have === e.size) continue;
      if (have !== null) await rename(l, `${l}.before-${new Date().toISOString().replace(/[:.T]/g, "-")}`);
      files.push({ remote: r, local: l, size: e.size });
      if (files.length > 20_000) throw new Error("there are too many save files");
    }
  };
  for (const s of SAVE_SOURCES) if ((await t.stat(s)).type === EntryType.Dir) await walk(s, join(root, "Saves", ...s.split("/").slice(1)), 0);
  if (files.length) q.downloadFiles(host, files, "saves:auto");
  return files.length;
}
