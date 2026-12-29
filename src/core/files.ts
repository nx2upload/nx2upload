// Verified file transfers. An upload goes to "<target>.nx2up", is checked there, and only
// then takes the target's place, so a failed or corrupt transfer never costs the old file.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rename, rm, stat, truncate } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable, Writable } from "node:stream";
import { crc32 } from "node:zlib";
import { AbortedError, dirnameSd, EntryType, IntegrityError, Transport } from "../transport/types.js";

const TMP = ".nx2up";
const OLD = ".nx2old";
export type Verification = "crc" | "sha256" | "readback" | "size";
/** The helper and s2xfer keep unfinished files under another name, so "tmp" is always a finished one. */
const partsHidden = (t: Transport): boolean => t.kind === "nx2d" || t.kind === "s2xfer";
export interface FileJob {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  onPhase?: (phase: "transfer" | "verify") => void;
  resume?: boolean;
  /** Without console checksums (FTP): read the file back to compare it. Otherwise compare sizes only. */
  readBack?: boolean;
}

async function localCrc(path: string, end: number, signal?: AbortSignal): Promise<number> {
  let crc = 0;
  if (end > 0) for await (const c of createReadStream(path, { end: end - 1, highWaterMark: 1 << 20, signal })) crc = crc32(c as Buffer, crc);
  return crc;
}
async function localSha(path: string, signal?: AbortSignal): Promise<string> {
  const h = createHash("sha256");
  for await (const c of createReadStream(path, { highWaterMark: 1 << 20, signal })) h.update(c as Buffer);
  return h.digest("hex");
}
/** Equal for files with the same content. Compare only values from the same connection. */
export async function fingerprint(t: Transport, f: { local: string } | { remote: string } | object): Promise<string> {
  if ("local" in f) { const s = await stat(f.local as string); return t.sha256 ? localSha(f.local as string) : `${s.size}:${await localCrc(f.local as string, s.size)}`; }
  if (!("remote" in f)) throw new Error("nothing to compare");
  const p = f.remote as string;
  if (t.sha256) return t.sha256(p);
  if (t.caps.hash) { const h = await t.hash(p); return `${h.size}:${h.crc32}`; }
  const sink = new CrcSink(), n = await t.get(p, sink);
  return `${n}:${sink.crc}`;
}
class CrcSink extends Writable {
  crc: number;
  constructor(start = 0) { super({ highWaterMark: 1 << 20 }); this.crc = start; }
  override _write(c: Buffer, _e: string, cb: () => void): void { this.crc = crc32(c, this.crc); cb(); }
}

/** Compares a file on the console with a size and CRC. */
async function verifyRemote(t: Transport, path: string, size: number, crc: number, job: FileJob, sha: () => Promise<string>): Promise<Verification> {
  if (t.caps.hash) {
    const h = await t.hash(path);
    if (h.size !== size || h.crc32 !== crc) throw new IntegrityError(`${path} differs from the file on this computer`);
    return "crc";
  }
  const s = await t.stat(path);
  if (s.type !== EntryType.File || s.size !== size) throw new IntegrityError(`${path} has ${s.size} bytes instead of ${size}`);
  if (t.sha256) {
    if ((await t.sha256(path)) !== (await sha())) throw new IntegrityError(`${path} differs from the file on this computer`);
    return "sha256";
  }
  if (job.readBack === false) return "size";
  const sink = new CrcSink();
  await t.get(path, sink, { signal: job.signal });
  if (sink.crc !== crc) throw new IntegrityError(`${path} differs from the file on this computer`);
  return "readback";
}

/** Puts a finished, checked file in the target's place. On failure the old file comes back. */
export async function swapIn(t: Transport, tmp: string, target: string): Promise<void> {
  const old = target + OLD;
  const had = (await t.stat(target)).type;
  if (had === EntryType.Dir) throw new Error(`a folder has that name: ${target}`);
  if (had === EntryType.File) {
    if ((await t.stat(old)).type === EntryType.File) await t.del(old); // the target exists, so this is a leftover
    await t.rename(target, old);
  }
  try { await t.rename(tmp, target); } catch (e) {
    if (had === EntryType.File) await t.rename(old, target).catch(() => {});
    throw e;
  }
  if (had === EntryType.File) await t.del(old);
}
/** Ends a half swap, given what it left behind: the old file goes back if nothing took its place. */
export async function clearLeftover(t: Transport, path: string): Promise<void> {
  if (path.endsWith(OLD)) await healSwap(t, path.slice(0, -OLD.length));
  if ((await t.stat(path)).type === EntryType.File) await t.del(path);
}
/** Undoes a swap that a lost connection cut in half. */
async function healSwap(t: Transport, target: string): Promise<void> {
  if ((await t.stat(target)).type === EntryType.Missing && (await t.stat(target + OLD)).type === EntryType.File) await t.rename(target + OLD, target);
}

export async function uploadFile(t: Transport, local: string, target: string, job: FileJob = {}): Promise<Verification> {
  const before = await stat(local);
  if (!before.isFile()) throw new Error(`not a file: ${local}`);
  const total = before.size;
  const tmp = target + TMP;
  if (dirnameSd(target) !== "/") await t.mkdir(dirnameSd(target));
  await healSwap(t, target);
  if (partsHidden(t) && (await t.stat(tmp)).type === EntryType.File) await t.del(tmp); // complete but never swapped in
  let offset = job.resume ? await t.partialSize(tmp) : 0;
  if (offset > total) offset = 0;
  if (!offset) await t.discardPartial(tmp);

  job.onPhase?.("transfer");
  job.onProgress?.(offset, total);
  let crc = await localCrc(local, offset, job.signal);
  if (offset < total || total === 0 || partsHidden(t)) {
    const src = offset < total ? createReadStream(local, { start: offset, highWaterMark: 1 << 20 }) : Readable.from([]);
    try {
      await t.put(tmp, src, total, {
        offset, signal: job.signal,
        onProgress: (n) => job.onProgress?.(offset + n, total),
      });
    } finally { src.destroy(); }
    if (offset) crc = await localCrc(local, total, job.signal); // the whole file: the part sent earlier too
  }
  const after = await stat(local);
  if (after.size !== total || after.mtimeMs !== before.mtimeMs) { await t.del(tmp).catch(() => {}); throw new Error("the file changed on this computer while it was being sent"); }

  job.onPhase?.("verify");
  let how: Verification;
  try {
    // hash() reads the finished file from the card. put() only compared what arrived.
    if (!offset) crc = await localCrc(local, total, job.signal);
    how = await verifyRemote(t, tmp, total, crc, job, () => localSha(local, job.signal));
  } catch (e) {
    if (e instanceof IntegrityError) await t.del(tmp).catch(() => {});
    throw e;
  }
  if (job.signal?.aborted) throw new AbortedError();
  await swapIn(t, tmp, target);
  return how;
}

export async function downloadFile(t: Transport, remote: string, local: string, job: FileJob = {}): Promise<Verification> {
  const s = await t.stat(remote);
  if (s.type !== EntryType.File) throw new Error(`not a file on the SD card: ${remote}`);
  const part = local + ".nx2part";
  await mkdir(dirname(local), { recursive: true });
  let offset = job.resume ? await stat(part).then((x) => x.size, () => 0) : 0;
  if (offset > s.size) offset = 0;
  if (!offset) await rm(part, { force: true });
  else await truncate(part, offset);
  job.onPhase?.("transfer");
  job.onProgress?.(offset, s.size);
  const out = createWriteStream(part, { flags: offset ? "a" : "w", highWaterMark: 1 << 20 });
  try {
    if (offset < s.size) await t.get(remote, out, { offset, size: s.size, signal: job.signal, onProgress: (n) => job.onProgress?.(offset + n, s.size) });
  } finally {
    await new Promise<void>((resolve) => { out.once("close", () => resolve()); out.once("error", () => resolve()); out.end(); });
  }
  if ((await stat(part)).size !== s.size) throw new Error("the download is incomplete");
  job.onPhase?.("verify");
  let how: Verification = "size";
  if (t.caps.hash) {
    const h = await t.hash(remote);
    if (h.size !== s.size || h.crc32 !== (await localCrc(part, s.size, job.signal))) {
      await rm(part, { force: true });
      throw new IntegrityError("the downloaded file differs from the one on the SD card");
    }
    how = "crc";
  } else if (t.sha256) {
    if ((await t.sha256(remote)) !== (await localSha(part, job.signal))) {
      await rm(part, { force: true });
      throw new IntegrityError("the downloaded file differs from the one on the SD card");
    }
    how = "sha256";
  }
  const f = await open(part, "r+");
  await f.sync();
  await f.close();
  await rename(part, local);
  return how;
}

/** Writes a small file with the same temp-verify-swap steps. */
export async function writeSmall(t: Transport, target: string, data: Buffer): Promise<void> {
  const tmp = target + TMP;
  if (dirnameSd(target) !== "/") await t.mkdir(dirnameSd(target));
  await healSwap(t, target);
  if (partsHidden(t) && (await t.stat(tmp)).type === EntryType.File) await t.del(tmp);
  await t.discardPartial(tmp);
  await t.put(tmp, Readable.from([data]), data.length);
  await verifyRemote(t, tmp, data.length, crc32(data), { readBack: true }, async () => createHash("sha256").update(data).digest("hex"));
  await swapIn(t, tmp, target);
}
export async function readSmall(t: Transport, path: string, max: number): Promise<Buffer> {
  const s = await t.stat(path);
  if (s.type !== EntryType.File) throw new Error(`not a file on the SD card: ${path}`);
  if (s.size > max) throw new Error(`${path} is too large to open here (${s.size} bytes)`);
  return s.size ? t.readRange(path, 0, s.size) : Buffer.alloc(0);
}

/** File names come from the console, so check them before using them as local names. */
export function safeLocalName(name: string): string {
  if (!name || name === "." || name === ".." || /[/\\\0]/.test(name)) throw new Error(`unusable file name: ${JSON.stringify(name)}`);
  const n = name.replace(/[<>:"|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "_"); // eslint-disable-line no-control-regex
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n) ? "_" + n : n;
}
/** The helper's access token and SSH key. They belong to one console and are never copied, in either direction. */
export const isPrivate = (path: string): boolean => /^\/(config\/nx2upload|switch\/nx2upload\/data)\/(token|ssh_host_key)$/i.test(path);
/** Keys and this app's own folder are not for programs that ask from outside. */
export const isClosed = (path: string): boolean => /\.keys$/i.test(path) || /^\/(nintendo|config\/nx2upload|switch\/nx2upload\/data)(\/|$)/i.test(path);
export const isTemp = (name: string): boolean => /\.(nx2up|nx2old|s2xpart)$/i.test(name);
