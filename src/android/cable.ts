// The USB cable on Android. Only the app's Java side can use a USB device (Usb.java). It gets here through a socket in
// the app's own folder, which no other app can open. Each message: one letter, the length, the bytes.
//   from Java:  U connected   D disconnected, with the problem if there is one   F a frame   S a frame was sent (1) or not (0)
//   to Java:    F a frame     R leave the device alone until it is connected again
import { rmSync } from "node:fs";
import net from "node:net";
import { errorOf, log } from "../core/log.js";
import type { Cable } from "../transport/usb.js";

const LIMIT = 1024 * 1024;
export function androidCable(path: string): Cable {
  let java: net.Socket | null = null, up = false;
  const sent: Array<[() => void, (e: Error) => void]> = []; // answered in order
  const fail = (): void => { for (const [, no] of sent.splice(0)) no(new Error("the cable was disconnected")); };
  const write = (kind: string, b: Buffer): void => { const h = Buffer.alloc(5); h.write(kind, 0, "latin1"); h.writeUInt32BE(b.length, 1); java!.write(h); java!.write(b); };
  return {
    listen: (on) => {
      const down = (problem: string | null): void => { if (up || problem) { up = false; fail(); on.down(problem); } };
      const take = (kind: string, b: Buffer): void => {
        if (kind === "U") { up = true; on.up(); }
        else if (kind === "D") { up ||= true; down(b.length ? b.toString("utf8") : null); }
        else if (kind === "F") on.frame(b);
        else if (kind === "S") { const p = sent.shift(); if (b[0]) p?.[0](); else p?.[1](new Error("the cable did not take it")); }
      };
      rmSync(path, { force: true });
      const server = net.createServer((s) => {
        java?.destroy();
        java = s;
        let parts: Buffer[] = [], have = 0;
        s.on("data", (c: Buffer) => {
          parts.push(c); have += c.length;
          while (have >= 5) {
            if (parts[0].length < 5) parts = [Buffer.concat(parts)];
            const n = parts[0].readUInt32BE(1);
            if (n > LIMIT) { s.destroy(); return; }
            if (have < 5 + n) return;
            const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
            parts = all.length > 5 + n ? [all.subarray(5 + n)] : [];
            have -= 5 + n;
            take(String.fromCharCode(all[0]), all.subarray(5, 5 + n));
          }
        });
        s.on("error", () => {});
        s.on("close", () => { if (java === s) { java = null; down(null); } });
      });
      server.on("error", (e) => log("USB socket", errorOf(e)));
      server.listen(path);
      server.unref();
    },
    send: (b) => new Promise((ok, no) => { if (!java || !up) { no(new Error("no cable")); return; } sent.push([ok, no]); write("F", b); }),
    release: () => { up = false; fail(); if (java) write("R", Buffer.alloc(0)); },
  };
}
