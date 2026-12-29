// A trash for the SD card. A deleted item moves to /switch/nx2upload/data/trash/<id>/<n>/<name>, next
// to an info.json that says where it was. Moving is a rename, so it is quick at any size. It
// frees no space: that takes emptying the trash, which only the user starts.
import { randomBytes } from "node:crypto";
import { basenameSd, dirnameSd, EntryType, joinSd, Transport } from "../transport/types.js";
import { readSmall, writeSmall } from "./files.js";

export const TRASH = "/switch/nx2upload/data/trash";
const ID = /^\d{13}-[0-9a-f]{6}$/;
export interface Trashed { key: string; from: string; name: string; dir: boolean; size: number | null; at: number }
interface Info { at: number; items: Array<{ from: string; dir: boolean; size: number | null }> }
export const inTrash = (p: string): boolean => (p.toLowerCase() + "/").startsWith(TRASH + "/");

export async function moveToTrash(t: Transport, paths: string[], now = Date.now()): Promise<{ id: string; moved: number }> {
  if (paths.some(inTrash)) throw new Error("That is in the trash already. Empty the trash to delete it.");
  if (paths.some((p) => (TRASH + "/").startsWith(p.toLowerCase() + "/"))) throw new Error("That folder holds the trash, so it cannot go there.");
  const items: Info["items"] = [];
  for (const from of paths) { const s = await t.stat(from); if (s.type === EntryType.Missing) throw new Error(`${from} is no longer there.`); items.push({ from, dir: s.type === EntryType.Dir, size: s.type === EntryType.File ? s.size : null }); }
  const id = `${now}-${randomBytes(3).toString("hex")}`, home = `${TRASH}/${id}`;
  // The record goes first: whatever happens next, each moved item can be put back.
  await writeSmall(t, `${home}/info.json`, Buffer.from(JSON.stringify({ at: now, items } satisfies Info)));
  let moved = 0;
  try {
    for (const [n, i] of items.entries()) { await t.mkdir(`${home}/${n}`); await t.rename(i.from, `${home}/${n}/${basenameSd(i.from)}`); moved++; }
  } catch (e) {
    if (!moved) await t.del(home, true).catch(() => {});
    throw e;
  }
  return { id, moved };
}
async function info(t: Transport, id: string): Promise<Info | null> {
  try { const j = JSON.parse((await readSmall(t, `${TRASH}/${id}/info.json`, 1 << 20)).toString("utf8")) as Info; return Array.isArray(j.items) ? j : null; } catch (e) { if (!t.alive) throw e; return null; }
}
export async function listTrash(t: Transport): Promise<Trashed[]> {
  if ((await t.stat(TRASH)).type !== EntryType.Dir) return [];
  const out: Trashed[] = [];
  for (const d of await t.list(TRASH)) {
    if (d.type !== EntryType.Dir || !ID.test(d.name)) continue;
    const i = await info(t, d.name);
    for (const n of await t.list(`${TRASH}/${d.name}`)) {
      if (n.type !== EntryType.Dir || !/^\d+$/.test(n.name)) continue;
      const was = i?.items[Number(n.name)];
      for (const e of await t.list(`${TRASH}/${d.name}/${n.name}`)) out.push({ key: `${d.name}/${n.name}/${e.name}`, from: was?.from ?? "", name: e.name, dir: e.type === EntryType.Dir, size: e.type === EntryType.File ? e.size : null, at: i?.at ?? Number(d.name.slice(0, 13)) });
    }
  }
  return out.sort((a, b) => b.at - a.at || a.from.localeCompare(b.from));
}
const split = (key: string): [string, string] => {
  const m = /^(\d{13}-[0-9a-f]{6})\/(\d+)\/([^/]+)$/.exec(key);
  if (!m) throw new Error("unknown item in the trash");
  return [m[1], `${TRASH}/${key}`];
};
async function tidy(t: Transport, id: string): Promise<void> {
  const home = `${TRASH}/${id}`;
  for (const n of await t.list(home)) if (n.type === EntryType.Dir && (await t.list(`${home}/${n.name}`)).length) return;
  await t.del(home, true);
}
/** Puts an item back where it was. Never replaces what is there now. */
export async function restore(t: Transport, key: string, allowed: (path: string) => void): Promise<string> {
  const [id, path] = split(key), i = await info(t, id), to = i?.items[Number(key.split("/")[1])]?.from;
  if (!to) throw new Error("There is no record of where this was. Its files are in " + dirnameSd(path));
  allowed(to);
  if ((await t.stat(to)).type !== EntryType.Missing) throw new Error(`${to} exists again. Rename or delete it first.`);
  if (dirnameSd(to) !== "/") await t.mkdir(dirnameSd(to));
  await t.rename(path, to);
  await tidy(t, id);
  return to;
}
/** Puts back everything that one delete moved. */
export async function undo(t: Transport, id: string, allowed: (path: string) => void): Promise<number> {
  if (!ID.test(id)) throw new Error("unknown delete");
  const mine = (await listTrash(t)).filter((x) => x.key.startsWith(id + "/"));
  for (const x of mine) await restore(t, x.key, allowed);
  return mine.length;
}
/** Deletes for good: one item, or everything. */
export async function purge(t: Transport, keys: string[] | null): Promise<void> {
  if (keys) for (const k of keys) { const [id, path] = split(k); await t.del(path, true); await tidy(t, id); }
  else if ((await t.stat(TRASH)).type === EntryType.Dir) for (const e of await t.list(TRASH)) await t.del(joinSd(TRASH, e.name), true);
}
