// One folder on this computer for everything that the app puts there: <home>/nx2upload, with Downloads and
// Backups in it. Up to 0.1.3 they were Downloads/nx2upload and Documents/nx2upload backups. Not in Documents,
// which often goes to a cloud, and not in Downloads, which people empty.
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, lstatSync } from "node:fs";
import { dirname, join, sep } from "node:path";

export interface Places { home: string; downloads: string; documents: string }
export interface Folders { downloadDir: string; backupDir: string }
export const inFolder = (root: string): Folders => ({ downloadDir: join(root, "Downloads"), backupDir: join(root, "Backups") });
/** The one folder that holds both, or null when the user keeps them apart. */
export const folderOf = (f: Folders): string | null => { const r = dirname(f.downloadDir), x = inFolder(r); return x.downloadDir === f.downloadDir && x.backupDir === f.backupDir ? r : null; };

const isDir = (p: string): boolean => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
/** Moves what is in a folder to another one. Nothing is replaced: what is in both stays where it is. */
function merge(from: string, to: string): void {
  for (const n of readdirSync(from)) {
    const a = join(from, n), b = join(to, n);
    if (!existsSync(b)) renameSync(a, b); else if (isDir(a) && isDir(b)) merge(a, b);
  }
  if (!readdirSync(from).length) rmdirSync(from);
}
/** Where both folders are, after moving them from their old places. A folder that the user chose stays, and so
 *  does one that cannot be moved. moved: what changed its place, for paths that were noted before. */
export function oneFolder(kept: Partial<Folders>, at: Places): Folders & { moved: Array<[string, string]>; failed: string[] } {
  const now = inFolder(join(at.home, "nx2upload")), old: Folders = { downloadDir: join(at.downloads, "nx2upload"), backupDir: join(at.documents, "nx2upload backups") };
  const out = { ...now, moved: [] as Array<[string, string]>, failed: [] as string[] };
  for (const k of ["downloadDir", "backupDir"] as const) {
    if (kept[k] && kept[k] !== old[k]) { out[k] = kept[k]; continue; }
    if (!isDir(old[k])) continue;
    try {
      if (existsSync(now[k])) merge(old[k], now[k]); else { mkdirSync(dirname(now[k]), { recursive: true }); renameSync(old[k], now[k]); }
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
