// Screenshots and clips. Those on the SD card are plain files and are only read. Those in the
// console's own storage come from NXGallery (MIT, Jonathan Verbeek; Switch 2 port by
// wowilookgood) while it is open: this follows its web server, app/source/core/server.cpp.
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import net from "node:net";
import { join } from "node:path";
import { EntryType, joinSd, Transport } from "../transport/types.js";
import { AlbumEntry, Nx2dClient } from "../transport/frame.js";
import { safeLocalName } from "./files.js";
import { gameNames } from "./saves.js";

export const NXGALLERY_PORT = 1234;
export const ALBUM = "/Nintendo/Album";
const FILE = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\d\d-([0-9A-F]{32})L?\.(jpg|mp4)$/i;
export interface Capture { key: string; from: "card" | "console"; path: string | null; id: number | null; /** the helper's id for it (console storage, read through the helper) */ ref?: string; name: string; video: boolean; taken: number; size: number; game: string }

export async function cardCaptures(t: Transport, year: string | null): Promise<{ years: string[]; items: Capture[] }> {
  if ((await t.stat(ALBUM)).type !== EntryType.Dir) return { years: [], items: [] };
  const sub = async (p: string, re: RegExp): Promise<string[]> => (await t.list(p)).filter((e) => e.type === EntryType.Dir && re.test(e.name)).map((e) => e.name).sort().reverse();
  const years = await sub(ALBUM, /^\d{4}$/), y = year && years.includes(year) ? year : years[0], items: Capture[] = [];
  if (y) for (const m of await sub(`${ALBUM}/${y}`, /^\d\d$/)) for (const d of await sub(`${ALBUM}/${y}/${m}`, /^\d\d$/)) for (const e of await t.list(`${ALBUM}/${y}/${m}/${d}`)) {
    const f = FILE.exec(e.name), path = joinSd(`${ALBUM}/${y}/${m}/${d}`, e.name);
    if (f && e.type === EntryType.File) items.push({ key: path, from: "card", path, id: null, name: e.name, video: f[8].toLowerCase() === "mp4", taken: new Date(+f[1], +f[2] - 1, +f[3], +f[4], +f[5], +f[6]).getTime(), size: e.size, game: "" });
  }
  return { years, items: items.sort((a, b) => b.taken - a.taken) };
}

/** What a capture is called on this computer. */
export const captureName = (c: Capture): string => safeLocalName(`${c.game ? c.game.slice(0, 60) + " " : ""}${c.name}`.replaceAll("/", "-"));

/** NXGallery ends header lines with LF only, which Node's HTTP client refuses. */
function ask(host: string, port: number, path: string, onBody: (b: Buffer) => void, signal?: AbortSignal): Promise<{ status: number; length: number | null; name: string | null }> {
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host, port });
    let head: Buffer | null = Buffer.alloc(0), r: { status: number; length: number | null; name: string | null } | null = null, got = 0;
    const fail = (e: Error): void => { s.destroy(); reject(e); };
    const stop = (): void => fail(new Error("cancelled"));
    signal?.addEventListener("abort", stop, { once: true });
    s.setTimeout(30_000, () => fail(new Error("NXGallery does not answer")));
    s.on("error", fail);
    s.on("connect", () => s.write(`GET ${path} HTTP/1.0\r\n\r\n`));
    s.on("data", (b: Buffer) => {
      if (head) {
        head = Buffer.concat([head, b]);
        const m = /\r?\n\r?\n/.exec(head.toString("latin1"));
        if (!m) { if (head.length > 16_384) fail(new Error("not NXGallery")); return; }
        const text = head.toString("latin1", 0, m.index), len = /^content-length:\s*(\d+)/im.exec(text);
        r = { status: Number(/^HTTP\/1\.\d (\d{3})/.exec(text)?.[1] ?? 0), length: len ? Number(len[1]) : null, name: /filename="([^"]+)"/i.exec(text)?.[1] ?? null };
        b = head.subarray(m.index + m[0].length);
        head = null;
      }
      got += b.length;
      try { onBody(b); } catch (e) { fail(e as Error); }
    });
    s.on("close", () => { signal?.removeEventListener("abort", stop); if (!r) reject(new Error("NXGallery closed the connection")); else if (r.length !== null && got !== r.length) reject(new Error("NXGallery stopped in the middle of the file")); else resolve(r); });
  });
}
export class NxGallery {
  private tail: Promise<unknown> = Promise.resolve(); // its server handles one request at a time
  constructor(private readonly host: string, private readonly port = NXGALLERY_PORT) {}
  private turn<T>(f: () => Promise<T>): Promise<T> { const p = this.tail.then(f, f); this.tail = p.catch(() => {}); return p; }
  private async bytes(path: string, max: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    let n = 0;
    const r = await this.turn(() => ask(this.host, this.port, path, (b) => { if ((n += b.length) > max) throw new Error("NXGallery's answer is too long"); parts.push(b); }));
    const b = Buffer.concat(parts);
    if (r.status !== 200) throw new Error(`NXGallery: ${b.toString("utf8").trim().slice(0, 200) || r.status}`);
    return b;
  }
  /** Only what is in the console's storage: the rest is on the card. */
  async list(): Promise<Capture[]> {
    const out: Capture[] = [];
    for (let page = 1, pages = 1; page <= pages && page <= 2000; page++) {
      const j = JSON.parse((await this.bytes(`/gallery?page=${page}`, 8 << 20)).toString("utf8")) as { pages: number; gallery: Array<{ id: number; storedAt: string; game: string; fileSize?: number; takenAt: number; type: string; fileName: string }> };
      if (!Array.isArray(j.gallery)) throw new Error("not NXGallery");
      pages = Number(j.pages) || 0;
      for (const g of j.gallery) if (g.storedAt === "nand") out.push({ key: `console:${g.id}`, from: "console", path: null, id: Number(g.id), name: String(g.fileName), video: g.type === "video", taken: Number(g.takenAt) * 1000, size: Number(g.fileSize) || 0, game: String(g.game ?? "") });
    }
    return out.sort((a, b) => b.taken - a.taken);
  }
  async thumbnail(id: number): Promise<Buffer> { return this.bytes(`/thumbnail?id=${Math.trunc(id)}`, 1 << 20); }
  /** A whole screenshot, to look at. */
  async picture(c: Capture): Promise<Buffer> {
    const parts: Buffer[] = [];
    let n = 0;
    const r = await this.turn(() => ask(this.host, this.port, `/file?id=${Math.trunc(c.id!)}`, (b) => { if ((n += b.length) > 32 << 20) throw new Error("This picture is too large to show."); parts.push(b); })), b = Buffer.concat(parts);
    if (r.status !== 200) throw new Error("NXGallery could not read this capture.");
    if (r.name && r.name !== c.name) throw new Error("The album changed. Refresh and try again.");
    if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error("NXGallery sent something that is not a picture.");
    return b;
  }
  /** Numbers change when NXGallery restarts, so the name in the answer has to be the expected one. */
  async save(c: Capture, dir: string, file?: string): Promise<string> {
    if (!file) await mkdir(dir, { recursive: true });
    const to = file ?? join(dir, captureName(c)), part = to + ".nx2part", out = createWriteStream(part);
    let head = Buffer.alloc(0), broken: Error | null = null;
    out.on("error", (e) => { broken ??= e; });
    const closed = new Promise<void>((r) => out.once("close", r));
    try {
      const r = await this.turn(() => ask(this.host, this.port, `/file?id=${Math.trunc(c.id!)}`, (b) => { if (broken) throw broken; if (head.length < 12) head = Buffer.concat([head, b.subarray(0, 12)]); out.write(b); }));
      out.end();
      await closed;
      if (broken) throw broken;
      if (r.status !== 200) throw new Error("NXGallery could not read this capture.");
      if (r.name && r.name !== c.name) throw new Error("The album changed. Refresh and try again.");
      if (!(head[0] === 0xff && head[1] === 0xd8) && head.toString("latin1", 4, 8) !== "ftyp") throw new Error("NXGallery sent something that is not a picture or a clip.");
      await rename(part, to);
      return to;
    } catch (e) { out.destroy(); await closed; await rm(part, { force: true }); throw e; }
  }
}

// ---- the console's storage through the helper (plugin/source/album_switch.c): no app to keep open on the console
const BLOCK = 0x40000;
/** What the console holds in its own storage. Captures on the card are listed from the card's files instead. */
export async function helperCaptures(t: Nx2dClient): Promise<Capture[]> {
  const l = (await t.albumList()).filter((e: AlbumEntry) => !e.card), names = await gameNames(t, l.map((e) => e.app));
  return l.map((e) => {
    const d = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(e.t), taken = d ? new Date(+d[1], +d[2] - 1, +d[3], +d[4], +d[5], +d[6]).getTime() : 0;
    return { key: `console:${e.id}`, from: "console" as const, path: null, id: null, ref: e.id, name: `${e.t}-${e.app.toUpperCase()}.${e.video ? "mp4" : "jpg"}`, video: e.video, taken, size: e.size, game: names.get(e.app.toUpperCase()) ?? "" };
  }).sort((a, b) => b.taken - a.taken);
}
/** Deletes captures for good, the way the console's own Album does: nothing in /Nintendo is touched as a file. */
export async function deleteCaptures(t: Nx2dClient, list: Capture[], step: (n: number) => void): Promise<{ done: string[]; failed: Array<{ name: string; error: string }> }> {
  const album = await t.albumList(), done: string[] = [], failed: Array<{ name: string; error: string }> = [];
  for (const [n, c] of list.entries()) {
    step(n + 1);
    try {
      // A file on the card is named after its time, to a hundredth of a second, as the album lists it.
      const hits = c.from === "console" ? album.filter((e) => !e.card && e.id === c.ref) : album.filter((e) => e.card && e.t === /^(\d{16})-/.exec(c.name)?.[1] && e.video === c.video);
      if (hits.length !== 1) throw new Error(hits.length ? "two captures have the same time" : "the console's album does not list it");
      await t.albumDelete(hits[0].id);
      done.push(c.key);
    } catch (e) { if (!t.alive) throw e; failed.push({ name: c.name, error: (e as Error).message }); }
  }
  return { done, failed };
}
/** A whole screenshot. */
export async function helperPicture(t: Nx2dClient, c: Capture): Promise<Buffer> {
  if (c.video || !c.ref) throw new Error("This is not a screenshot.");
  const { data } = await t.albumRead(c.ref);
  if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error("The console sent something that is not a picture.");
  return data;
}
/** To a file on this computer: a clip in pieces, so it never has to fit in memory. */
export async function helperSave(t: Nx2dClient, c: Capture, dir: string, file?: string, signal?: AbortSignal): Promise<string> {
  if (!c.ref) throw new Error("This capture is not in the console's storage.");
  if (!file) await mkdir(dir, { recursive: true });
  const to = file ?? join(dir, captureName(c)), part = to + ".nx2part", out = createWriteStream(part);
  const closed = new Promise<void>((r, j) => { out.once("close", r); out.once("error", j); });
  const put = (b: Buffer): Promise<void> => new Promise((r, j) => out.write(b, (e) => (e ? j(e) : r())));
  try {
    if (!c.video) await put(await helperPicture(t, c));
    else for (let at = 0, total = Infinity; at < total; ) {
      signal?.throwIfAborted();
      const r = await t.albumRead(c.ref, at, 16 * BLOCK);
      total = r.total;
      if (!r.data.length) break;
      if (at === 0 && r.data.toString("latin1", 4, 8) !== "ftyp") throw new Error("The console sent something that is not a clip.");
      await put(r.data); at += r.data.length;
    }
    out.end(); await closed;
    await rename(part, to);
    return to;
  } catch (e) { out.destroy(); await closed.catch(() => {}); await rm(part, { force: true }); throw e; }
}
