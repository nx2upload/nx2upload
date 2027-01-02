// Picking the right network interface to leave from. A VPN usually owns the default route, so a
// socket left on the default route never reaches a console on the local network. Binding a socket
// to the address of the interface that is actually on the console's network sends it out that
// interface instead. This module only reads the interface list, so every transport can import it
// without a cycle.
import net from "node:net";
import os from "node:os";

const ip4 = (a: string): number => a.split(".").reduce((n, o) => ((n << 8) | Number(o)) >>> 0, 0);
/** This computer's non-internal IPv4 interfaces. */
export const lanIfaces = (): os.NetworkInterfaceInfo[] => Object.values(os.networkInterfaces()).flatMap((l) => l ?? []).filter((n) => n.family === "IPv4" && !n.internal);
/** An interface's directed broadcast address. */
export function bcastOf(n: os.NetworkInterfaceInfo): string {
  const mask = n.netmask.split(".").map(Number);
  return n.address.split(".").map((o, i) => (Number(o) & mask[i]) | (~mask[i] & 255)).join(".");
}
/** The local source address from which host sits on a directly-connected network, so a socket bound
 *  to it leaves that interface instead of the default route — which a VPN may own, hiding the LAN.
 *  undefined when no interface is on host's network (then the default route is used as before). */
export function sourceFor(host: string): string | undefined {
  if (!net.isIPv4(host)) return undefined;
  const h = ip4(host);
  for (const n of lanIfaces()) if (((ip4(n.address) ^ h) & ip4(n.netmask)) >>> 0 === 0) return n.address;
  return undefined;
}
/** The directed broadcast address of every local network. */
export function broadcastTargets(): string[] {
  const t = new Set(lanIfaces().map(bcastOf));
  return t.size ? [...t] : ["255.255.255.255"]; // macOS refuses the limited broadcast
}
