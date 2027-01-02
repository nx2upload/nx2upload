// Finds out how far the way to a console works, for the setup checklist.
import net from "node:net";
import os from "node:os";
import { DEFAULT_PORTS, Ports } from "./session.js";
import { ftpPort, type Services } from "../transport/discovery.js";
import { sourceFor } from "../transport/netsource.js";

export interface Reach { host: string; /** yes: it answered on some port, even with a refusal. */ console: "yes" | "no"; services: Services; mine: string[]; /** Null when the address is a name. */ sameNetwork: boolean | null }
type Answer = "open" | "refused" | "none";
function knock(host: string, port: number, ms: number): Promise<Answer> {
  return new Promise((ok) => {
    const s = net.createConnection({ host, port, localAddress: sourceFor(host) }), end = (a: Answer): void => { clearTimeout(t); s.destroy(); ok(a); }, t = setTimeout(() => end("none"), ms);
    s.once("connect", () => end("open"));
    s.once("error", (e) => end((e as NodeJS.ErrnoException).code === "ECONNREFUSED" ? "refused" : "none"));
  });
}
export async function reach(host: string, ports: Ports = DEFAULT_PORTS, ms = 2500): Promise<Reach> {
  ports = { ...ports, ftp: await ftpPort(host, ports.ftp) };
  const names = Object.keys(ports) as Array<keyof Ports>, got = await Promise.all(names.map((n) => knock(host, ports[n], ms)));
  const nets = Object.values(os.networkInterfaces()).flatMap((l) => l ?? []).filter((n) => n.family === "IPv4" && !n.internal), num = (a: string): number => a.split(".").reduce((n, o) => ((n << 8) | Number(o)) >>> 0, 0);
  return {
    host, console: got.some((a) => a !== "none") ? "yes" : "no", mine: nets.map((n) => n.address),
    services: Object.fromEntries(names.map((n, i) => [n, got[i] === "open"])) as unknown as Services,
    sameNetwork: net.isIPv4(host) ? nets.some((n) => ((num(n.address) ^ num(host)) & num(n.netmask)) >>> 0 === 0) : null,
  };
}
