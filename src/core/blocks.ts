// Small updates for a copy that is one file: the AppImage of Linux and the portable program of Windows.
// A release comes with a list of the blocks of such a file. Blocks that this copy has too are taken from it, and only
// the others are loaded. Blocks end where their content says so, so a change moves only the blocks around it.
// The result has to be the released file, byte for byte: its checksum is the one that GitHub gives for it.
import { createHash } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { brotliCompress, brotliDecompress } from "node:zlib";

const LEAST = 8 << 10, MOST = 128 << 10, END = 0xfffe0000; // on average about 40 KB
const GEAR = Uint32Array.from({ length: 256 }, (_, i) => createHash("sha256").update(`nx2upload ${i}`).digest().readUInt32LE(0)); // never change: lists of older releases stay readable
const breathe = (): Promise<void> => new Promise((r) => setImmediate(r));

export interface Block { at: number; size: number; id: string }
export interface Blocks { v: 1; size: number; sha256: string; blocks: Array<[size: number, id: string]> }

export async function cut(b: Buffer): Promise<Block[]> {
  const out: Block[] = [];
  for (let at = 0, seen = 0; at < b.length; ) {
    const last = Math.min(at + MOST, b.length);
    let i = Math.min(at + LEAST, last), h = 0;
    for (; i < last; i++) { h = ((h << 1) + GEAR[b[i]]) >>> 0; if ((h & END) === 0) { i++; break; } }
    out.push({ at, size: i - at, id: createHash("sha256").update(b.subarray(at, i)).digest("hex").slice(0, 32) });
    at = i;
    if (at - seen > 4 << 20) { seen = at; await breathe(); } // the window stays alive
  }
  return out;
}
export async function packBlocks(b: Buffer): Promise<Buffer> {
  const list: Blocks = { v: 1, size: b.length, sha256: createHash("sha256").update(b).digest("hex"), blocks: (await cut(b)).map((x) => [x.size, x.id]) };
  return promisify(brotliCompress)(JSON.stringify(list));
}
export async function readBlocks(packed: Buffer, size: number, sha256: string): Promise<Blocks> {
  const l = JSON.parse((await promisify(brotliDecompress)(packed, { maxOutputLength: 16 << 20 })).toString("utf8")) as Blocks;
  if (l.v !== 1 || l.size !== size || l.sha256 !== sha256 || !Array.isArray(l.blocks) || !l.blocks.every((x) => Array.isArray(x) && Number.isSafeInteger(x[0]) && x[0] > 0 && x[0] <= MOST && /^[0-9a-f]{32}$/.test(x[1])) || l.blocks.reduce((n, x) => n + x[0], 0) !== size) throw new Error("The small update is damaged.");
  return l;
}

export interface Plan { /** From this copy. */ have: Array<{ to: number; from: number; size: number }>; /** From the release. */ load: Array<{ at: number; size: number }>; bytes: number }
const GAP = 64 << 10; // two parts that are this close are loaded as one
export async function plan(old: Buffer, l: Blocks): Promise<Plan> {
  const mine = new Map((await cut(old)).map((x) => [x.id, x]));
  const have: Plan["have"] = [], load: Plan["load"] = [];
  let at = 0;
  for (const [size, id] of l.blocks) {
    const m = mine.get(id), last = load.at(-1);
    if (m && m.size === size) have.push({ to: at, from: m.at, size });
    else if (last && at - last.at - last.size <= GAP) last.size = at + size - last.at;
    else load.push({ at, size });
    at += size;
  }
  return { have, load, bytes: load.reduce((n, x) => n + x.size, 0) };
}
/** Puts the released file together. part: loads one part of it. */
export async function join(old: string | Buffer, l: Blocks, p: Plan, to: string, part: (at: number, size: number) => Promise<Buffer>): Promise<void> {
  const mine = typeof old === "string" ? await readFile(old) : old, all = Buffer.allocUnsafe(l.size).fill(0);
  for (const h of p.have) mine.copy(all, h.to, h.from, h.from + h.size);
  const todo = [...p.load];
  const work = async (): Promise<void> => { for (let x; (x = todo.shift()); ) { const d = await part(x.at, x.size); if (d.length !== x.size) throw new Error("The server sent another part than asked."); d.copy(all, x.at); } };
  await Promise.all([work(), work(), work(), work()]);
  if (createHash("sha256").update(all).digest("hex") !== l.sha256) throw new Error("The download does not match its checksum.");
  const f = await open(to, "wx");
  try { await f.writeFile(all); await f.sync(); } finally { await f.close(); }
  if (createHash("sha256").update(await readFile(to)).digest("hex") !== l.sha256) throw new Error("The disk did not keep the update.");
}
