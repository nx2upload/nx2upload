// Finds consoles: UDP broadcasts for the helper and the s2xfer app, a look at every address of a
// small local network for ftpd and SW2Transfer, and TCP probes of a known address for all services.
import dgram from "node:dgram";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import { NX2D_PORT, S2XFER_PORT } from "./frame.js";
import { bcastOf, broadcastTargets, lanIfaces, sourceFor } from "./netsource.js";
import { FTP_PORT, OUNCESHELL_PORT } from "./ftp.js";
import { SW2_PORT } from "./sw2.js";

export interface Found { host: string; service: "nx2d" | "s2xfer" | "sw2" | "ftp"; port: number; version?: string; busy?: boolean }

export { lanIfaces, sourceFor, broadcastTargets };

export function parseReply(host: string, msg: string): Found | null {
  const service = msg.startsWith("NX2!") ? "nx2d" : msg.startsWith("S2X!") ? "s2xfer" : null;
  if (!service) return null;
  const kv = Object.fromEntries(msg.slice(4).trim().split(/\s+/).map((t) => t.split("=") as [string, string]));
  const port = Number(kv.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, service, port, version: kv.ver, busy: kv.busy === "1" };
}

export function discover(timeoutMs = 1500, ifaces = lanIfaces(), ports = { nx2d: NX2D_PORT, s2xfer: S2XFER_PORT }): Promise<Found[]> {
  return new Promise((resolve) => {
    const found = new Map<string, Found>(), mine = own();
    const socks: dgram.Socket[] = [];
    const done = (): void => { clearTimeout(timer); for (const s of socks) try { s.close(); } catch { /* closed */ } resolve([...found.values()]); };
    const timer = setTimeout(done, timeoutMs);
    // One socket per interface, bound to that interface's address, so its broadcast leaves that NIC
    // even when a VPN owns the default route. No interface: the default route, limited broadcast.
    const legs = ifaces.length ? ifaces.map((n) => ({ from: n.address, to: bcastOf(n) })) : [{ from: undefined, to: "255.255.255.255" }];
    for (const { from, to } of legs) {
      const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      socks.push(sock);
      sock.on("error", () => { try { sock.close(); } catch { /* closed */ } }); // one NIC failing is not fatal
      sock.on("message", (b, r) => { const f = parseReply(r.address, b.toString("utf8")); if (f && !mine.has(f.host)) found.set(`${f.host}:${f.service}`, f); });
      sock.bind(from ? { port: 0, address: from } : { port: 0 }, () => {
        try { sock.setBroadcast(true); sock.send("NX2?", ports.nx2d, to, () => {}); sock.send("S2X?", ports.s2xfer, to, () => {}); } catch { /* NIC gone */ }
      });
    }
  });
}

/** The greeting of the ftpd plugin. No other FTP server says this, so a NAS is never taken for a console. */
export const FTPD_BANNER = "kaiHEN SD FTP ready";
/** OunceShell greets with this line and nothing more, on a port of its own. */
const OUNCESHELL = /^220[ -]Hello!\s*$/;
function greets(host: string, port: number, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    let text = "";
    const s = net.createConnection({ host, port, localAddress: sourceFor(host) });
    const end = (): void => { clearTimeout(t); s.destroy(); resolve(text.startsWith("220") && (text.includes(FTPD_BANNER) || (port === OUNCESHELL_PORT && OUNCESHELL.test(text)))); };
    const t = setTimeout(end, ms);
    s.on("data", (b) => { text += b.toString("latin1"); if (text.includes("\n") || text.length > 512) end(); });
    s.once("error", end);
    s.once("close", end);
  });
}
/** This computer's own addresses on its networks. A helper that answers from there runs here, for a test: it is no console. */
export const own = (): Set<string> => new Set(Object.values(os.networkInterfaces()).flatMap((l) => l ?? []).filter((n) => !n.internal).map((n) => n.address));
/** The other addresses of this computer's private networks. Networks with more than 1022 are left out. */
export function neighbours(nets = Object.values(os.networkInterfaces()).flatMap((l) => l ?? [])): string[] {
  const num = (a: string): number => a.split(".").reduce((n, o) => n * 256 + Number(o), 0), all = new Set<number>(), mine = new Set<number>();
  for (const n of nets) {
    if (n.family !== "IPv4" || n.internal || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)) continue;
    const count = 2 ** 32 - num(n.netmask), first = num(n.address) - (num(n.address) % count);
    mine.add(num(n.address));
    if (count <= 1024) for (let i = 1; i < count - 1; i++) all.add(first + i);
  }
  return [...all].filter((a) => !mine.has(a)).map((a) => [24, 16, 8, 0].map((b) => Math.floor(a / 2 ** b) % 256).join("."));
}
/** SW2Transfer says its name, or asks for its password. */
function isSw2(host: string, port: number, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    let text = "";
    const end = (ok: boolean): void => { clearTimeout(t); q.destroy(); resolve(ok); };
    const q = http.get({ host, port, path: "/api/info", agent: false, localAddress: sourceFor(host), headers: { "User-Agent": "nx2upload" } }, (r) => {
      if (r.statusCode === 401) return end(true);
      r.on("data", (b: Buffer) => { text += b.toString("latin1"); if (text.length > 4096) end(false); });
      r.on("end", () => end(/"name"\s*:\s*"[^"]*sw2transfer/i.test(text)));
      r.on("error", () => end(false));
    });
    const t = setTimeout(() => end(false), ms);
    q.on("error", () => end(false));
  });
}
/** The networks that a search covers, for example 10.0.0.x. */
export const searched = (): string[] => [...new Set(neighbours().map((a) => a.replace(/\d+$/, "x")))];
/** ftpd and SW2Transfer do not answer broadcasts, so each address is asked, 128 at a time. */
export async function findByAddress(hosts = neighbours(), ftp = FTP_PORT, sw2 = SW2_PORT): Promise<Found[]> { return (await Promise.all([findFtp(hosts, ftp), findFtp(hosts, OUNCESHELL_PORT), sweep(hosts, "sw2", sw2, (h) => isSw2(h, sw2, 1200))])).flat(); }
export const findFtp = (hosts = neighbours(), port = FTP_PORT, ms = 900): Promise<Found[]> => sweep(hosts, "ftp", port, (h) => greets(h, port, ms));
async function sweep(hosts: string[], service: Found["service"], port: number, ask: (host: string) => Promise<boolean>): Promise<Found[]> {
  const left = [...hosts], found: Found[] = [];
  await Promise.all(Array.from({ length: 128 }, async () => { for (let h = left.shift(); h; h = left.shift()) if (await ask(h)) found.push({ host: h, service, port }); }));
  return found;
}

export function portOpen(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port, localAddress: sourceFor(host) });
    const end = (ok: boolean): void => { clearTimeout(t); s.destroy(); resolve(ok); };
    const t = setTimeout(() => end(false), timeoutMs);
    s.once("connect", () => end(true));
    s.once("error", () => end(false));
  });
}
/** The port of an FTP server on the console: the given one, or else that of ftpd or OunceShell. */
export async function ftpPort(host: string, first: number): Promise<number> {
  const l = [...new Set([first, FTP_PORT, OUNCESHELL_PORT])], open = await Promise.all(l.map((p) => portOpen(host, p)));
  return l.find((_, i) => open[i]) ?? first;
}
export interface Services { nx2d: boolean; s2xfer: boolean; sw2: boolean; ftp: boolean }
export async function probe(host: string, ports = { nx2d: NX2D_PORT, s2xfer: S2XFER_PORT, sw2: SW2_PORT, ftp: FTP_PORT }): Promise<Services> {
  const [nx2d, s2xfer, sw2, ftp] = await Promise.all([portOpen(host, ports.nx2d), portOpen(host, ports.s2xfer), portOpen(host, ports.sw2), portOpen(host, ports.ftp)]);
  return { nx2d, s2xfer, sw2, ftp };
}
