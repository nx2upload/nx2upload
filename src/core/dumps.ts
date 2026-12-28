// Dumps that apps on the console made of installed games and of the inserted game card. The
// dumping itself happens in KaiDump, OunceCake or nx2-flow: this finds what they wrote to the SD
// card, and finds KaiDump's own read-only FTP server, which sends a dump without using the card.
import net from "node:net";
import { FtpTransport, KAIDUMP_BANNER } from "../transport/ftp.js";
import { basenameSd, DirEntry, EntryType, joinSd, Transport } from "../transport/types.js";
import { dumpFolder } from "./games.js";

export interface Dumper { id: "kaidump" | "ouncecake" | "nx2flow"; name: string; path: string | null }
export interface CardDump {
  /** What to copy: one file, or the parts of an unpacked dump. */ paths: string[];
  /** The folder of the title in the dumper's output, or null. */ title: string | null;
  tool: string; name: string; titleId: string | null; format: "nup" | "tar" | "xci" | "folder"; size: number | null;
  /** Only a NUP says whether it is finished: its header is written last. */ finished: boolean | null;
}
export interface DumpShelf { tools: Dumper[]; dumps: CardDump[] }
export interface LiveDump { port: number; files: Array<{ path: string; size: number; dir: boolean }> }

const TOOLS: Array<{ id: Dumper["id"]; name: string; nro: string[]; out: string }> = [
  { id: "kaidump", name: "KaiDump", nro: ["/switch/KaiDump/KaiDump.nro", "/switch/KaiDump.nro"], out: "/switch/KaiDump/dumps" },
  { id: "ouncecake", name: "OunceCake", nro: ["/switch/OunceCake-kaiHEN-full/ouncecake-card.nro", "/switch/OunceCake/ouncecake-card.nro", "/switch/ouncecake-card.nro"], out: "/switch/OunceCake/dumps" },
  { id: "nx2flow", name: "nx2-flow", nro: ["/switch/nx2-flow/nx2-flow.nro", "/switch/nx2-flow.nro"], out: "/nx2-flow/games" },
];
const FILE = /\.(nup|tar|xci)$/i;
const idOf = (s: string): string | null => /(?:^|\[)([0-9a-f]{16})(?:\]|$|-)/i.exec(s)?.[1].toUpperCase() ?? null;
const clean = (s: string): string => s.replace(FILE, "").replace(/\s*\[[0-9a-f]{16}\]\s*$/i, "") || s;
const files = async (t: Transport, dir: string): Promise<DirEntry[]> => ((await t.stat(dir)).type === EntryType.Dir ? t.list(dir) : []);

/** Whether the header is there and the file is as long as it says. */
export async function nupFinished(t: Transport, path: string, size: number): Promise<boolean> {
  if (size < 0x80) return false;
  const h = await t.readRange(path, 0, 0x80);
  return h.length === 0x80 && h.toString("latin1", 0, 4) === "NUP\x01" && h.readBigUInt64LE(0x40) <= BigInt(size);
}

export async function shelf(t: Transport): Promise<DumpShelf> {
  const tools: Dumper[] = [], dumps: CardDump[] = [];
  for (const x of TOOLS) {
    let path: string | null = null;
    for (const p of x.nro) if (!path && (await t.stat(p)).type === EntryType.File) path = p;
    tools.push({ id: x.id, name: x.name, path });
    const file = async (dir: string, e: DirEntry, title: string | null): Promise<CardDump> => {
      const format = FILE.exec(e.name)![1].toLowerCase() as CardDump["format"], p = joinSd(dir, e.name);
      return { paths: [p], title, tool: x.name, name: clean(e.name), titleId: idOf(e.name.replace(FILE, "")) ?? idOf(title ?? ""), format, size: e.size, finished: format === "nup" ? await nupFinished(t, p, e.size) : null };
    };
    for (const e of await files(t, x.out)) {
      // nx2-flow keeps every game in this folder; only a game card backup is an XCI.
      if (x.id === "nx2flow") { if (e.type === EntryType.File && /\.xci$/i.test(e.name)) dumps.push(await file(x.out, e, null)); continue; }
      if (e.type !== EntryType.Dir) continue;
      const dir = joinSd(x.out, e.name), rest: string[] = [];
      for (const f of await t.list(dir)) {
        if (f.type === EntryType.File && FILE.test(f.name)) dumps.push(await file(dir, f, e.name));
        else if (f.type === EntryType.Dir) rest.push(joinSd(dir, f.name));
      }
      if (rest.length) dumps.push({ paths: rest, title: e.name, tool: x.name, name: clean(e.name), titleId: idOf(e.name), format: "folder", size: null, finished: null });
    }
  }
  return { tools, dumps: dumps.sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Moves a dump on the card to SeedSwap's folder, so that it need not be sent back. */
export async function giveToSeedswap(t: Transport, path: string): Promise<string> {
  const d = (await shelf(t)).dumps.find((x) => x.paths.length === 1 && x.paths[0] === path);
  if (!d || (d.format !== "nup" && d.format !== "xci")) throw new Error("SeedSwap cannot read this dump. Dump the game again as NUP.");
  if (d.finished === false) throw new Error("This dump is not finished.");
  const folder = await dumpFolder(t), to = joinSd(folder, basenameSd(path));
  await t.mkdir(folder);
  if ((await t.stat(to)).type !== EntryType.Missing) throw new Error(`${to} already exists.`);
  await t.rename(path, to);
  return to;
}

function banner(host: string, port: number, ms: number): Promise<string> {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port });
    const end = (v: string): void => { clearTimeout(h); s.destroy(); resolve(v); };
    const h = setTimeout(() => end(""), ms);
    s.once("data", (b) => end(b.toString("latin1")));
    s.once("error", () => end(""));
    s.once("close", () => end(""));
  });
}
/** KaiDump takes port 5000, or one of the next nine when that is in use, for example by ftpd. */
export async function findKaiDump(host: string, first = 5000): Promise<number | null> {
  const all = await Promise.all(Array.from({ length: 10 }, async (_, i) => ((await banner(host, first + i, 1500)).includes(KAIDUMP_BANNER) ? first + i : null)));
  return all.find((p) => p !== null) ?? null;
}
export async function connectKaiDump(host: string, first?: number): Promise<{ t: FtpTransport; port: number }> {
  const port = await findKaiDump(host, first);
  if (port === null) throw new Error("KaiDump is not sending a dump. On the console, choose FTP as the destination and start the export.");
  const t = new FtpTransport({ host, port, kaidump: true });
  await t.connect();
  return { t, port };
}
