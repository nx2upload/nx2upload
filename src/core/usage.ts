// What fills the SD card: folder sizes, large files, leftovers of transfers, and the same large
// file twice. It only looks. Deleting goes through the same guarded path as on the Files page.
import { AbortedError, EntryType, joinSd, Transport } from "../transport/types.js";
import { fingerprint, isTemp } from "./files.js";
import { inTrash } from "./trash.js";

export interface Item { path: string; size: number }
/** A folder or file of the card, for the picture of it. c: what is in a folder, the largest first. rest: small things that are not named, and how many. */
export interface Node { n: string; s: number; k: number; c?: Node[]; rest?: { s: number; k: number } }
export interface Usage { tree: Node; files: number; bytes: number; folders: Item[]; large: Item[]; leftovers: Item[]; twins: Item[][]; /** Not looked into: the console's own content. */ skipped: string[]; unread: number; /** Bytes that emptying the trash would free. */ trash: number }
const NAMED = 40, SMALL = 0.004;
const TWIN = 16 * 1024 * 1024;

export async function usage(t: Transport, signal: AbortSignal, onProgress: (files: number, path: string) => void): Promise<Usage> {
  const all: Item[] = [], sums = new Map<string, number>(), out: Usage = { tree: { n: "", s: 0, k: 0 }, files: 0, bytes: 0, folders: [], large: [], leftovers: [], twins: [], skipped: [], unread: 0, trash: 0 };
  const walk = async (dir: string, depth: number, name: string): Promise<Node> => {
    if (signal.aborted) throw new AbortedError();
    onProgress(all.length, dir);
    let n = 0, k = 0;
    const c: Node[] = [];
    const l = await t.list(dir).catch((e) => { if (dir === "/" || !t.alive) throw e; out.unread++; return []; });
    for (const e of l) {
      const p = joinSd(dir, e.name);
      if (p.toLowerCase() === "/nintendo") { out.skipped.push(p); continue; }
      if (e.type === EntryType.Dir) { if (depth < 24) { const x = await walk(p, depth + 1, e.name); c.push(x); n += x.s; k += x.k; } } else { all.push({ path: p, size: e.size }); c.push({ n: e.name, s: e.size, k: 1 }); n += e.size; k++; if (all.length > 300_000) throw new Error("There are too many files on the card."); }
    }
    if (depth > 0 && depth <= 2) sums.set(dir, n);
    c.sort((a, b) => b.s - a.s);
    const cut = c.findIndex((x, i) => i >= NAMED || x.s < n * SMALL || !x.s), few = cut < 0 ? [] : c.splice(cut);
    return { n: name, s: n, k, c, ...(few.length ? { rest: { s: few.reduce((a, x) => a + x.s, 0), k: few.length } } : {}) };
  };
  out.tree = await walk("/", 0, "");
  out.bytes = out.tree.s;
  out.files = all.length;
  out.folders = [...sums].map(([path, size]) => ({ path, size })).sort((a, b) => b.size - a.size).slice(0, 12);
  const kept = all.filter((f) => !inTrash(f.path));
  out.trash = all.reduce((n, f) => n + (inTrash(f.path) ? f.size : 0), 0);
  out.leftovers = kept.filter((f) => isTemp(f.path));
  out.large = kept.filter((f) => !isTemp(f.path)).sort((a, b) => b.size - a.size).slice(0, 20);
  const by = new Map<number, Item[]>();
  for (const f of kept) if (f.size >= TWIN && !isTemp(f.path)) by.set(f.size, [...(by.get(f.size) ?? []), f]);
  out.twins = [...by.values()].filter((g) => g.length > 1).sort((a, b) => b[0].size - a[0].size).slice(0, 20);
  return out;
}
/** Groups files of one size by content. */
export async function sameContent(t: Transport, paths: string[]): Promise<string[][]> {
  const by = new Map<string, string[]>();
  for (const p of paths) { const k = await fingerprint(t, { remote: p }); by.set(k, [...(by.get(k) ?? []), p]); }
  return [...by.values()].filter((g) => g.length > 1);
}
