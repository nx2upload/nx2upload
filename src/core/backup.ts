// Copies save exports and settings from the SD card to dated folders on this computer, and
// back. It handles files on the SD card only: save data inside the console must first be
// exported there with JKSV or Checkpoint.
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { EntryType, Transport } from "../transport/types.js";
import { isPrivate, isTemp, safeLocalName } from "./files.js";
import type { Job, TransferQueue } from "./queue.js";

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
  const id = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const dir = join(root, id);
  await mkdir(dir, { recursive: true });
  const chosen = SOURCES.filter((s) => ids.includes(s.id));
  if (!chosen.length) throw new Error("nothing chosen");
  const manifest: Manifest = { version: 1, host, created: now.getTime(), sources: chosen.map((s) => s.label), files: [], failed: [], complete: false };
  const save = (): Promise<void> => writeFile(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  await save();
  const group = `backup:${id}`;
  let expected = Infinity;
  let seen = 0;
  const finish = async (): Promise<void> => { q.off("finished", onFinished); manifest.complete = !manifest.failed.length; await save(); };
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
  return dir;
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
