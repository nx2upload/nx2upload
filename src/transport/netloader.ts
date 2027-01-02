// Sends an .nro to a homebrew menu that waits for one: "NetLoader", the receiving side of
// devkitPro's nxlink. It saves the file in /switch and opens it.
import dgram from "node:dgram";
import net from "node:net";
import { deflateSync } from "node:zlib";
import { broadcastTargets } from "./discovery.js";
import { sourceFor } from "./netsource.js";

export const NETLOADER_PORT = 28280, NETLOADER_REPLY = 28771; // the first is s2xfer's port too, but only one of the two is open at a time
const CHUNK = 16 * 1024; // the most that receivers have room for

/** The consoles whose NetLoader is open. */
export function findNetLoaders(ms = 2500, targets = broadcastTargets(), port = NETLOADER_PORT, reply = NETLOADER_REPLY): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket("udp4"), found = new Set<string>();
    let again: ReturnType<typeof setInterval> | undefined;
    const end = (e?: Error): void => { clearTimeout(t); clearInterval(again); try { s.close(); } catch { /* closed */ } if (e) reject(e); else resolve([...found]); };
    const t = setTimeout(end, ms);
    s.on("error", end);
    s.on("message", (b, r) => { if (b.toString("latin1").startsWith("bootnx")) found.add(r.address); });
    s.bind(reply, () => {
      const ask = (): void => { for (const a of targets) s.send("nxboot", port, a, () => {}); }; // errors of one interface are not fatal
      s.setBroadcast(true);
      ask();
      again = setInterval(ask, 500);
    });
  });
}

const WHY: Record<number, string> = { [-1]: "it cannot write the file to the SD card", [-2]: "the SD card is full", [-3]: "it has too little memory" };
export async function sendByNetLoader(host: string, name: string, file: Buffer, port = NETLOADER_PORT): Promise<void> {
  const s = net.createConnection({ host, port, localAddress: sourceFor(host) });
  let got = Buffer.alloc(0), failed: Error | null = null, wake = (): void => {};
  const fail = (e: Error): void => { failed ??= e; wake(); };
  s.setTimeout(30_000, () => fail(new Error("NetLoader stopped answering. Open it again on the console and try once more.")));
  s.on("error", (e: NodeJS.ErrnoException) => fail(e.code === "ECONNREFUSED" || e.code === "ETIMEDOUT" || e.code === "EHOSTUNREACH" ? new Error(`NetLoader does not answer at ${host}. Open it on the console, and keep it open.`) : e));
  s.on("close", () => fail(new Error("NetLoader ended the connection. Open it again on the console and try once more.")));
  s.on("data", (b) => { got = Buffer.concat([got, b]); wake(); });
  const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const answer = async (): Promise<void> => {
    while (got.length < 4) { if (failed) throw failed; await new Promise<void>((r) => { wake = r; }); }
    const n = got.readInt32LE(0);
    got = got.subarray(4);
    if (n) throw new Error(`NetLoader refused the file: ${WHY[n] ?? `error ${n}`}.`);
  };
  try {
    const n = Buffer.from(name), z = deflateSync(file);
    s.write(Buffer.concat([u32(n.length), n, u32(file.length)]));
    await answer();
    for (let i = 0; i < z.length; i += CHUNK) { const c = z.subarray(i, i + CHUNK); s.write(Buffer.concat([u32(c.length), c])); }
    await answer();
    await new Promise<void>((r) => s.end(u32(0), () => r())); // no arguments
  } finally { s.destroy(); }
}
