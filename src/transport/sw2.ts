// Client for SW2Transfer (github.com/Rodpad/SW2Transfer) by Rodpad, written from the HTTP API in
// its README. SW2Transfer runs on the console as an app or as a kaiHEN plugin. It takes one file
// over several connections at once, and works out SHA-256 on the console.
import http from "node:http";
import { sourceFor } from "./netsource.js";
import type { Readable, Writable } from "node:stream";
import { crc32 } from "node:zlib";
import { type FileTimes, AbortedError, assertSdPath, basenameSd, DirEntry, dirnameSd, EntryType, HashResult, RemoteError, StatResult, TransferOptions, Transport } from "./types.js";

export const SW2_PORT = 6967;
const CHUNK = 2 << 20, CONNECTIONS = 8; // the fastest in its author's tests
const TIMEOUT = 30_000;
interface Info { name?: string; version?: string; free?: number; free_bytes?: number; freeBytes?: number; background?: boolean; password?: boolean }
export class PasswordError extends Error { override name = "PasswordError"; }
/** whole: the file is right up to here. */
export class FillError extends Error { override name = "FillError"; constructor(readonly why: Error, readonly whole: number) { super(why.message); } }
interface Answer { status: number; body: Buffer }

export class Sw2Client implements Transport {
  readonly kind = "sw2";
  readonly caps = { hash: false, copy: false, parallel: true };
  alive = false;
  private agent = new http.Agent({ keepAlive: true, maxSockets: CONNECTIONS + 1 });
  private token: string | null = null;
  private serial = 0;
  constructor(private readonly opts: { host: string; port?: number; password?: string | null }) {}

  private once(method: string, path: string, body?: Buffer, headers: Record<string, string> = {}, signal?: AbortSignal, max = 64 << 20): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const fail = (e: Error): void => reject(signal?.aborted ? new AbortedError() : e);
      if (signal?.aborted) return fail(new AbortedError());
      const req = http.request({ host: this.opts.host, port: this.opts.port ?? SW2_PORT, method, path, agent: this.agent, signal, timeout: TIMEOUT, localAddress: sourceFor(this.opts.host),
        headers: { "User-Agent": "nx2upload", ...(this.token && { Authorization: `Bearer ${this.token}` }), ...(body && { "Content-Length": String(body.length), "Content-Type": "application/octet-stream" }), ...headers } }, (r) => {
        const parts: Buffer[] = [];
        let n = 0;
        r.on("data", (c: Buffer) => { parts.push(c); if ((n += c.length) > max) req.destroy(new Error("SW2Transfer's answer is too long")); });
        r.on("error", fail);
        r.on("end", () => { if (r.complete) resolve({ status: r.statusCode ?? 0, body: Buffer.concat(parts) }); else fail(new Error("SW2Transfer's answer was cut off")); });
      });
      req.on("timeout", () => req.destroy(new Error("SW2Transfer does not answer")));
      req.on("error", fail);
      req.end(body);
    });
  }
  private async request(method: string, path: string, body?: Buffer, headers?: Record<string, string>, signal?: AbortSignal): Promise<Answer> {
    let r = await this.once(method, path, body, headers, signal);
    if (r.status === 401) { this.token = null; await this.login(); r = await this.once(method, path, body, headers, signal); }
    if (r.status === 410) throw new Error("The transfer was cancelled on the console.");
    if (r.status >= 300) throw new RemoteError(r.status, this.why(r));
    return r;
  }
  private why(r: Answer): string { try { return String((JSON.parse(r.body.toString()) as { error?: unknown }).error ?? `HTTP ${r.status}`).slice(0, 300); } catch { return `HTTP ${r.status}`; } }
  private async api<T>(method: string, name: string, params: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
    const r = await this.request(method, `/api/${name}?${new URLSearchParams(params)}`, undefined, undefined, signal);
    const j = JSON.parse(r.body.toString()) as T & { ok?: boolean };
    if (j.ok === false) throw new RemoteError(r.status, this.why(r));
    return j;
  }
  private async login(): Promise<void> {
    if (!this.opts.password) throw new PasswordError("SW2Transfer on the console has a password.");
    const r = await this.once("POST", "/api/login", undefined, { "X-SW2-Password": encodeURIComponent(this.opts.password) });
    if (r.status === 429) throw new PasswordError("Too many wrong passwords. Wait 30 seconds.");
    const j = (() => { try { return JSON.parse(r.body.toString()) as { ok?: boolean; token?: string }; } catch { return {}; } })();
    if (r.status !== 200 || !j.ok || !j.token) throw new PasswordError("SW2Transfer does not accept this password.");
    this.token = j.token;
  }

  async connect(): Promise<void> {
    const i = await this.about();
    if (!/sw2transfer/i.test(i.name ?? "")) throw new Error("another program answers on SW2Transfer's port");
    await this.api("GET", "list", { path: "/" }); // asks for the password now, not in the middle of something
    this.alive = true;
  }
  private about(): Promise<Info> { return this.api<Info>("GET", "info"); }
  async close(): Promise<void> { this.alive = false; this.agent.destroy(); this.agent = new http.Agent({ keepAlive: true, maxSockets: CONNECTIONS + 1 }); }
  async info(): Promise<{ freeBytes: number | null; text: string }> {
    const i = await this.about();
    const free = i.free ?? i.free_bytes ?? i.freeBytes; // the README names no key
    return { freeBytes: typeof free === "number" ? free : null, text: `SW2Transfer ${i.version ?? ""}${i.background ? " (plugin)" : ""}`.trim() };
  }

  async list(path: string): Promise<DirEntry[]> {
    assertSdPath(path);
    const j = await this.api<{ entries: Array<{ name: string; dir: boolean; size: number }> }>("GET", "list", { path });
    // It also offers system storage, under "/:". Nothing here may go there: assertSdPath refuses
    // the colon in every call, and such entries are not shown.
    return j.entries.filter((e) => !String(e.name).includes(":")).map((e) => ({ name: String(e.name), size: e.dir ? 0 : Number(e.size) || 0, type: e.dir ? EntryType.Dir : EntryType.File }));
  }
  async times(path: string): Promise<FileTimes> {
    assertSdPath(path);
    const j = await this.api<{ entries: Array<{ name: string; created?: number; modified?: number }> }>("GET", "list", { path: dirnameSd(path) }), e = j.entries.find((x) => x.name === basenameSd(path));
    return { made: Number(e?.created) * 1000 || null, saved: Number(e?.modified) * 1000 || null };
  }
  /** Lists the parent. When that fails, its own parent says whether it is missing. */
  async stat(path: string): Promise<StatResult> {
    assertSdPath(path);
    if (path === "/") return { type: EntryType.Dir, size: 0 };
    const dir = dirnameSd(path);
    let l: DirEntry[];
    try { l = await this.list(dir); } catch (e) {
      if (e instanceof RemoteError && dir !== "/" && (await this.stat(dir)).type !== EntryType.Dir) return { type: EntryType.Missing, size: 0 };
      throw e;
    }
    const e = l.find((x) => x.name.toLowerCase() === basenameSd(path).toLowerCase());
    return e ? { type: e.type, size: e.size } : { type: EntryType.Missing, size: 0 };
  }

  private url(kind: "dl" | "ul", path: string, q: Record<string, string> = {}): string { const s = new URLSearchParams(q).toString(); return `/${kind}${path.split("/").map(encodeURIComponent).join("/")}${s && "?" + s}`; }
  async readRange(path: string, offset: number, length: number): Promise<Buffer> {
    assertSdPath(path);
    if (!length) return Buffer.alloc(0);
    const parts: Buffer[] = [];
    for (let at = offset; at < offset + length; at += CHUNK) parts.push(await this.range(path, at, Math.min(CHUNK, offset + length - at)));
    return Buffer.concat(parts);
  }
  private async range(path: string, at: number, n: number, signal?: AbortSignal, id?: string): Promise<Buffer> {
    const r = await this.request("GET", this.url("dl", path, id ? { x: id } : {}), undefined, { Range: `bytes=${at}-${at + n - 1}` }, signal);
    if (r.status !== 206 && !(at === 0 && r.body.length === n)) throw new Error("SW2Transfer did not send the requested part");
    if (r.body.length !== n) throw new Error(`the download ended early: ${r.body.length} of ${n} bytes`);
    return r.body;
  }
  async get(path: string, sink: Writable, opts: TransferOptions = {}): Promise<number> {
    const s = opts.size !== undefined ? { size: opts.size } : await this.stat(path);
    if ("type" in s && s.type !== EntryType.File) throw new RemoteError(404, `not found: ${path}`);
    const id = this.id(), pending: Array<Promise<Buffer>> = [];
    let next = opts.offset ?? 0, got = 0;
    try {
      while (next < s.size || pending.length) {
        while (next < s.size && pending.length < CONNECTIONS) { const n = Math.min(CHUNK, s.size - next), p = this.range(path, next, n, opts.signal, id); p.catch(() => {}); pending.push(p); next += n; }
        const b = await pending.shift()!;
        await new Promise<void>((ok, no) => sink.write(b, (e) => (e ? no(e) : ok())));
        got += b.length;
        opts.onProgress?.(got);
      }
    } finally { await Promise.allSettled(pending); }
    return got;
  }
  private id(): string { return `nx2-${process.pid}-${Date.now().toString(36)}-${++this.serial}`; }

  /** Fills a file that has its full size already, from offset on. Resolves to the CRC-32 of what was sent.
   *  An error says how much of the file is there without a gap: see FillError. */
  async fill(path: string, source: AsyncIterable<Buffer>, total: number, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    const x = this.id(), open = new Set<number>(), busy = new Set<Promise<void>>(), stop = new AbortController(), first = opts.offset ?? 0;
    const end = (): void => stop.abort();
    opts.signal?.addEventListener("abort", end, { once: true });
    if (opts.signal?.aborted) end();
    let crc = 0, at = first, done = 0, failure: Error | null = null;
    const send = async (b: Buffer): Promise<void> => {
      if (at + b.length > total) throw new Error("the file grew while it was being sent");
      const offset = at;
      crc = crc32(b, crc);
      while (busy.size >= CONNECTIONS) await Promise.race(busy);
      if (failure) throw failure;
      at += b.length;
      open.add(offset);
      const p: Promise<void> = this.request("PUT", this.url("ul", path, { offset: String(offset), total: String(total), x }), b, undefined, stop.signal)
        .then(() => { open.delete(offset); done += b.length; opts.onProgress?.(done); }, (e: Error) => { failure ??= e; end(); }).finally(() => { busy.delete(p); });
      busy.add(p);
    };
    try {
      let parts: Buffer[] = [], n = 0;
      for await (const c of source) {
        let b = c;
        while (b.length) { const k = Math.min(b.length, CHUNK - n); parts.push(b.subarray(0, k)); n += k; b = b.subarray(k); if (n === CHUNK) { await send(Buffer.concat(parts)); parts = []; n = 0; } }
        if (failure) throw failure as Error;
      }
      if (n) await send(Buffer.concat(parts));
      await Promise.all(busy);
      if (!failure && at !== total) throw new Error("the file shrank while it was being sent");
    } catch (e) { failure ??= e as Error; end(); }
    await Promise.all(busy);
    opts.signal?.removeEventListener("abort", end);
    if (failure) throw new FillError(opts.signal?.aborted ? new AbortedError() : failure, open.size ? Math.min(...open) : at);
    return crc;
  }

  /** The file gets its full size at once, so an interrupted one cannot be continued. */
  async put(path: string, source: Readable, total: number, opts: TransferOptions = {}): Promise<number> {
    assertSdPath(path);
    if (opts.offset) throw new Error("SW2Transfer cannot continue a file");
    if (dirnameSd(path) !== "/") await this.mkdir(dirnameSd(path));
    const x = this.id();
    let crc = 0, at = 0, done = 0, failure: Error | null = null;
    const busy = new Set<Promise<void>>();
    const send = async (b: Buffer): Promise<void> => {
      if (at + b.length > total) throw new Error("the file changed while it was being sent");
      const offset = at;
      at += b.length;
      crc = crc32(b, crc);
      while (busy.size >= CONNECTIONS) await Promise.race(busy);
      if (failure) throw failure;
      const p: Promise<void> = this.request("PUT", this.url("ul", path, { offset: String(offset), total: String(total), x }), b, undefined, opts.signal)
        .then(() => { done += b.length; opts.onProgress?.(done); }, (e: Error) => { failure ??= e; }).finally(() => { busy.delete(p); });
      busy.add(p);
    };
    try {
      await this.api("POST", "create", { path, size: String(total), x }, opts.signal);
      let parts: Buffer[] = [], n = 0;
      for await (const c of source) {
        let b = c as Buffer;
        while (b.length) { const k = Math.min(b.length, CHUNK - n); parts.push(b.subarray(0, k)); n += k; b = b.subarray(k); if (n === CHUNK) { await send(Buffer.concat(parts)); parts = []; n = 0; } }
      }
      if (n) await send(Buffer.concat(parts));
    } catch (e) { failure ??= e as Error; } finally { await Promise.all(busy); }
    if (failure) throw opts.signal?.aborted ? new AbortedError() : failure;
    if (at !== total) throw new Error("the file changed while it was being sent");
    return crc;
  }
  async partialSize(): Promise<number> { return 0; }
  async discardPartial(path: string): Promise<void> { if ((await this.stat(path)).type === EntryType.File) await this.del(path); }
  async mkdir(path: string): Promise<void> {
    assertSdPath(path);
    const s = await this.stat(path);
    if (s.type === EntryType.File) throw new Error(`a file has that name: ${path}`);
    if (s.type === EntryType.Missing) await this.api("POST", "mkdir", { path });
  }
  async del(path: string, recursive = false): Promise<void> {
    assertSdPath(path);
    if (path === "/") throw new Error("the SD root cannot be deleted");
    // Its README does not say what a plain delete does with an empty folder.
    if (!recursive && (await this.stat(path)).type === EntryType.Dir) {
      if ((await this.list(path)).length) throw new Error(`the folder is not empty: ${path}`);
      recursive = true;
    }
    await this.api("POST", "delete", { path, ...(recursive && { recursive: "1" }) });
  }
  async rename(from: string, to: string): Promise<void> { assertSdPath(from); assertSdPath(to); await this.api("POST", "rename", { from, to }); }
  async sha256(path: string): Promise<string> {
    assertSdPath(path);
    const { job } = await this.api<{ job: number | string }>("POST", "checksum", { path });
    for (let wait = 15; ; wait = Math.min(wait * 1.5, 500)) {
      const j = (await this.api<{ jobs: Array<{ id: number | string; state: string; error?: string; sha256?: string }> }>("GET", "jobs")).jobs.find((x) => x.id === job);
      if (!j) throw new Error("SW2Transfer lost the checksum");
      if (j.state === "done" && /^[0-9a-f]{64}$/i.test(j.sha256 ?? "")) return j.sha256!.toLowerCase();
      if (j.state === "done" || j.state === "failed") throw new Error(`SW2Transfer could not check the file: ${j.error ?? "no checksum"}`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  async hash(_p: string): Promise<HashResult> { throw new Error("SW2Transfer gives SHA-256 checksums only"); }
  async copy(_a: string, _b: string): Promise<void> { throw new Error("not used with SW2Transfer"); }
}
