// Client for the s2xfer framing (docs/PROTOCOL.md). Two servers speak it: the s2xfer app
// (:28280) and our resident helper nx2d (:28290), which adds authentication, ranges, copy
// and status. One command at a time per connection; calls are queued.
import { createHmac } from "node:crypto";
import net from "node:net";
import { sourceFor } from "./netsource.js";
import type { Readable, Writable } from "node:stream";
import { crc32 } from "node:zlib";
import { type FileTimes,
  AbortedError, assertSdPath, DirEntry, EntryType, HashResult, IntegrityError, RemoteError,
  StatResult, TransferOptions, Transport,
} from "./types.js";

export const S2XFER_PORT = 28280;
export const NX2D_PORT = 28290;
export const PART = ".s2xpart";
const LANE_CHUNK = 256 * 1024; // as in plugin/source/server.c
const LANES_FROM = 4 * 1024 * 1024; // smaller files are done before more connections pay off
class GrewError extends Error {}
const HIGH_WATER = 4 * 1024 * 1024;

export enum Cmd {
  HELLO = 1, STAT, LIST, MKDIR, PUT, GET, DEL, HASH, RENAME, QUIT,
  AUTH_BEGIN = 32, AUTH_PROVE, SYSINFO, LOG, COPY, PLUGINS, PLUGIN, CREATED, AWAKE, LANE, TITLE, SAVE, ALBUM, GAME, ROOM,
}
enum Save { LIST = 1, BACKUP, RESTORE, APP, CLEAR, FOLDER, CARD }
enum Album { LIST = 1, READ, DELETE }
/** A game on the HOME Menu, as the helper lists it (plugin/source/games_switch.c). Sizes in bytes by place; update and dlc are parts of them. Times in seconds, 0: unknown. */
export interface ConsoleGame { id: string; version: number; card: number; nand: number; sd: number; update: number; dlc: number; dlcs: number; changed: number; first: number; last: number; minutes: number; launches: number }
/** A capture in the console's album, as the helper lists it (plugin/source/album_switch.c). t: YYYYMMDDHHMMSSII. */
export interface AlbumEntry { id: string; app: string; t: string; video: boolean; size: number; card: boolean }
/** type 1: one user's, 3: shared. undo: the save from before a restore is on the card. broken: that restore was cut off. fixed: never replaced. */
export interface ConsoleSave { id: string; app: string; type: number; uid: string; user: string; bytes: number; /** Seconds since 1970, 0: unknown. */ saved?: number; undo: boolean; broken: boolean; fixed: boolean }
/** A save on the card, of a game that nx2-flow or BreRun plays. path: its folder. user: "" when nobody noted it. Times in seconds, 0: unknown. */
export interface CardSave { app: string; path: string; origin: "nx2-flow" | "BreRun"; user: string; bytes: number; made: number; saved: number }
enum Title { BEGIN = 1, CONTENT, TICKET, COMMIT, ABORT, LIST, REMOVE }
export const STORE = { user: 4, sd: 5 } as const;
/** A title that the helper installed. installed = false: the install was cut off and can only be removed. */
export interface OwnTitle { id: string; app: string; version: number; type: number; storage: number; bytes: number; installed: boolean; name: string }

/** Reads a socket on demand, and pauses it while unread data piles up. */
class SocketReader {
  private chunks: Buffer[] = [];
  private size = 0;
  private wake: (() => void) | null = null;
  error: Error | null = null;

  constructor(private readonly sock: net.Socket) {
    sock.on("data", (c: Buffer) => {
      this.chunks.push(c);
      this.size += c.length;
      if (this.size > HIGH_WATER) sock.pause();
      this.notify();
    });
    sock.on("error", (e) => this.fail(e));
    sock.on("close", () => this.fail(new Error("the console closed the connection")));
  }
  fail(e: Error): void { this.error ??= e; this.notify(); }
  private notify(): void { const w = this.wake; this.wake = null; w?.(); }

  async some(max: number): Promise<Buffer> {
    while (!this.size) {
      if (this.error) throw this.error;
      await new Promise<void>((r) => { this.wake = r; });
    }
    let c = this.chunks[0];
    if (c.length > max) { this.chunks[0] = c.subarray(max); c = c.subarray(0, max); } else this.chunks.shift();
    this.size -= c.length;
    if (this.size < HIGH_WATER / 2) this.sock.resume();
    return c;
  }
  async exact(n: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    while (n > 0) { const c = await this.some(n); parts.push(c); n -= c.length; }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts);
  }
}

export interface FrameOptions { host: string; port?: number; connectTimeoutMs?: number; idleTimeoutMs?: number }
/** off, starting, on, waiting (for its port or the network), failed */
export type FastState = "off" | "starting" | "on" | "waiting" | "failed";
export interface SysInfo { version: string; /** SW2Transfer's server in the helper: from 0.1.3 on. */ fast?: FastState; fastPort?: number; uptimeMs: number; freeBytes: number; totalBytes: number; runningApp: string; /** From 0.0.2 on. sshKey "" = SSH is off. */ sshPort?: number; /** It knows AWAKE: from 0.0.3 on. */ awake?: boolean; /** Connections that one file can use: from 0.0.4 on. */ lanes?: number; /** It can install games: from 0.0.9 on. */ titles?: number; /** And back up saves. */ saves?: number; /** It reads the console's album: from 0.0.11 on. */ album?: number; /** It lists and deletes the console's games: from 0.0.17 on. */ games?: number; sshKey?: string }
interface Response { status: number; v1: number; v2: number; payload: Buffer }

abstract class FrameClient implements Transport {
  abstract readonly kind: "nx2d" | "s2xfer";
  abstract readonly caps: Transport["caps"];
  private sock: net.Socket | null = null;
  protected reader!: SocketReader;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(protected readonly opts: FrameOptions, private readonly defaultPort: number) {}

  get alive(): boolean { return !!this.sock && !this.sock.destroyed && !this.reader.error; }

  async connect(): Promise<void> {
    const { host, port = this.defaultPort, connectTimeoutMs = 5000, idleTimeoutMs = 90_000 } = this.opts;
    const sock = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.createConnection({ host, port, noDelay: true, localAddress: sourceFor(host) });
      const timer = setTimeout(() => s.destroy(new Error(`no answer from ${host}:${port}`)), connectTimeoutMs);
      s.once("error", (e) => { clearTimeout(timer); reject(e); });
      s.once("connect", () => { clearTimeout(timer); s.removeAllListeners("error"); resolve(s); });
    });
    this.sock = sock;
    this.reader = new SocketReader(sock);
    this.idleMs = idleTimeoutMs;
    sock.on("timeout", () => sock.destroy(new Error("the console stopped responding")));
  }
  protected idleMs = 0;
  protected idle(ms: number): void { this.sock?.setTimeout(ms); }

  async close(): Promise<void> {
    const s = this.sock;
    if (!s) return;
    if (this.alive) await Promise.race([this.command(Cmd.QUIT, "").catch(() => {}), new Promise((r) => setTimeout(r, 500))]);
    s.destroy();
    this.sock = null;
  }

  protected end(): void { this.sock?.destroy(); }

  // ---- framing ----

  protected request(cmd: Cmd, path: string, a1 = 0, a2 = 0, flags = 0): Buffer {
    const p = Buffer.from(path, "utf8");
    if (p.length > 4096) throw new Error("path too long");
    const h = Buffer.alloc(24 + p.length);
    h.write("S2X1", 0, "latin1");
    h.writeUInt8(cmd, 4);
    h.writeUInt8(flags, 5);
    h.writeUInt16BE(p.length, 6);
    h.writeBigUInt64BE(BigInt(a1), 8);
    h.writeBigUInt64BE(BigInt(a2), 16);
    p.copy(h, 24);
    return h;
  }
  protected write(b: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.sock) return reject(new Error("not connected"));
      this.sock.write(b, (e) => (e ? reject(this.reader.error ?? e) : resolve()));
    });
  }
  /** withPayload = false for GET, whose body length is v1 - v2 rather than payloadLen. */
  protected async response(withPayload = true): Promise<Response> {
    const h = await this.reader.exact(24);
    const status = h.readUInt32BE(0);
    const len = h.readUInt32BE(4);
    const payload = withPayload || status ? await this.reader.exact(len) : Buffer.alloc(0);
    if (status === 16 && /^cannot (read|open)/.test(payload.toString("utf8"))) throw new RemoteError(status, "This file is in use on the console. Close the app or game that uses it, then try again.");
    if (status) throw new RemoteError(status, payload.toString("utf8") || `console error ${status}`);
    return { status, v1: Number(h.readBigUInt64BE(8)), v2: Number(h.readBigUInt64BE(16)), payload };
  }
  /** Runs one exchange after the ones before it. Any error but RemoteError ends the connection,
   *  because the stream may be out of step. */
  protected exclusive<T>(fn: () => Promise<T>, signal?: AbortSignal, idle = this.idleMs): Promise<T> {
    const run = async (): Promise<T> => {
      if (signal?.aborted) throw new AbortedError();
      if (!this.alive) throw this.reader?.error ?? new Error("not connected");
      const sock = this.sock!;
      const onAbort = (): void => { sock.destroy(new AbortedError()); };
      signal?.addEventListener("abort", onAbort, { once: true });
      sock.setTimeout(idle);
      try {
        return await fn();
      } catch (e) {
        if (signal?.aborted) throw new AbortedError();
        if (!(e instanceof RemoteError) && !(e instanceof IntegrityError)) sock.destroy();
        throw e;
      } finally {
        sock.setTimeout(0);
        signal?.removeEventListener("abort", onAbort);
      }
    };
    const p = this.tail.then(run, run);
    this.tail = p.catch(() => {});
    return p;
  }
  /** Hashing and copying a large file is silent until it ends, so those get longer. */
  protected command(cmd: Cmd, path: string, flags = 0, idle?: number): Promise<Response> {
    return this.exclusive(async () => {
      await this.write(this.request(cmd, path, 0, 0, flags));
      return this.response();
    }, undefined, idle);
  }

  // ---- operations ----

  async info(): Promise<{ freeBytes: number | null; text: string }> {
    const r = await this.command(Cmd.HELLO, "");
    return { freeBytes: r.v2, text: r.payload.toString("utf8") };
  }
  async stat(path: string): Promise<StatResult> {
    assertSdPath(path);
    const r = await this.command(Cmd.STAT, path);
    return { size: r.v1, type: r.v2 };
  }
  async list(path: string): Promise<DirEntry[]> {
    assertSdPath(path);
    const { payload: p } = await this.command(Cmd.LIST, path);
    const out: DirEntry[] = [];
    for (let o = 0; o < p.length; ) {
      if (o + 11 > p.length || o + 11 + p.readUInt16BE(o + 9) > p.length) throw new Error("malformed folder listing");
      const end = o + 11 + p.readUInt16BE(o + 9);
      out.push({ type: p.readUInt8(o) as EntryType, size: Number(p.readBigUInt64BE(o + 1)), name: p.toString("utf8", o + 11, end) });
      o = end;
    }
    return out;
  }
  async mkdir(path: string): Promise<void> { assertSdPath(path); await this.command(Cmd.MKDIR, path); }
  async del(path: string, recursive = false): Promise<void> {
    assertSdPath(path);
    if (path === "/") throw new Error("the SD root cannot be deleted");
    await this.command(Cmd.DEL, path, recursive ? 1 : 0, 10 * 60_000);
  }
  async rename(from: string, to: string): Promise<void> {
    assertSdPath(from);
    assertSdPath(to);
    await this.command(Cmd.RENAME, `${from}\0${to}`);
  }
  async hash(path: string): Promise<HashResult> {
    assertSdPath(path);
    const r = await this.command(Cmd.HASH, path, 0, 60 * 60_000);
    return { crc32: r.v1, size: r.v2 };
  }
  async copy(_from: string, _to: string): Promise<void> { throw new Error("this connection cannot copy on the console"); }

  get(path: string, sink: Writable, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    return this.exclusive(async () => {
      await this.write(this.request(Cmd.GET, path, opts.offset ?? 0));
      const r = await this.response(false);
      const total = r.v1 - r.v2;
      let got = 0;
      while (got < total) {
        const c = await this.reader.some(total - got);
        await new Promise<void>((resolve, reject) => sink.write(c, (e) => (e ? reject(e) : resolve())));
        got += c.length;
        opts.onProgress?.(got);
      }
      return got;
    }, opts.signal);
  }
  protected rangeLength = 0; // the helper stops at the length; s2xfer always sends the rest
  readRange(path: string, offset: number, length: number): Promise<Buffer> {
    assertSdPath(path);
    return this.exclusive(async () => {
      await this.write(this.request(Cmd.GET, path, offset, this.rangeLength ? length : 0));
      const r = await this.response(false);
      const total = r.v1 - r.v2;
      const out = Buffer.from(await this.reader.exact(Math.min(length, total)));
      for (let left = total - out.length; left > 0; ) left -= (await this.reader.some(left)).length;
      return out;
    });
  }
  put(path: string, source: Readable, total: number, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const offset = opts.offset ?? 0;
    return this.exclusive(async () => {
      await this.write(this.request(Cmd.PUT, path, total, offset));
      await this.response();
      let sent = 0;
      let crc = 0;
      for await (const c of source as AsyncIterable<Buffer>) {
        if (offset + sent + c.length > total) throw new Error("the file grew while it was being sent");
        crc = crc32(c, crc);
        await this.write(c);
        sent += c.length;
        opts.onProgress?.(sent);
      }
      if (offset + sent !== total) throw new Error("the file shrank while it was being sent");
      const r = await this.response();
      if (r.v1 !== sent || r.v2 !== crc) throw new IntegrityError(`checksum mismatch: sent ${sent} bytes, CRC ${hex(crc)}; the console got ${r.v1}, CRC ${hex(r.v2)}`);
      return crc;
    }, opts.signal);
  }
  async partialSize(path: string): Promise<number> {
    const s = await this.stat(path + PART);
    return s.type === EntryType.File ? s.size : 0;
  }
  async discardPartial(path: string): Promise<void> {
    if ((await this.stat(path + PART)).type === EntryType.File) await this.del(path + PART);
  }
}
const hex = (n: number): string => n.toString(16).padStart(8, "0");

/** The stock s2xfer app. It must be open on the console, and serves one client at a time. */
export class S2xferClient extends FrameClient {
  readonly kind = "s2xfer";
  readonly caps = { hash: true, copy: false, parallel: false };
  constructor(opts: FrameOptions) { super(opts, S2XFER_PORT); }
}

/** Our resident helper. */
export class Nx2dClient extends FrameClient {
  readonly kind = "nx2d";
  readonly caps = { hash: true, copy: true, parallel: true };
  protected override rangeLength = 1;
  constructor(opts: FrameOptions & { token: string }) { super(opts, NX2D_PORT); this.token = opts.token; }
  private readonly token: string;

  override async connect(): Promise<void> {
    await super.connect();
    try {
      const nonce = (await this.command(Cmd.AUTH_BEGIN, "")).payload.toString("latin1");
      await this.command(Cmd.AUTH_PROVE, createHmac("sha256", this.token).update(`nx2d-auth-1:${nonce}`).digest("hex"));
    } catch (e) {
      await this.close();
      throw e;
    }
  }
  // ---- one file over several connections ----

  private lanes: number | null = null;
  private lane = false;
  /** Opens them, or returns null: then the plain way is used. */
  private async openLanes(bytes: number, signal?: AbortSignal): Promise<Nx2dClient[] | null> {
    if (this.lane || bytes < LANES_FROM || signal?.aborted) return null;
    this.lanes ??= Math.min(4, (await this.sysinfo()).lanes ?? 0);
    if (this.lanes < 2) return null;
    const l = Array.from({ length: this.lanes }, () => { const c = new Nx2dClient({ ...this.opts, token: this.token }); c.lane = true; return c; });
    if ((await Promise.allSettled(l.map((c) => c.connect()))).every((r) => r.status === "fulfilled")) return l;
    l.forEach((c) => c.drop());
    return null;
  }
  private drop(): void { this.reader?.fail(new Error("closed")); this.end(); }
  private async join(id: number, lane: number): Promise<void> { await this.write(this.request(Cmd.LANE, "", id, lane)); await this.response(); }
  /** Runs work on the lanes. When one fails, the main connection knows the real reason. */
  private async over<T>(l: Nx2dClient[], signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
    const stop = (): void => l.forEach((c) => c.drop());
    signal?.addEventListener("abort", stop, { once: true });
    // This connection is silent meanwhile, so the lanes watch for a console that stopped.
    this.idle(0);
    l.forEach((c) => c.idle(c.idleMs));
    try { return await work(); } catch (e) {
      stop();
      this.idle(this.idleMs);
      if (!signal?.aborted && !(e instanceof RemoteError) && !(e instanceof IntegrityError) && !(e instanceof GrewError)) await this.response().catch((x: unknown) => { if (x instanceof RemoteError && !/connection of the transfer/.test(x.message)) throw x; });
      throw e;
    } finally { signal?.removeEventListener("abort", stop); stop(); }
  }
  override async put(path: string, source: Readable, total: number, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const offset = opts.offset ?? 0, l = await this.openLanes(total - offset, opts.signal);
    if (!l) return super.put(path, source, total, opts);
    try {
      return await this.exclusive(async () => {
        let sent = 0, crc = 0;
        await this.write(this.request(Cmd.PUT, path, total, offset, l.length));
        const id = (await this.response()).v2;
        await this.over(l, opts.signal, async () => {
          await Promise.all(l.map((c, i) => c.join(id, i)));
          const busy: Array<Promise<void>> = l.map(() => Promise.resolve());
          let k = 0, wait: Buffer[] = [], have = 0;
          const send = async (b: Buffer): Promise<void> => {
            const i = k++ % l.length;
            await busy[i];
            busy[i] = l[i].write(b).then(() => { sent += b.length; opts.onProgress?.(sent); });
            busy[i].catch(() => {});
          };
          let read = 0;
          for await (const c of source as AsyncIterable<Buffer>) {
            if (offset + (read += c.length) > total) throw new GrewError("the file grew while it was being sent");
            crc = crc32(c, crc);
            wait.push(c);
            have += c.length;
            if (have < LANE_CHUNK) continue;
            const b = wait.length === 1 ? c : Buffer.concat(wait);
            let at = 0;
            for (; have - at >= LANE_CHUNK; at += LANE_CHUNK) await send(b.subarray(at, at + LANE_CHUNK));
            wait = at < have ? [b.subarray(at)] : [];
            have -= at;
          }
          if (offset + read !== total) throw new GrewError("the file shrank while it was being sent");
          if (have) await send(Buffer.concat(wait));
          await Promise.all(busy);
          this.idle(this.idleMs);
          const r = await this.response();
          if (r.v1 !== sent || r.v2 !== crc) throw new IntegrityError(`checksum mismatch: sent ${sent} bytes, CRC ${hex(crc)}; the console got ${r.v1}, CRC ${hex(r.v2)}`);
        });
        return crc;
      }, opts.signal);
    } finally { l.forEach((c) => c.drop()); }
  }
  override async get(path: string, sink: Writable, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const offset = opts.offset ?? 0, l = await this.openLanes((opts.size ?? 0) - offset, opts.signal);
    if (!l) return super.get(path, sink, opts);
    try {
      return await this.exclusive(async () => {
        let got = 0, crc = 0;
        await this.write(this.request(Cmd.GET, path, offset, 0, l.length));
        const r = await this.response(), total = r.v1 - offset;
        await this.over(l, opts.signal, async () => {
          await Promise.all(l.map((c, i) => c.join(r.v2, i)));
          for (let k = 0; got < total; k++) {
            const b = await l[k % l.length].reader.exact(Math.min(LANE_CHUNK, total - got));
            crc = crc32(b, crc);
            await new Promise<void>((resolve, reject) => sink.write(b, (e) => (e ? reject(e) : resolve())));
            got += b.length;
            opts.onProgress?.(got);
          }
          this.idle(this.idleMs);
          const e = await this.response();
          if (e.v1 !== got || e.v2 !== crc) throw new IntegrityError(`checksum mismatch: got ${got} bytes, CRC ${hex(crc)}; the console sent ${e.v1}, CRC ${hex(e.v2)}`);
        });
        return got;
      }, opts.signal);
    } finally { l.forEach((c) => c.drop()); }
  }
  // ---- installed games ----

  private title(what: Title, name = "", a1 = 0, a2 = 0, signal?: AbortSignal, idle = 10 * 60_000): Promise<Response> {
    return this.exclusive(async () => { await this.write(this.request(Cmd.TITLE, name, a1, a2, what)); return this.response(); }, signal, idle);
  }
  private save(what: Save, path = "", id = "0"): Promise<Response> {
    const h = this.request(Cmd.SAVE, path, 0, 0, what);
    h.writeBigUInt64BE(BigInt(`0x${id}`), 8);
    return this.exclusive(async () => { await this.write(h); return this.response(); }, undefined, 20 * 60_000);
  }
  async saves(): Promise<ConsoleSave[]> { return JSON.parse((await this.save(Save.LIST)).payload.toString("utf8")) as ConsoleSave[]; }
  private album(what: Album, id = "", a1 = 0, a2 = 0): Promise<Response> {
    return this.exclusive(async () => { await this.write(this.request(Cmd.ALBUM, id, a1, a2, what)); return this.response(); }, undefined, 5 * 60_000);
  }
  async albumList(): Promise<AlbumEntry[]> { return JSON.parse((await this.album(Album.LIST)).payload.toString("utf8")) as AlbumEntry[]; }
  /** A screenshot whole (offset and length ignored); a clip from offset, in whole 256 KiB blocks. total: the capture's size. */
  async albumRead(id: string, offset = 0, length = 0): Promise<{ total: number; data: Buffer }> { const r = await this.album(Album.READ, id, offset, length); return { total: r.v1, data: r.payload }; }
  async albumDelete(id: string): Promise<void> { await this.album(Album.DELETE, id); }
  async appInfo(app: string): Promise<Buffer> { return (await this.save(Save.APP, "", app)).payload; }
  async saveBackup(id: string, archive: string): Promise<void> { await this.save(Save.BACKUP, archive, id); }
  /** Empties a save. The helper keeps a copy, as for a restore. */
  async saveClear(id: string): Promise<void> { await this.save(Save.CLEAR, "", id); }
  /** Replaces a save with one from the card. */
  async saveFrom(id: string, folder: string): Promise<void> { await this.save(Save.FOLDER, folder, id); }
  async cardSaves(): Promise<CardSave[]> { return JSON.parse((await this.save(Save.CARD)).payload.toString("utf8")) as CardSave[]; }
  async saveRestore(id: string, archive: string): Promise<void> { await this.save(Save.RESTORE, archive, id); }
  private game(what: number, id = "0"): Promise<Response> {
    const h = this.request(Cmd.GAME, "", 0, 0, what);
    h.writeBigUInt64BE(BigInt(`0x${id}`), 8);
    return this.exclusive(async () => { await this.write(h); return this.response(); }, undefined, 10 * 60_000);
  }
  async games(): Promise<ConsoleGame[]> { return JSON.parse((await this.game(1)).payload.toString("utf8")) as ConsoleGame[]; }
  /** With its updates and DLC, for good. The helper refuses Civilization VII, the game that runs, and what nx2upload installed. */
  async gameDelete(id: string): Promise<void> { await this.game(2, id); }
  async titles(): Promise<OwnTitle[]> { return JSON.parse((await this.title(Title.LIST)).payload.toString("utf8")) as OwnTitle[]; }
  async titleBegin(storage: number, bytes: number, label: string): Promise<void> { await this.title(Title.BEGIN, label, storage, bytes); }
  /** Resolves to false when the console has this content already. */
  async titleContent(id: string, size: number, source: AsyncIterable<Buffer>, progress: (bytes: number) => void, signal?: AbortSignal): Promise<boolean> {
    return this.exclusive(async () => {
      await this.write(this.request(Cmd.TITLE, id, size, 0, Title.CONTENT));
      if (!(await this.response()).v1) return false;
      let sent = 0;
      for await (const b of source) { await this.write(b); progress(sent += b.length); }
      if (sent !== size) throw new Error("the file changed while it was being sent");
      this.idle(10 * 60_000);
      await this.response();
      return true;
    }, signal);
  }
  async titleTicket(tik: Buffer, cert: Buffer): Promise<void> {
    await this.exclusive(async () => {
      await this.write(this.request(Cmd.TITLE, "", tik.length, cert.length, Title.TICKET));
      await this.response();
      await this.write(Buffer.concat([tik, cert]));
      await this.response();
    });
  }
  async titleCommit(meta: string): Promise<{ id: string; app: string; version: number; type: number; files: number }> { return JSON.parse((await this.title(Title.COMMIT, meta)).payload.toString("utf8")); }
  async titleAbort(): Promise<void> { await this.title(Title.ABORT); }
  async titleRemove(id: string): Promise<void> {
    const h = this.request(Cmd.TITLE, "", 0, 0, Title.REMOVE);
    h.writeBigUInt64BE(BigInt(`0x${id}`), 8); // title numbers do not fit a JavaScript number
    await this.exclusive(async () => { await this.write(h); return this.response(); }, undefined, 10 * 60_000);
  }

  /** Makes a file this many bytes long, new or not. What is in it up to there stays. */
  async room(path: string, size: number): Promise<void> { assertSdPath(path); await this.exclusive(async () => { await this.write(this.request(Cmd.ROOM, path, size, 0)); return this.response(); }); }
  /** Resets the console's sleep timer. Returns 0 or the system's result code. */
  async stayAwake(): Promise<number> { return (await this.command(Cmd.AWAKE, "")).v1; }
  async sysinfo(): Promise<SysInfo> { return JSON.parse((await this.command(Cmd.SYSINFO, "")).payload.toString("utf8")) as SysInfo; }
  async times(path: string): Promise<FileTimes> {
    assertSdPath(path);
    try { const r = await this.command(Cmd.CREATED, path); return { made: r.v1 * 1000 || null, saved: r.v2 * 1000 || null }; } catch (e) { if (e instanceof RemoteError) return { made: null, saved: null }; throw e; }
  }
  async created(path: string): Promise<number | null> {
    assertSdPath(path);
    try { return (await this.command(Cmd.CREATED, path)).v1 * 1000 || null; } catch (e) { if (e instanceof RemoteError) return null; throw e; } // an older helper
  }
  /** The plugins that run now, by kaiHEN's own list. */
  async plugins(): Promise<Array<{ name: string; closing: boolean }>> {
    const text = (await this.command(Cmd.PLUGINS, "")).payload.toString("utf8");
    return text.split("\n").filter(Boolean).map((l) => ({ name: l.slice(8), closing: l.startsWith("closing") }));
  }
  /** Resolves when kaiHEN has finished the action. */
  async plugin(name: string, action: number): Promise<{ result: number; stage: number }> {
    const r = await this.command(Cmd.PLUGIN, name, action, 90_000);
    return { result: r.v1, stage: Math.floor(r.v2 / 2 ** 32) };
  }
  async log(): Promise<string> { return (await this.command(Cmd.LOG, "")).payload.toString("utf8"); }
  override async copy(from: string, to: string): Promise<void> {
    assertSdPath(from);
    assertSdPath(to);
    await this.command(Cmd.COPY, `${from}\0${to}`, 0, 60 * 60_000);
  }
}
