// Game dumps for SeedSwap: checked on this computer, sent to the SD card, then installed on the
// console by SeedSwap. This app never writes to system memory or /Nintendo, and never reads keys.
import { createHash } from "node:crypto";
import { FileHandle, open } from "node:fs/promises";
import { basename } from "node:path";
import { basenameSd, EntryType, joinSd, Transport } from "../transport/types.js";

export const GAME_FORMATS = ["nsp", "nsz", "xci", "xcz", "nup"];
const FORMAT = /\.(nsp|nsz|xci|xcz|nup)$/i;
export interface Part { name: string; at: number; size: number }
export interface Dump {
  local: string; name: string; format: string; size: number; titleId: string | null; kind: "game" | "update" | "dlc" | null;
  /** Files inside that have a checksum. */
  checkable: number; error: string | null; warning: string | null;
}
export interface DumpOnCard { path: string; name: string; format: string; size: number }
export interface GamesState { seedswap: string | null; folder: string; keys: boolean; dumps: DumpOnCard[] }

export async function bytes(f: FileHandle, at: number, n: number): Promise<Buffer> {
  const { buffer, bytesRead } = await f.read(Buffer.alloc(n), 0, n, at);
  if (bytesRead !== n) throw new Error("the file ends too early: the dump is incomplete");
  return buffer;
}
const num = (b: Buffer, o: number): number => { const v = b.readBigUInt64LE(o); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("the file table is damaged"); return Number(v); };

/** PFS0 (NSP) and HFS0 (game card) tables differ only in magic and entry size. */
async function table(f: FileHandle, at: number, fileSize: number, magic: "PFS0" | "HFS0"): Promise<Part[]> {
  const h = await bytes(f, at, 16);
  if (h.toString("latin1", 0, 4) !== magic) throw new Error(magic === "PFS0" ? "this is not an NSP or NSZ" : "the game card table is damaged");
  const n = h.readUInt32LE(4), names = h.readUInt32LE(8), entry = magic === "PFS0" ? 0x18 : 0x40;
  if (n > 10_000 || names > 4 * 1024 * 1024) throw new Error("the file table is damaged");
  const t = await bytes(f, at + 16, n * entry + names);
  const data = at + 16 + n * entry + names;
  return Array.from({ length: n }, (_, i) => {
    const e = i * entry, s = n * entry + t.readUInt32LE(e + 16), end = t.indexOf(0, s);
    const p = { name: t.toString("utf8", s, end < 0 ? t.length : end), at: data + num(t, e), size: num(t, e + 8) };
    if (p.at + p.size > fileSize) throw new Error("the file ends too early: the dump is incomplete");
    return p;
  });
}
export async function parts(f: FileHandle, format: string, size: number): Promise<Part[]> {
  if (format === "nsp" || format === "nsz") return table(f, 0, size, "PFS0");
  // Some dumps have the card's key area, 0x1000 bytes, in front.
  for (const base of [0, 0x1000]) {
    if (size < base + 0x200 || (await bytes(f, base + 0x100, 4)).toString("latin1") !== "HEAD") continue;
    const root = await table(f, base + num(await bytes(f, base + 0x130, 8), 0), size, "HFS0");
    const out: Part[] = [];
    for (const p of root) if (p.name !== "update" && p.size > 0) out.push(...(await table(f, p.at, size, "HFS0")));
    return out;
  }
  throw new Error("this is not an XCI or XCZ");
}
interface NupFile extends Part { sha256: string }
/** NUP v1: a table with its own checksum, which holds the SHA-256 of every file. */
async function nup(f: FileHandle, size: number): Promise<{ titleId: string; kind: Dump["kind"]; files: NupFile[]; unchecked: number }> {
  const h = await bytes(f, 0, 0x80);
  if (h.toString("latin1", 0, 4) !== "NUP\x01") throw new Error(h.every((b) => !b) ? "the dump was not finished" : "this is not a NUP");
  const at = num(h, 8), len = num(h, 16);
  if (at + len > size || num(h, 0x40) > size) throw new Error("the file ends too early: the dump is incomplete");
  if (len < 0x70 || len > 512 * 1024 * 1024) throw new Error("the file table is damaged");
  const t = await bytes(f, at, len);
  if (!createHash("sha256").update(t).digest().equals(h.subarray(0x18, 0x38))) throw new Error("the file table is damaged");
  const packages = t.readUInt32LE(4), dirs = num(t, 8), count = num(t, 16), start = 0x30 + packages * 0x40 + dirs * 0x18;
  if (t.toString("latin1", 0, 4) !== "TOC\x01" || !packages || start + count * 0x50 > len) throw new Error("the file table is damaged");
  const files = new Map<string, NupFile>();
  let unchecked = 0;
  for (let i = 0; i < count; i++) {
    const e = start + i * 0x50, p = { name: `file ${i + 1}`, at: num(t, e + 16), size: num(t, e + 24), sha256: t.toString("hex", e + 32, e + 64) };
    if (!num(t, e + 8)) continue;
    if (p.at + p.size > size) throw new Error("the file ends too early: the dump is incomplete");
    if (t[e + 64] !== 0) unchecked++; // compressed: the checksum is of the unpacked file
    else if (p.size !== num(t, e + 8)) throw new Error("the file table is damaged");
    else files.set(`${p.at}:${p.size}:${p.sha256}`, p); // packages can share a file
  }
  return { titleId: t.readBigUInt64LE(0x30).toString(16).toUpperCase().padStart(16, "0"), kind: (["game", "update", "dlc", "dlc"] as const)[t[0x30 + 24]] ?? null, files: [...files.values()], unchecked };
}
const CONTENT = /^([0-9a-f]{32})(\.cnmt)?\.nca$/i;

/** Reads the tables only, so it is quick for any size. */
export async function inspect(local: string): Promise<Dump> {
  const name = basename(local), format = FORMAT.exec(name)?.[1].toLowerCase() ?? "";
  const d: Dump = { local, name, format, size: 0, titleId: null, kind: null, checkable: 0, error: null, warning: null };
  if (!format) return { ...d, error: "Not an NSP, NSZ, XCI, XCZ or NUP file." };
  try {
    const f = await open(local, "r");
    try {
      const s = await f.stat();
      if (!s.isFile()) throw new Error("this is a folder");
      d.size = s.size;
      if (format === "nup") {
        const n = await nup(f, s.size);
        return { ...d, titleId: n.titleId, kind: n.kind, checkable: n.files.length, warning: n.unchecked ? `${n.unchecked} compressed files cannot be checked before sending.` : null };
      }
      const list = await parts(f, format, s.size);
      if (!list.some((p) => /\.nc[az]$/i.test(p.name))) throw new Error("there is no game content in it");
      d.checkable = list.filter((p) => CONTENT.test(p.name)).length;
      const id = list.map((p) => /^([0-9a-f]{16})[0-9a-f]{16}\.tik$/i.exec(p.name)?.[1]).find(Boolean) ?? /[[(]([0-9a-f]{16})[\])]/i.exec(name)?.[1];
      if (id) { d.titleId = id.toUpperCase(); d.kind = /000$/.test(d.titleId) ? "game" : /800$/.test(d.titleId) ? "update" : "dlc"; }
      if (!list.some((p) => /\.cnmt\.nc[az]$/i.test(p.name))) d.warning = "It has no content list, so SeedSwap may refuse it.";
    } finally { await f.close(); }
  } catch (e) { d.error = (e as Error).message; }
  return d;
}

/** Walks a TAR to its end mark. A dump that was cut short can still have its full size. */
export async function verifyTar(local: string): Promise<number> {
  const f = await open(local, "r");
  try {
    const size = (await f.stat()).size;
    let at = 0, n = 0, paxSize: number | null = null;
    while (at + 512 <= size) {
      const h = await bytes(f, at, 512);
      if (h.every((b) => !b)) { if (!n || size - at > 20480) break; return n; }
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
      if (parseInt(h.toString("latin1", 148, 156).replace(/\0/g, " ").trim(), 8) !== sum) break;
      const type = String.fromCharCode(h[156]);
      let len = h[124] & 0x80 ? Number(h.readBigUInt64BE(128)) : parseInt(h.toString("latin1", 124, 136).replace(/\0/g, " ").trim() || "0", 8);
      if (type === "x") { const v = /(?:^|\n)\d+ size=(\d+)\n/.exec((await bytes(f, at + 512, Math.min(len, 65536))).toString("utf8")); paxSize = v ? Number(v[1]) : null; } else if (type !== "L" && type !== "g") { if (paxSize !== null) len = paxSize; paxSize = null; n++; }
      if (!Number.isSafeInteger(len) || len < 0) break;
      at += 512 + Math.ceil(len / 512) * 512;
    }
    throw new Error(`${basename(local)} is damaged or was not finished. Dump the game again.`);
  } finally { await f.close(); }
}

/** Compares each file inside with the SHA-256 that the dump has for it. */
export async function verify(local: string, progress: (done: number, total: number) => void, signal: AbortSignal): Promise<number> {
  const format = FORMAT.exec(local)?.[1].toLowerCase() ?? "";
  const f = await open(local, "r");
  try {
    const fileSize = (await f.stat()).size;
    const list = format === "nup" ? (await nup(f, fileSize)).files : (await parts(f, format, fileSize)).filter((p) => CONTENT.test(p.name)).map((p) => ({ ...p, sha256: CONTENT.exec(p.name)![1].toLowerCase() }));
    const total = list.reduce((n, p) => n + p.size, 0), buf = Buffer.alloc(4 * 1024 * 1024);
    let done = 0;
    for (const p of list) {
      const h = createHash("sha256");
      for (let o = 0; o < p.size;) {
        signal.throwIfAborted();
        const { bytesRead } = await f.read(buf, 0, Math.min(buf.length, p.size - o), p.at + o);
        if (!bytesRead) throw new Error("the file ends too early: the dump is incomplete");
        h.update(buf.subarray(0, bytesRead));
        o += bytesRead;
        progress((done += bytesRead), total);
      }
      if (!h.digest("hex").startsWith(p.sha256)) throw new Error(`${basename(local)} is damaged: ${p.name} does not match its checksum. Dump the game again.`);
    }
    return list.length;
  } finally { await f.close(); }
}

/** SeedSwap's own rule: a card with /seedswap from an old version keeps using it. */
export async function dumpFolder(t: Transport): Promise<string> { return (await t.stat("/seedswap")).type === EntryType.Dir ? "/seedswap/nsp" : "/switch/seedswap/nsp"; }

export async function gamesState(t: Transport): Promise<GamesState> {
  const folder = await dumpFolder(t);
  const file = async (p: string): Promise<boolean> => (await t.stat(p)).type === EntryType.File;
  let seedswap: string | null = null;
  for (const p of ["/switch/seedswap.nro", "/switch/seedswap/seedswap.nro"]) if (!seedswap && (await file(p))) seedswap = p;
  const list = (await t.stat(folder)).type === EntryType.Dir ? await t.list(folder) : [];
  return {
    seedswap, folder, keys: (await file("/switch/prod.keys")) || (await file(joinSd(folder.slice(0, -4), "prod.keys"))),
    dumps: list.filter((e) => FORMAT.test(e.name)).map((e) => ({ path: joinSd(folder, e.name), name: basenameSd(e.name).replace(FORMAT, ""), format: FORMAT.exec(e.name)![1].toLowerCase(), size: e.size })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
