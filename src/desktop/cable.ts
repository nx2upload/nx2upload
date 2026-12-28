// The USB device for UsbTunnel, through a window that is never shown (usb-preload.cts).
import { BrowserWindow, ipcMain, session } from "electron";
import net from "node:net";
import { join } from "node:path";
import type { Cable } from "../transport/usb.js";

const VENDOR = 0x057e, PRODUCT = 0x3000;
export function usbCable(dir: string): Cable {
  return {
    listen: (on) => {
      const s = session.fromPartition("usb"); // may use this device, and nothing else
      s.setPermissionRequestHandler((_w, _p, cb) => cb(false));
      s.setPermissionCheckHandler((_w, p) => (p as string) === "usb");
      s.setDevicePermissionHandler((d) => d.deviceType === "usb" && d.device.vendorId === VENDOR && d.device.productId === PRODUCT);
      const w = (win = new BrowserWindow({ show: false, skipTaskbar: true, webPreferences: { session: s, preload: join(dir, "usb-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } }));
      w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      const mine = (e: Electron.IpcMainEvent): boolean => !w.isDestroyed() && e.sender === w.webContents;
      ipcMain.on("usb:up", (e) => { if (mine(e)) on.up(); });
      ipcMain.on("usb:down", (e, problem: string | null) => { if (mine(e)) { fail(); on.down(problem); } });
      ipcMain.on("usb:frame", (e, b: Uint8Array) => { if (mine(e)) on.frame(Buffer.from(b.buffer, b.byteOffset, b.byteLength)); });
      ipcMain.on("usb:sent", (e, id: number, ok: boolean) => { if (!mine(e)) return; const p = sent.get(id); sent.delete(id); if (ok) p?.[0](); else p?.[1](new Error("the cable did not take it")); });
      void w.loadFile(join(dir, "..", "ui", "usb.html"));
    },
    send: (b) => new Promise((ok, no) => { if (!win || win.isDestroyed()) return no(new Error("no USB")); sent.set(++count, [ok, no]); win.webContents.send("usb:send", count, b); }),
    release: () => { fail(); if (win && !win.isDestroyed()) win.webContents.send("usb:release"); },
  };
}
let win: BrowserWindow | null = null, count = 0;
const sent = new Map<number, [() => void, (e: Error) => void]>();
const fail = (): void => { for (const [, no] of sent.values()) no(new Error("the cable was disconnected")); sent.clear(); };
/** The hidden window must not keep the app open. */
export const closeUsbWindow = (): void => { if (win && !win.isDestroyed()) win.destroy(); win = null; };
export const isUsbWindow = (w: BrowserWindow): boolean => w === win;

/** For checks: plugin/app/usb_host.c in the place of the cable. */
export function tcpCable(port: number): Cable {
  let sock: net.Socket | null = null, on: Parameters<Cable["listen"]>[0], released = false;
  const dial = (): void => {
    if (released) return;
    const s = net.createConnection({ host: "127.0.0.1", port, noDelay: true });
    let rest = Buffer.alloc(0), up = false;
    s.on("connect", () => { sock = s; up = true; on.up(); });
    s.on("data", (c) => { rest = Buffer.concat([rest, c]); while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32BE(0)) { const n = rest.readUInt32BE(0), f = Buffer.from(rest.subarray(4, 4 + n)); rest = rest.subarray(4 + n); on.frame(f); } });
    s.on("error", () => {});
    s.on("close", () => { if (sock === s) sock = null; if (up) on.down(null); setTimeout(dial, 300).unref(); });
  };
  return {
    listen: (o) => { on = o; dial(); },
    send: (b) => new Promise((ok, no) => { if (!sock) return no(new Error("no cable")); const h = Buffer.alloc(4); h.writeUInt32BE(b.length); sock.write(h); sock.write(b, (e) => (e ? no(e) : ok())); }),
    release: () => { released = true; sock?.destroy(); },
  };
}
