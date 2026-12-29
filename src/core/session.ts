// The connection to one console: picks a transport, reconnects, and hands out a separate
// connection for transfers where the server allows more than one.
import { log } from "./log.js";
import { watched } from "../transport/watched.js";
import { FtpTransport, FTP_PORT } from "../transport/ftp.js";
import { FastState, Nx2dClient, NX2D_PORT, S2xferClient, S2XFER_PORT, SysInfo } from "../transport/frame.js";
import { FastClient } from "../transport/fast.js";
import { ftpPort, portOpen, probe, Services } from "../transport/discovery.js";
import { Sw2Client, SW2_PORT } from "../transport/sw2.js";
import type { Transport, TransportKind } from "../transport/types.js";
import type { UsbTunnel } from "../transport/usb.js";
import type { ConsoleProfile, Settings } from "./store.js";

export interface Ports { nx2d: number; s2xfer: number; sw2: number; ftp: number }
export const DEFAULT_PORTS: Ports = { nx2d: NX2D_PORT, s2xfer: S2XFER_PORT, sw2: SW2_PORT, ftp: FTP_PORT };

export interface SessionStatus {
  host: string; /** Through the USB cable. */ cable: boolean; kind: TransportKind; services: Services; freeBytes: number | null; totalBytes: number | null;
  server: string; uptimeMs: number | null; runningApp: string | null; note: string | null;
  /** What the running helper says of itself. */ helper?: { version: string; sshPort: number; sshKey: string; awake: boolean; /** SW2Transfer in it. null: this helper has none. */ fast: FastState | null };
}

/** Reads an address the way the console's apps show it: 10.0.0.5, 10.0.0.5:1337 or ftp://10.0.0.5:5000/.
 *  A port that is none of the usual ones is taken for FTP; undefined means that none was given. */
export function parseAddress(text: string): { host: string; port: number | undefined; ports(ftp?: number): Ports } {
  const m = /^(?:[a-z][a-z0-9+]*:\/\/)?([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)\.?(?::(\d{1,5}))?\/?$/i.exec(text.trim()), port = m?.[2] ? Number(m[2]) : undefined;
  const numbers = !!m && /^[\d.]+$/.test(m[1]); // must then be a whole IPv4 address
  if (!m || port === 0 || (port ?? 0) > 65535 || (numbers && !/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(m[1]))) throw new Error("That is not an address. Type it as the console shows it, for example 192.168.1.20 or 192.168.1.20:5000.");
  const own = port !== undefined && !Object.values(DEFAULT_PORTS).includes(port) ? port : undefined;
  return { host: m[1].toLowerCase(), port, ports: (saved) => ({ ...DEFAULT_PORTS, ftp: own ?? (port === undefined ? saved : undefined) ?? FTP_PORT }) };
}

const NAMES: Record<TransportKind, string> = { nx2d: "The helper", sw2: "SW2Transfer", s2xfer: "s2xfer", ftp: "FTP" };
class SilentError extends Error {}
/** An app that the console put to sleep still accepts connections, because the system does that for
 *  it, but it never answers. So one question has to come back before a service counts as working. */
const ANSWER_MS = 6000;
async function answers(t: Transport, name: string): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const asked = t.info();
  asked.catch(() => {}); // it fails later, when the connection is closed
  try { await Promise.race([asked, new Promise((_, no) => { timer = setTimeout(() => no(new SilentError(`${name} is open on the console but does not answer. Close it there, or open it again.`)), ANSWER_MS); })]); } finally { clearTimeout(timer); }
}

const HELPER_SILENT = (e: Error): string => `The cable works, but the helper on the console does not answer. Start it in nx2uploader Companion. (${e.message})`;
export class Session {
  services: Services = { nx2d: false, s2xfer: false, sw2: false, ftp: false };
  kind!: TransportKind;
  note: string | null = null;
  private browse: Transport | null = null;
  private transfer: Transport | null = null;
  private opening: Promise<Transport> | null = null;
  private closed = false;
  private sw2: Sw2Client | null = null; // one for both uses, because it counts its connections

  constructor(readonly profile: ConsoleProfile, private readonly prefer: Settings["prefer"], readonly ports: Ports = { ...DEFAULT_PORTS }, private readonly sw2Password: string | null = null, /** From an SD card that this app prepared. */ private readonly spareToken: string | null = null, /** Goes through the USB cable instead of the network. */ readonly cable: UsbTunnel | null = null) {}

  /** Whether the helper takes connections now. */
  helperAnswers(ms: number): Promise<boolean> { return this.cable ? this.cable.answers(ms) : portOpen(this.profile.host, this.ports.nx2d, ms); }

  private make(kind: TransportKind): Transport {
    if (kind === "sw2") return (this.sw2 ??= watched(new Sw2Client({ host: this.profile.host, port: this.ports.sw2, password: this.sw2Password })));
    return watched(this.plain(kind));
  }
  private plain(kind: Exclude<TransportKind, "sw2">): Transport {
    const host = this.profile.host;
    if (this.cable) { if (!this.cable.link) throw new Error("The USB cable is not connected, or nx2uploader Companion is not open on the console."); return new Nx2dClient({ host: "127.0.0.1", port: this.cable.port, token: this.profile.token ?? "" }); }
    if (kind === "nx2d") return new FastClient({ host, port: this.ports.nx2d, token: this.profile.token ?? "" });
    if (kind === "s2xfer") return new S2xferClient({ host, port: this.ports.s2xfer });
    return new FtpTransport({ host, port: this.ports.ftp });
  }

  async open(): Promise<void> {
    if (this.cable) {
      this.services = { nx2d: true, s2xfer: false, sw2: false, ftp: false };
      this.kind = "nx2d";
      // Companion starts the helper when it opens, so the cable can be ready a moment before the helper is.
      let t = this.make("nx2d");
      for (const end = Date.now() + 10_000; ; t = this.make("nx2d")) try { await t.connect(); break; } catch (e) {
        await t.close().catch(() => {});
        if (!/closed the connection/.test((e as Error).message) || !this.cable.link || Date.now() > end) throw new Error(e instanceof SilentError ? e.message : HELPER_SILENT(e as Error));
        await new Promise((r) => setTimeout(r, 400));
      }
      try { await answers(t, NAMES.nx2d); } catch (e) {
        await t.close().catch(() => {});
        throw new Error(e instanceof SilentError ? e.message : HELPER_SILENT(e as Error));
      }
      this.browse = t;
      return;
    }
    this.services = await probe(this.profile.host, this.ports);
    if (!this.services.ftp) { this.ports.ftp = await ftpPort(this.profile.host, this.ports.ftp); this.services.ftp = await portOpen(this.profile.host, this.ports.ftp); }
    log("probe", { host: this.profile.host, ports: this.ports, services: this.services, prefer: this.prefer, paired: !!this.profile.token });
    const order: TransportKind[] = this.prefer === "auto" ? ["nx2d", "sw2", "s2xfer", "ftp"] : [this.prefer];
    const errors: string[] = [];
    for (const k of order) {
      if (!this.services[k]) continue;
      if (k === "nx2d" && this.spareToken && this.spareToken !== this.profile.token) {
        const own = this.profile.token;
        this.profile.token = this.spareToken;
        const t = this.make(k);
        try { await t.connect(); this.browse = t; this.kind = k; this.note = null; return; } catch (e) { this.profile.token = own; log("the prepared card's token does not fit", { error: (e as Error).message }); }
      }
      if (k === "nx2d" && !this.profile.token) { errors.push("The helper runs, but this app has no access token for it. Connect the console by USB cable once, or install the helper again on the kaiHEN page."); continue; }
      const t = this.make(k);
      try { await t.connect(); await answers(t, NAMES[k]); this.browse = t; this.kind = k; this.note = errors.join(" ") || null; return; } catch (e) {
        errors.push(e instanceof SilentError ? e.message : `${NAMES[k]}: ${(e as Error).message}`);
        await t.close().catch(() => {});
        if (k === "sw2") this.sw2 = null;
      }
    }
    throw new Error(errors.join(" ") || (this.prefer === "auto"
      ? `No file service answers at ${this.profile.host}. Open nx2uploader Companion on the console. If it is not installed yet, open OunceShell and press −.`
      : `${this.prefer} does not answer at ${this.profile.host}.`));
  }

  /** The connection for browsing. Reconnects a lost one, but never repeats a command. */
  async main(): Promise<Transport> {
    if (this.closed) throw new Error("not connected");
    if (this.browse?.alive) return this.browse;
    this.opening ??= (async () => { const t = this.make(this.kind); await t.connect(); this.browse = t; return t; })().finally(() => { this.opening = null; });
    return this.opening;
  }
  /** A connection of its own for an install: the helper undoes an unfinished one when it ends. */
  async installer(what: "titles" | "saves" | "album" | "games" = "titles"): Promise<Nx2dClient> {
    if (this.closed) throw new Error("not connected");
    if (this.kind !== "nx2d") throw new Error("This needs the nx2upload helper on the console.");
    const t = this.plain("nx2d") as Nx2dClient;
    await t.connect();
    if (!(await t.sysinfo())[what]) { await t.close(); throw new Error("The helper on the console is too old for this. Update it on the Home page and restart it."); }
    return t;
  }
  async forTransfer(): Promise<Transport> {
    const m = await this.main();
    if (!m.caps.parallel) return m;
    if (this.transfer?.alive) return this.transfer;
    const t = this.make(this.kind);
    await t.connect();
    this.transfer = t;
    return t;
  }
  async status(): Promise<SessionStatus> {
    const t = await this.main();
    const base = { host: this.profile.host, cable: !!this.cable, kind: this.kind, services: this.services, note: this.note };
    if (t instanceof Nx2dClient) {
      const s: SysInfo = await t.sysinfo();
      return { ...base, server: `nx2upload helper ${s.version}`, freeBytes: s.freeBytes, totalBytes: s.totalBytes, uptimeMs: s.uptimeMs, runningApp: /^0+$/.test(s.runningApp) ? null : s.runningApp, helper: { version: s.version, sshPort: s.sshPort ?? 0, sshKey: s.sshKey ?? "", awake: s.awake === true, fast: s.fast ?? null } };
    }
    const i = await t.info();
    return { ...base, server: i.text, freeBytes: i.freeBytes, totalBytes: null, uptimeMs: null, runningApp: null };
  }
  /** The status, or an error soon after the console went away: the system itself needs most of a minute to notice.
   *  A helper that is only busy still takes connections, so it gets the time it needs. */
  async check(quiet = 5000): Promise<SessionStatus> {
    const asked = this.status(), t = this.browse;
    asked.catch(() => {}); // it fails when the connection is closed below
    if (this.kind !== "nx2d") return asked;
    for (;;) {
      let timer: NodeJS.Timeout | undefined;
      const s = await Promise.race([asked, new Promise<null>((r) => { timer = setTimeout(() => r(null), quiet); })]).finally(() => clearTimeout(timer));
      if (s) return s;
      if (await this.helperAnswers(3000)) continue;
      if (this.browse === t) await t?.close();
      throw new Error("the console does not answer any more");
    }
  }
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([this.browse?.close(), this.transfer?.close()]);
  }
}
