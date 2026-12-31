// The USB cable. nx2upload Companion, when it is open, passes connections on to the helper on
// the same console. Here a local port stands for the helper's port, so everything else works as
// over the network, with the helper's access token as always. See docs/PROTOCOL.md, "Over the USB cable".
import { randomBytes } from "node:crypto";
import net from "node:net";
import { errorOf, log } from "../core/log.js";

/** What moves whole frames. The window that has the device in main.ts, or a TCP port in checks. */
export interface Cable {
  listen(on: { up(): void; down(problem: string | null): void; frame(b: Buffer): void }): void;
  send(b: Buffer): Promise<void>;
  /** Leaves the device to other programs until it is connected again. */ release(): void;
}
export interface UsbLink { /** Version of Companion. */ app: string; token: string }
/** none: no console. trying: it was asked. ready: Companion answered. blocked: the system does not let this app use the device. turned: the console is the host, and this phone the device. */
export type UsbState = { phase: "none" | "trying" | "ready" | "blocked" | "turned"; app: string | null };

enum T { HELLO = 1, OPEN, OPENED, DATA, CREDIT, CLOSE, AGAIN }
const HEAD = 16, DATA_MAX = 256 * 1024 - 512, WINDOW = 1024 * 1024, STREAMS = 8, IN_FLIGHT = 2;

export function frame(type: number, id: number, value = 0, payload: Uint8Array = Buffer.alloc(0)): Buffer {
  const n = HEAD + payload.length, pad = n % 512 === 0 ? 1 : 0, b = Buffer.alloc(n + pad); // never whole USB packets, so that a short one ends each frame
  b.write("N2U1", 0, "latin1");
  b[4] = type; b[5] = id; b[6] = pad;
  b.writeUInt32BE(value, 8);
  b.writeUInt32BE(payload.length, 12);
  b.set(payload, HEAD);
  return b;
}

class Stream {
  private wait: Buffer[] = [];
  private waiting = 0;
  private flying = 0;
  private credit = WINDOW;
  private open = false;
  closed = false;
  constructor(readonly id: number, private readonly sock: net.Socket, private readonly send: (b: Buffer) => Promise<void>) {
    sock.pause();
    sock.on("data", (c: Buffer) => { this.wait.push(c); this.waiting += c.length; if (this.waiting >= DATA_MAX * 2) sock.pause(); this.pump(); });
    sock.on("error", () => {});
    sock.on("close", () => { if (!this.closed) { this.closed = true; this.wait = []; void send(frame(T.CLOSE, id)).catch(() => {}); } });
  }
  opened(error: number): void { if (error) { this.sock.destroy(); return; } this.open = true; this.sock.resume(); }
  more(n: number): void { this.credit += n; this.pump(); }
  data(b: Buffer): void { if (this.sock.destroyed) return; this.sock.write(b, (e) => { if (!e) void this.send(frame(T.CREDIT, this.id, b.length)).catch(() => {}); }); }
  /** The console ended it. What it sent still reaches the reader. */
  end(): void { this.closed = true; this.wait = []; this.sock.end(); this.sock.resume(); }
  lose(): void { this.closed = true; this.wait = []; this.sock.destroy(); }
  private pump(): void {
    while (this.open && !this.closed && this.waiting && this.credit && this.flying < IN_FLIGHT) {
      const all = this.wait.length === 1 ? this.wait[0] : Buffer.concat(this.wait), n = Math.min(all.length, this.credit, DATA_MAX);
      this.wait = n < all.length ? [all.subarray(n)] : [];
      this.waiting -= n; this.credit -= n; this.flying++;
      if (this.sock.isPaused() && this.waiting < DATA_MAX) this.sock.resume();
      this.send(frame(T.DATA, this.id, 0, all.subarray(0, n))).then(() => { this.flying--; this.pump(); }, () => this.lose());
    }
  }
}

export class UsbTunnel {
  link: UsbLink | null = null;
  state: UsbState = { phase: "none", app: null };
  /** Of the local port, 0 until it is open. */ port = 0;
  private readonly server: net.Server;
  private readonly streams = new Map<number, Stream>();
  private nonce = 0;
  private timer: NodeJS.Timeout | undefined;
  private problem = "";

  constructor(private readonly cable: Cable, private readonly changed: () => void) {
    this.server = net.createServer({ noDelay: true }, (s) => this.accept(s));
    this.server.on("error", (e) => log("USB port", errorOf(e)));
    this.server.listen(0, "127.0.0.1", () => { this.port = (this.server.address() as net.AddressInfo).port; });
    cable.listen({
      up: () => { this.problem = ""; log("USB: a console is connected"); this.hello(0); },
      down: (p) => {
        if (p && p !== this.problem) log("USB", { problem: p }); else if (!p && this.state.phase !== "none") log("USB: disconnected");
        this.problem = p ?? "";
        this.lose(p === "turned" ? "turned" : p ? "blocked" : "none");
      },
      frame: (b) => { try { this.take(b); } catch (e) { log("USB", errorOf(e)); this.lose("trying"); this.hello(0); } },
    });
  }
  close(): void { this.lose("none"); this.server.close(); this.cable.release(); }
  /** Whether the helper takes a connection through the cable now. */
  answers(ms: number): Promise<boolean> {
    if (!this.link || this.streams.size >= STREAMS) return Promise.resolve(!!this.link);
    return new Promise((resolve) => {
      const s = net.createConnection({ host: "127.0.0.1", port: this.port }), end = (ok: boolean): void => { clearTimeout(t); this.opened.delete(key); s.destroy(); resolve(ok); };
      const t = setTimeout(() => end(false), ms);
      let key = 0;
      s.on("error", () => end(false));
      s.on("close", () => end(false));
      s.on("connect", () => { key = s.localPort!; this.opened.set(key, end); if (this.early.delete(key)) end(true); });
    });
  }
  private readonly opened = new Map<number, (ok: boolean) => void>();
  private readonly early = new Set<number>();
  private readonly from = new Map<number, number>(); // connection → the port of who opened it

  private set(phase: UsbState["phase"]): void {
    const app = this.link?.app ?? null;
    if (this.state.phase === phase && this.state.app === app) return;
    this.state = { phase, app };
    this.changed();
  }
  private lose(phase: UsbState["phase"]): void {
    clearTimeout(this.timer);
    this.link = null;
    for (const s of this.streams.values()) s.lose();
    this.streams.clear();
    this.early.clear();
    this.set(phase);
  }
  /** Asks until Companion answers. Other programs of a console use the same device numbers, so this app gives the device back when nothing comes. */
  private hello(tries: number): void {
    clearTimeout(this.timer);
    this.set("trying");
    if (tries === 4) { log("USB: the program on the console is not Companion, or an old one"); this.lose("none"); this.cable.release(); return; }
    this.nonce = randomBytes(4).readUInt32BE(0);
    this.cable.send(frame(T.HELLO, 0, this.nonce)).catch(() => {});
    this.timer = setTimeout(() => this.hello(tries + 1), 1500);
  }
  private accept(s: net.Socket): void {
    const id = Array.from({ length: STREAMS }, (_, i) => i).find((i) => !this.streams.has(i));
    if (!this.link || id === undefined) { s.on("error", () => {}); s.destroy(); return; }
    this.from.set(id, s.remotePort ?? 0);
    this.streams.set(id, new Stream(id, s, (b) => this.cable.send(b)));
    this.cable.send(frame(T.OPEN, id)).catch(() => s.destroy());
  }
  private take(b: Buffer): void {
    if (b.length < HEAD || b.toString("latin1", 0, 4) !== "N2U1") { if (!this.link) return; throw new Error("not a frame"); }
    const type = b[4], id = b[5], value = b.readUInt32BE(8), n = b.readUInt32BE(12);
    if (b.length !== HEAD + n + b[6]) { if (!this.link) return; throw new Error("a frame is not whole"); }
    if (type === T.HELLO) {
      if (value !== this.nonce || this.link) return;
      clearTimeout(this.timer);
      const h = JSON.parse(b.toString("utf8", HEAD, HEAD + n)) as { app?: unknown; build?: unknown; token?: unknown };
      this.link = { app: String(h.app ?? "").slice(0, 20), token: typeof h.token === "string" && /^[0-9a-f]{64}$/.test(h.token) ? h.token : "" };
      log("USB: Companion answers", { version: this.link.app, build: String(h.build ?? "").slice(0, 12) || undefined, helper: !!this.link.token });
      this.set("ready");
      return;
    }
    if (type === T.AGAIN) { if (this.link) { log("USB: the console asks for a new start"); this.lose("trying"); this.hello(0); } return; }
    const s = this.link && this.streams.get(id);
    if (!s) return;
    if (type === T.OPENED) {
      const port = this.from.get(id) ?? 0, end = this.opened.get(port);
      if (end) end(!value); else if (!value) { this.early.add(port); setTimeout(() => this.early.delete(port), 2000).unref(); }
      s.opened(value);
    } else if (type === T.DATA) s.data(b.subarray(HEAD, HEAD + n));
    else if (type === T.CREDIT) s.more(value);
    else if (type === T.CLOSE) { this.streams.delete(id); s.end(); }
  }
}
