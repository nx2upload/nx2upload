// FTP transport for the ftpd kaiHEN plugin (:5000). It has no checksums: callers verify by
// reading back (core/files.ts).
import { Client, FTPError } from "basic-ftp";
import { Readable, Transform, Writable } from "node:stream";
import { crc32 } from "node:zlib";
import { AbortedError, assertSdPath, basenameSd, DirEntry, dirnameSd, EntryType, HashResult, RemoteError, StatResult, TransferOptions, Transport } from "./types.js";

export const FTP_PORT = 5000;
/** OunceShell, the file manager that comes with kaiHEN: its - button starts an FTP server here. */
export const OUNCESHELL_PORT = 1337;
/** In the greeting of KaiDump's server, which offers a dump and not the SD card. */
export const KAIDUMP_BANNER = "KaiDump read-only FTP";

export class FtpTransport implements Transport {
  readonly kind = "ftp";
  readonly caps = { hash: false, copy: false, parallel: true };
  private client: Client | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly opts: { host: string; port?: number; kaidump?: boolean }) {}

  get alive(): boolean { return !!this.client && !this.client.closed; }

  async connect(): Promise<void> {
    const c = new Client(30_000);
    let late = false; // a sleeping console never answers; one that wakes up took 12 seconds at most
    const t = setTimeout(() => { late = true; c.close(); }, 15_000);
    try {
      const w = await c.access({ host: this.opts.host, port: this.opts.port ?? FTP_PORT, user: "anonymous", password: "nx2upload" });
      // Both can use port 5000, and one must never be taken for the other.
      if (w.message.includes(KAIDUMP_BANNER) !== !!this.opts.kaidump) throw new Error(this.opts.kaidump ? "KaiDump stopped sending" : "KaiDump's dump server answers there, not the SD card. Stop its FTP export, then connect again.");
    } catch (e) { c.close(); throw late ? new Error(`no answer from ${this.opts.host}`) : e; } finally { clearTimeout(t); }
    this.client = c;
  }
  async close(): Promise<void> { this.client?.close(); this.client = null; }

  private run<T>(fn: (c: Client) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const go = async (): Promise<T> => {
      if (signal?.aborted) throw new AbortedError();
      const c = this.client;
      if (!c || c.closed) throw new Error("not connected");
      const onAbort = (): void => c.close();
      signal?.addEventListener("abort", onAbort, { once: true });
      try { return await fn(c); } catch (e) {
        if (signal?.aborted) throw new AbortedError();
        // 421, 425 and 426 report a broken connection, not a refusal: the queue tries those again.
        if (e instanceof FTPError && ![421, 425, 426].includes(e.code)) throw new RemoteError(e.code, e.message);
        throw e;
      } finally { signal?.removeEventListener("abort", onAbort); }
    };
    const p = this.tail.then(go, go);
    this.tail = p.catch(() => {});
    return p;
  }

  async info(): Promise<{ freeBytes: number | null; text: string }> {
    await this.run((c) => c.send("NOOP"));
    return { freeBytes: null, text: "FTP" };
  }
  async list(path: string): Promise<DirEntry[]> {
    assertSdPath(path);
    const l = await this.run((c) => c.list(path));
    return l.filter((e) => e.name !== "." && e.name !== "..").map((e) => ({ name: e.name, size: e.isDirectory ? 0 : e.size, type: e.isDirectory ? EntryType.Dir : EntryType.File }));
  }
  /** Lists the parent, because FTP errors do not tell "missing" from other failures. */
  async stat(path: string): Promise<StatResult> {
    assertSdPath(path);
    if (path === "/") return { type: EntryType.Dir, size: 0 };
    let entries: DirEntry[];
    try { entries = await this.list(dirnameSd(path)); } catch (e) {
      if (e instanceof RemoteError && e.status === 550) {
        if (dirnameSd(path) === "/") throw e;
        if ((await this.stat(dirnameSd(path))).type !== EntryType.Dir) return { type: EntryType.Missing, size: 0 };
      }
      throw e;
    }
    const n = basenameSd(path).toLowerCase();
    const e = entries.find((x) => x.name.toLowerCase() === n);
    return e ? { type: e.type, size: e.size } : { type: EntryType.Missing, size: 0 };
  }
  async get(path: string, sink: Writable, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const size = (await this.stat(path)).size;
    let got = 0;
    // basic-ftp ends the stream that it writes to; the sink belongs to the caller.
    const pass = new Writable({ highWaterMark: 1 << 20, write(c: Buffer, _e, cb) { got += c.length; opts.onProgress?.(got); sink.write(c, cb); } });
    await this.run((c) => c.downloadTo(pass, path, opts.offset ?? 0), opts.signal);
    if ((opts.offset ?? 0) + got !== size) throw new Error(`the download ended early: ${got} bytes`);
    return got;
  }
  async readRange(path: string, offset: number, length: number): Promise<Buffer> {
    assertSdPath(path);
    // FTP cannot stop at a length, so this uses a connection of its own and drops it.
    const c = new Client(30_000);
    const parts: Buffer[] = [];
    let n = 0;
    try {
      await c.access({ host: this.opts.host, port: this.opts.port ?? FTP_PORT, user: "anonymous", password: "nx2upload" });
      const sink = new Writable({ write(b: Buffer, _e, cb) { parts.push(b); n += b.length; if (n >= length) c.close(); cb(); } });
      await c.downloadTo(sink, path, offset).catch((e) => { if (n < length) throw e; });
    } finally { c.close(); }
    return Buffer.concat(parts).subarray(0, length);
  }
  async put(path: string, source: Readable, total: number, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const offset = opts.offset ?? 0;
    if (dirnameSd(path) !== "/") await this.mkdir(dirnameSd(path));
    let sent = 0;
    let crc = 0;
    const meter = new Transform({ transform(c: Buffer, _e, cb) { sent += c.length; crc = crc32(c, crc); opts.onProgress?.(sent); cb(null, c); } });
    source.on("error", (e) => meter.destroy(e));
    source.pipe(meter);
    await this.run((c) => (offset ? c.appendFrom(meter, path) : c.uploadFrom(meter, path)), opts.signal);
    if (offset + sent !== total) throw new Error("the file changed while it was being sent");
    return crc;
  }
  async partialSize(path: string): Promise<number> { const s = await this.stat(path); return s.type === EntryType.File ? s.size : 0; }
  async discardPartial(path: string): Promise<void> { if ((await this.stat(path)).type === EntryType.File) await this.del(path); }
  async mkdir(path: string): Promise<void> {
    assertSdPath(path);
    let cur = "";
    for (const s of path.slice(1).split("/")) {
      cur += "/" + s;
      const t = (await this.stat(cur)).type;
      if (t === EntryType.File) throw new Error(`a file has that name: ${cur}`);
      const p = cur;
      if (t === EntryType.Missing) await this.run((c) => c.send(`MKD ${p}`));
    }
  }
  async del(path: string, recursive = false): Promise<void> {
    assertSdPath(path);
    if (path === "/") throw new Error("the SD root cannot be deleted");
    const s = await this.stat(path);
    if (s.type === EntryType.Missing) throw new RemoteError(550, `not found: ${path}`);
    if (s.type === EntryType.File) { await this.run((c) => c.send(`DELE ${path}`)); return; }
    if (recursive) for (const e of await this.list(path)) await this.del(`${path}/${e.name}`, true);
    await this.run((c) => c.send(`RMD ${path}`));
  }
  async rename(from: string, to: string): Promise<void> {
    assertSdPath(from);
    assertSdPath(to);
    await this.run((c) => c.rename(from, to));
  }
  async hash(_p: string): Promise<HashResult> { throw new Error("FTP cannot checksum files"); }
  async copy(_a: string, _b: string): Promise<void> { throw new Error("FTP cannot copy on the console"); }
}
