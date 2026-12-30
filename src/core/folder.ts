// One folder on this computer for everything that the app puts there: <home>/nx2upload, with Downloads and
// Backups in it. Up to 0.1.3 they were Downloads/nx2upload and Documents/nx2upload backups. Not in Documents,
// which often goes to a cloud, and not in Downloads, which people empty.
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, rename, rmdir } from "node:fs/promises";
import { dirname, join, sep } from "node:path";

export interface Places { home: string; downloads: string; documents: string }
export interface Folders { downloadDir: string; backupDir: string }
export const inFolder = (root: string): Folders => ({ downloadDir: join(root, "Downloads"), backupDir: join(root, "Backups") });
/** The one folder that holds both, or null when the user keeps them apart. */
export const folderOf = (f: Folders): string | null => { const r = dirname(f.downloadDir), x = inFolder(r); return x.downloadDir === f.downloadDir && x.backupDir === f.backupDir ? r : null; };

const isDir = (p: string): Promise<boolean> => lstat(p).then((s) => s.isDirectory(), () => false);
/** Moves what is in a folder to another one. Nothing is replaced: what is in both stays where it is. */
async function merge(from: string, to: string): Promise<void> {
  for (const n of await readdir(from)) {
    const a = join(from, n), b = join(to, n);
    if (!existsSync(b)) await rename(a, b); else if ((await isDir(a)) && (await isDir(b))) await merge(a, b);
  }
  if (!(await readdir(from)).length) await rmdir(from);
}
const places = (at: Places): { now: Folders; old: Folders } => ({ now: inFolder(join(at.home, "nx2upload")), old: { downloadDir: join(at.downloads, "nx2upload"), backupDir: join(at.documents, "nx2upload backups") } });
/** Where both folders will be, without a look at the disk. */
export function foldersFor(kept: Partial<Folders>, at: Places): Folders {
  const { now, old } = places(at), pick = (k: keyof Folders): string => (kept[k] && kept[k] !== old[k] ? kept[k] : now[k]);
  return { downloadDir: pick("downloadDir"), backupDir: pick("backupDir") };
}
/** Moves both folders from their old places, and says where they are. A folder that the user chose stays, and so
 *  does one that cannot be moved. moved: what changed its place, for paths that were noted before.
 *  macOS can stop this at the first file to ask the user about Documents, so it must never hold up the window. */
export async function oneFolder(kept: Partial<Folders>, at: Places): Promise<Folders & { moved: Array<[string, string]>; failed: string[] }> {
  const { now, old } = places(at), out = { ...foldersFor(kept, at), moved: [] as Array<[string, string]>, failed: [] as string[] };
  for (const k of ["downloadDir", "backupDir"] as const) {
    if ((kept[k] && kept[k] !== old[k]) || !(await isDir(old[k]))) continue;
    try {
      if (existsSync(now[k])) await merge(old[k], now[k]); else { await mkdir(dirname(now[k]), { recursive: true }); await rename(old[k], now[k]); }
      out.moved.push([old[k], now[k]]);
    } catch (e) {
      out.failed.push((e as NodeJS.ErrnoException).code ?? "error");
      if (!existsSync(now[k])) out[k] = old[k]; // another disk, or no permission: as it was
    }
  }
  return out;
}
/** A path that was noted before the move. */
export function movedPath(p: string, moved: Array<[string, string]>): string {
  for (const [a, b] of moved) if (p === a || p.startsWith(a + sep)) { const n = b + p.slice(a.length); if (existsSync(n) || !existsSync(p)) return n; }
  return p;
}
