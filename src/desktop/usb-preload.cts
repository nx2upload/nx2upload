// Runs in a window that is never shown, because the system's USB access of Electron (WebUSB) is
// only there for pages. It moves whole transfers between the device and the main process.
import electron = require("electron");
const ipc = electron.ipcRenderer;

interface Endpoint { endpointNumber: number; direction: "in" | "out"; type: string }
interface Device {
  vendorId: number; productId: number; opened: boolean; configuration: { interfaces: Array<{ interfaceNumber: number; alternate: { interfaceClass: number; endpoints: Endpoint[] } }> } | null;
  open(): Promise<void>; close(): Promise<void>; selectConfiguration(n: number): Promise<void>; claimInterface(n: number): Promise<void>;
  transferIn(e: number, n: number): Promise<{ data?: DataView; status: string }>; transferOut(e: number, b: Uint8Array): Promise<{ bytesWritten: number; status: string }>;
}
const usb = (navigator as unknown as { usb: EventTarget & { getDevices(): Promise<Device[]> } }).usb;
const FRAME = 256 * 1024, AHEAD = 3;
let used: Device | null = null, out = 0, left: Device | null = null; // left: given back until it is connected again

async function start(d: Device): Promise<void> {
  used = d;
  let up = false;
  try {
    await d.open();
    if (!d.configuration) await d.selectConfiguration(1);
    const i = d.configuration!.interfaces.find((x) => x.alternate.interfaceClass === 255);
    const ep = (dir: string): number => i?.alternate.endpoints.find((e) => e.direction === dir && e.type === "bulk")?.endpointNumber ?? 0;
    if (!i || !ep("in") || !ep("out")) throw new Error("not the expected device");
    await d.claimInterface(i.interfaceNumber);
    out = ep("out");
    const next: Array<Promise<{ data?: DataView; status: string }>> = Array.from({ length: AHEAD }, () => d.transferIn(ep("in"), FRAME));
    next.forEach((p) => p.catch(() => {}));
    up = true;
    ipc.send("usb:up");
    while (used === d) {
      const r = await next.shift()!;
      if (r.status !== "ok") throw new Error(`transfer: ${r.status}`);
      const p = d.transferIn(ep("in"), FRAME);
      p.catch(() => {});
      next.push(p);
      if (r.data?.byteLength) ipc.send("usb:frame", new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
    }
  } catch (e) {
    const there = (await usb.getDevices().catch(() => [])).includes(d);
    ipc.send("usb:down", !up && there ? (e as Error).message : null);
  }
  if (used === d) used = null;
  await d.close().catch(() => {});
}
async function look(): Promise<void> {
  if (used) return;
  const l = await usb.getDevices().catch(() => [] as Device[]), d = l.find((x) => x !== left);
  if (left && !l.includes(left)) left = null;
  if (d && !used) void start(d);
}
ipc.on("usb:send", (_e, id: number, b: Uint8Array) => {
  const d = used;
  if (!d || !out) { ipc.send("usb:sent", id, false); return; }
  d.transferOut(out, b).then((r) => ipc.send("usb:sent", id, r.status === "ok" && r.bytesWritten === b.length), () => ipc.send("usb:sent", id, false));
});
ipc.on("usb:release", () => { left = used; used = null; void left?.close().catch(() => {}); });
usb.addEventListener("connect", () => void look());
setInterval(() => void look(), 2000);
void look();
