// Finds homebrew and game files on the SD card, and reads names and icons out of NROs.
import { basenameSd, EntryType, joinSd, Transport } from "../transport/types.js";

export type LibraryKind = "homebrew" | "switch-package" | "disc-image";
export interface LibraryItem { path: string; name: string; size: number; kind: LibraryKind; format: string }
/** switch2: built for Switch 2. Switch 1 builds can crash the console. */
export interface NroMeta { switch2: boolean; title: string; author: string; version: string; icon: string | null }

const KINDS: Record<string, LibraryKind> = {
  nro: "homebrew", nup: "switch-package", nsp: "switch-package", nsz: "switch-package", xci: "switch-package", xcz: "switch-package",
  wbfs: "disc-image", rvz: "disc-image", iso: "disc-image", gcm: "disc-image", wia: "disc-image", chd: "disc-image", cso: "disc-image",
};
export const DEFAULT_FOLDERS = ["/", "/switch", "/games", "/roms"];

export async function scan(t: Transport, folders: string[]): Promise<LibraryItem[]> {
  const out = new Map<string, LibraryItem>();
  const seen = new Set<string>();
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (seen.has(dir.toLowerCase())) return;
    seen.add(dir.toLowerCase());
    for (const e of await t.list(dir)) {
      if (e.name.startsWith(".")) continue;
      const path = joinSd(dir, e.name);
      if (e.type === EntryType.Dir) { if (depth > 0 && path.toLowerCase() !== "/switch/nx2upload/data") /* not the trash */ await visit(path, depth - 1).catch(() => {}); continue; }
      const format = /\.([a-z0-9]+)$/i.exec(e.name)?.[1].toLowerCase() ?? "";
      if (KINDS[format]) out.set(path.toLowerCase(), { path, name: basenameSd(path).replace(/\.[^.]+$/, ""), size: e.size, kind: KINDS[format], format });
    }
  };
  const root = await t.list("/");
  for (const f of folders) {
    if (f !== "/" && f.split("/").length === 2 && !root.some((e) => e.type === EntryType.Dir && "/" + e.name.toLowerCase() === f.toLowerCase())) continue;
    await visit(f, f === "/" ? 0 : 2);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** libounce puts "OUN0" and platform 2 after the module header (its nro.h: NroOunceInfo). */
export function isSwitch2Nro(head: Buffer): boolean {
  if (head.length < 0x20 || head.toString("latin1", 0x10, 0x14) !== "NRO0") return false;
  const mod = head.readUInt32LE(4);
  for (let o = mod; o >= 0 && o < mod + 0x80 && o + 8 <= head.length; o += 4) if (head.toString("latin1", o, o + 4) === "OUN0") return head.readUInt32LE(o + 4) === 2;
  return false;
}

/** Reads the asset section that follows an NRO's code: icon and control data. */
export async function readNro(t: Transport, path: string, fileSize: number): Promise<NroMeta | null> {
  if (fileSize < 0x80) return null;
  const head = await t.readRange(path, 0, 0x400);
  if (head.toString("latin1", 0x10, 0x14) !== "NRO0") return null;
  const switch2 = isSwitch2Nro(head);
  const plain: NroMeta = { switch2, title: "", author: "", version: "", icon: null };
  const at = head.readUInt32LE(0x18);
  if (at + 0x38 > fileSize) return plain;
  const a = await t.readRange(path, at, 0x38);
  if (a.toString("latin1", 0, 4) !== "ASET") return plain;
  const section = (o: number, max: number): { off: number; size: number } | null => {
    const off = Number(a.readBigUInt64LE(o));
    const size = Number(a.readBigUInt64LE(o + 8));
    return size > 0 && size <= max && at + off + size <= fileSize ? { off: at + off, size } : null;
  };
  const icon = section(8, 1024 * 1024);
  const nacp = section(24, 0x10000);
  let title = "", author = "", version = "";
  if (nacp && nacp.size >= 0x3070) {
    const n = await t.readRange(path, nacp.off, 0x3070);
    const str = (o: number, len: number): string => { const b = n.subarray(o, o + len); const z = b.indexOf(0); return b.toString("utf8", 0, z < 0 ? len : z).trim(); };
    for (let i = 0; i < 16 && !title; i++) { title = str(i * 0x300, 0x200); author = str(i * 0x300 + 0x200, 0x100); }
    version = str(0x3060, 0x10);
  }
  let image: string | null = null;
  if (icon) {
    const b = await t.readRange(path, icon.off, icon.size);
    if (b[0] === 0xff && b[1] === 0xd8) image = `data:image/jpeg;base64,${b.toString("base64")}`;
  }
  return { switch2, title, author, version, icon: image };
}
