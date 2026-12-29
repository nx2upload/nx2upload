// An SD card in this computer's reader, as a connection. Only used to put the console pack on it.
// It counts as FTP: nothing on the other side can check a file, so what was written is read back.
import { createReadStream } from "node:fs";
import * as fs from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import { crc32 } from "node:zlib";
import { type FileTimes, assertSdPath, DirEntry, EntryType, HashResult, RemoteError, StatResult, TransferOptions, Transport } from "./types.js";

export class CardTransport implements Transport {
  readonly kind = "ftp";
  readonly caps = { hash: false, copy: false, parallel: false };
  readonly alive = true;
  constructor(private readonly root: string) {}
  private at(p: string): string {
    assertSdPath(p);
    const f = resolve(join(this.root, p));
    if (f !== resolve(this.root) && !f.startsWith(resolve(this.root) + (resolve(this.root).endsWith(sep) ? "" : sep))) throw new Error(`outside the card: ${p}`);
    return f;
  }
  async connect(): Promise<void> {}
  async close(): Promise<void> {}
  async info(): Promise<{ freeBytes: number | null; text: string }> { const s = await fs.statfs(this.root); return { freeBytes: s.bavail * s.bsize, text: "SD card in this computer" }; }
  async stat(p: string): Promise<StatResult> {
    // A link could lead away from the card, so it is not followed.
    const s = await fs.lstat(this.at(p)).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT" || e.code === "ENOTDIR") return null; throw e; });
    if (s && !s.isFile() && !s.isDirectory()) throw new Error(`${p} is not a normal file`);
    return s ? { type: s.isDirectory() ? EntryType.Dir : EntryType.File, size: s.isDirectory() ? 0 : s.size } : { type: EntryType.Missing, size: 0 };
  }
  async times(p: string): Promise<FileTimes> { const s = await fs.lstat(this.at(p)); return { made: s.birthtimeMs || null, saved: s.mtimeMs || null }; }
  async list(p: string): Promise<DirEntry[]> {
    const out: DirEntry[] = [];
    for (const e of await fs.readdir(this.at(p), { withFileTypes: true })) if (e.isFile() || e.isDirectory()) out.push({ name: e.name, type: e.isDirectory() ? EntryType.Dir : EntryType.File, size: e.isFile() ? (await fs.stat(join(this.at(p), e.name))).size : 0 });
    return out;
  }
  async get(p: string, sink: Writable, opts: TransferOptions = {}): Promise<number> {
    let n = 0;
    for await (const c of createReadStream(this.at(p), { start: opts.offset ?? 0 }) as AsyncIterable<Buffer>) { await new Promise<void>((ok, no) => sink.write(c, (e) => (e ? no(e) : ok()))); n += c.length; opts.onProgress?.(n); }
    return n;
  }
  async readRange(p: string, offset: number, length: number): Promise<Buffer> {
    const f = await fs.open(this.at(p)), b = Buffer.alloc(length);
    try { const { bytesRead } = await f.read(b, 0, length, offset); return b.subarray(0, bytesRead); } finally { await f.close(); }
  }
  async put(p: string, source: Readable, total: number, opts: TransferOptions = {}): Promise<number> {
    const at = opts.offset ?? 0, f = await fs.open(this.at(p), at ? "r+" : "w");
    let crc = 0, n = 0;
    try {
      for await (const c of source as AsyncIterable<Buffer>) { await f.write(c, 0, c.length, at + n); crc = crc32(c, crc); n += c.length; opts.onProgress?.(n); }
      if (at + n !== total) throw new Error("the file changed while it was being written");
      await f.sync(); // the card may be pulled out soon
    } finally { await f.close(); }
    return crc;
  }
  async partialSize(p: string): Promise<number> { return (await this.stat(p)).size; }
  async discardPartial(p: string): Promise<void> { if ((await this.stat(p)).type === EntryType.File) await fs.unlink(this.at(p)); }
  async mkdir(p: string): Promise<void> { await fs.mkdir(this.at(p), { recursive: true }); }
  async del(p: string, recursive = false): Promise<void> { if (p === "/") throw new Error("the SD root cannot be deleted"); if ((await this.stat(p)).type === EntryType.Dir) { if (recursive) await fs.rm(this.at(p), { recursive: true }); else await fs.rmdir(this.at(p)); } else await fs.unlink(this.at(p)); }
  async rename(a: string, b: string): Promise<void> {
    if (a.toLowerCase() !== b.toLowerCase() && (await this.stat(b)).type !== EntryType.Missing) throw new RemoteError(17, "the target already exists");
    await fs.rename(this.at(a), this.at(b));
  }
  async hash(): Promise<HashResult> { throw new Error("not available"); }
  async copy(): Promise<void> { throw new Error("not available"); }
}
