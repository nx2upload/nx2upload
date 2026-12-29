// The helper with SW2Transfer's server in it (plugin/fast): large files go over that server's many
// connections, and everything else, checking them included, stays with the helper. An upload is written
// to the name that the helper gives unfinished files, so that either way continues what the other began.
import type { Readable, Writable } from "node:stream";
import { log } from "../core/log.js";
import { Nx2dClient, FrameOptions, PART } from "./frame.js";
import { FillError, Sw2Client } from "./sw2.js";
import { AbortedError, assertSdPath, RemoteError, TransferOptions } from "./types.js";

/** Smaller files are done before more connections pay off. */
const FROM = 4 << 20;
/** After a failure the helper's own way is used for this long. */
const REST_MS = 60_000;
/** The password for SW2Transfer's web page, command line and FTP. Fast transfers are on while the file is there. */
export const FAST_FILE = "/switch/nx2upload/data/fast", FAST_MARK = "/switch/nx2upload/data/fast.starting";
const PASSWORD = /^[A-Za-z0-9]{8,64}$/;

/** Unfinished uploads that keep their full size on the card, because the network went away with them: how
 *  much of each is good. When the app itself ends, this is lost, and the checksum finds the gaps. */
const marks = new Map<string, number>();

export class FastClient extends Nx2dClient {
  private many: Sw2Client | null = null;
  private restUntil = 0;
  constructor(private readonly at: FrameOptions & { token: string }) { super(at); }

  /** SW2Transfer's server, or null: then the helper does it alone. */
  private async quick(bytes: number, signal?: AbortSignal): Promise<Sw2Client | null> {
    if (bytes < FROM || Date.now() < this.restUntil || signal?.aborted) return null;
    if (this.many) return this.many;
    const s = await this.sysinfo();
    if (s.fast !== "on" || !s.fastPort) return null;
    try {
      const password = (await this.readRange(FAST_FILE, 0, (await this.stat(FAST_FILE)).size)).toString("latin1").trim();
      if (!PASSWORD.test(password)) throw new Error("no usable password on the card");
      const c = new Sw2Client({ host: this.at.host, port: s.fastPort, password });
      try { await c.connect(); } catch (e) { await c.close(); throw e; }
      return (this.many = c);
    } catch (e) { await this.rest("cannot be used", e as Error); return null; }
  }
  private async rest(what: string, e: Error): Promise<void> {
    log(`fast transfers: ${what}, the helper goes on alone for a while`, { error: e.message });
    this.restUntil = Date.now() + REST_MS;
    const c = this.many;
    this.many = null;
    await c?.close();
  }

  override async put(path: string, source: Readable, total: number, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const offset = opts.offset ?? 0, key = `${this.at.host} ${path}`, c = await this.quick(total - offset, opts.signal);
    if (!c) {
      if (offset && marks.has(key)) await this.room(path + PART, offset);
      marks.delete(key);
      return super.put(path, source, total, opts);
    }
    const part = path + PART;
    if (offset) await this.room(part, offset); // drops what a cut-off transfer left behind this point
    await this.room(part, total);
    let crc: number;
    try { crc = await c.fill(part, source as AsyncIterable<Buffer>, total, opts); } catch (e) {
      if (!(e instanceof FillError)) throw e;
      if (!(e.why instanceof AbortedError)) await this.rest("an upload stopped", e.why);
      // What is left must not look longer than it is good for: the next try goes on at its end.
      marks.set(key, e.whole);
      await this.room(part, e.whole).then(() => marks.delete(key), (x: Error) => log("fast transfers: the unfinished file keeps its full size", { error: x.message }));
      throw e.why instanceof RemoteError ? new Error(e.why.message) : e.why; // not final: the helper can try
    }
    marks.delete(key);
    await this.rename(part, path);
    return crc;
  }
  override async partialSize(path: string): Promise<number> { return Math.min(await super.partialSize(path), marks.get(`${this.at.host} ${path}`) ?? Infinity); }
  override async get(path: string, sink: Writable, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const c = opts.size === undefined ? null : await this.quick(opts.size - (opts.offset ?? 0), opts.signal);
    if (!c) return super.get(path, sink, opts);
    let got = 0;
    try { return await c.get(path, sink, { ...opts, onProgress: (n) => { got = n; opts.onProgress?.(n); } }); } catch (e) {
      if (opts.signal?.aborted) throw new AbortedError();
      await this.rest("a download stopped", e as Error);
      if (got) throw e instanceof RemoteError ? new Error(e.message) : e;
      return super.get(path, sink, opts);
    }
  }
  override async close(): Promise<void> { const c = this.many; this.many = null; await Promise.all([super.close(), c?.close()]); }
}
