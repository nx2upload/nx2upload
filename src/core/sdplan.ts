// Runs vendored console code (engine/) against a model of the SD card. The code sees files and
// folders as it would on the console, but every change only goes into a list. The caller can
// show that list, and replay() then makes the changes on the real card, in the same order, each
// one checked. So the console code's own journals keep their meaning when a replay is cut off.
import { closeSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { AbortedError, dirnameSd, EntryType, joinSd, Transport } from "../transport/types.js";
import { downloadFile, fingerprint, isTemp, readSmall, swapIn, uploadFile, writeSmall } from "./files.js";

type Source = { parts: Buffer[]; n: number } | { local: string } | { remote: string };
interface Node { name: string; dir: boolean; size: number; src: Source | null; kids: Map<string, Node> | null }
export type Op =
  | { op: "mkdir"; path: string }
  | { op: "rmdir"; path: string }
  | { op: "remove"; path: string }
  | { op: "write"; path: string; parts: Buffer[]; n: number }
  | { op: "put"; path: string; local: string; size: number; /** A file is there already. */ over: boolean }
  | { op: "copy"; from: string; path: string; size: number; over: boolean }
  | { op: "move"; from: string; path: string; size: number };
export interface PlanResult<T> { answer: T; ops: Op[]; log: string[] }

/** What the model still has to learn from the card before the code can go on. */
class Missing extends Error { constructor(readonly what: { dir?: string; file?: string; pair?: [Source, Source] }) { super("not loaded yet"); } }
const READ_MAX = 16 * 1024 * 1024;
const LISTED_MAX = 80_000;
const [EIO, ENOENT, EEXIST] = [-5, -2, -17];
const keyOf = (s: Source): string => ("local" in s ? `l:${s.local}` : "remote" in s ? `r:${s.remote}` : "");

/** What was read from the card. Use one for each task, and a new one after the card changed. */
export class CardView {
  private dirs = new Map<string, Array<{ name: string; dir: boolean; size: number }>>();
  private files = new Map<string, Buffer>();
  private pairs = new Map<string, boolean>();
  private listed = 0;
  constructor(private readonly t: Transport) {}

  dir(p: string) { return this.dirs.get(p); }
  file(p: string) { return this.files.get(p); }
  pair(a: Source, b: Source) { return this.pairs.get([keyOf(a), keyOf(b)].sort().join("\n")); }

  /** Files of this app that a lost connection left behind. */
  leftovers(): string[] { return [...this.dirs].flatMap(([d, l]) => l.filter((e) => !e.dir && isTemp(e.name)).map((e) => joinSd(d, e.name))); }
  private async list(p: string, deep: boolean): Promise<void> {
    const l = this.dirs.get(p) ?? (await this.t.list(p)).map((e) => ({ name: e.name, dir: e.type === EntryType.Dir, size: e.size }));
    this.dirs.set(p, l);
    if ((this.listed += l.length) > LISTED_MAX) throw new Error("There are too many mod files on the SD card to handle here.");
    if (deep) for (const e of l) if (e.dir) await this.list(joinSd(p, e.name), true);
  }
  async learn(m: Missing): Promise<void> {
    const { dir, file, pair } = m.what;
    // The code will want everything below one game's folder, so fetch that at once.
    if (dir) await this.list(dir, /^\/kaihen\/((mods|contents)\/[^/]+|(exefs|nro)_patches)/i.test(dir) && !/^\/kaihen\/mods\/\.(cache|backup)/i.test(dir));
    if (file) this.files.set(file, await readSmall(this.t, file, READ_MAX));
    if (pair) this.pairs.set(pair.map(keyOf).sort().join("\n"), (await fingerprint(this.t, pair[0])) === (await fingerprint(this.t, pair[1])));
  }
}

class Model {
  readonly ops: Op[] = [];
  readonly log: string[] = [];
  private readonly root: Node = { name: "", dir: true, size: 0, src: null, kids: null };
  private readonly open: Array<{ node: Node; at: number; path: string; write: boolean; fd: number | null } | null> = [];
  constructor(private readonly card: CardView, private readonly input: string | null, private readonly refused: ReadonlySet<string>) {}

  private kids(n: Node, path: string): Map<string, Node> {
    if (n.kids) return n.kids;
    const l = this.card.dir(path);
    if (!l) throw new Missing({ dir: path });
    return (n.kids = new Map(l.filter((e) => !isTemp(e.name)).map((e) => [e.name.toLowerCase(), { name: e.name, dir: e.dir, size: e.size, src: e.dir ? null : { remote: joinSd(path, e.name) }, kids: null }])));
  }
  /** Finds a path. "at" is spelled as on the card. */
  private find(p: string): { node: Node | null; parent: Node; at: string; name: string } | null {
    const parts = p.replace(/^sdmc:\//, "").split("/").filter(Boolean);
    if (!p.startsWith("sdmc:/") || parts.includes("..")) return null;
    let node: Node = this.root, parent = this.root, at = "/";
    for (let i = 0; i < parts.length; i++) {
      if (!node.dir) return null;
      parent = node;
      const k = this.kids(node, at).get(parts[i].toLowerCase());
      if (!k) return i === parts.length - 1 ? { node: null, parent, at: joinSd(at, parts[i]), name: parts[i] } : null;
      node = k;
      at = joinSd(at, k.name);
    }
    return { node, parent, at, name: node.name };
  }
  private local(p: string): string | null { return this.input !== null && p.startsWith("in:/") && !p.split("/").includes("..") ? join(this.input, p.slice(4)) : null; }
  private localStat(l: string) { try { const s = lstatSync(l); return s.isFile() || s.isDirectory() ? s : null; } catch { return null; } }
  private sourceOf(p: string): { src: Source; size: number; at: string } | null {
    const l = this.local(p);
    if (l) { const s = this.localStat(l); return s?.isFile() ? { src: { local: l }, size: s.size, at: l } : null; }
    const f = this.find(p);
    return f?.node && !f.node.dir ? { src: f.node.src!, size: f.node.size, at: f.at } : null;
  }

  stat(p: string): { type: number; size: number } {
    const l = this.local(p);
    if (l) { const s = this.localStat(l); return s ? { type: s.isDirectory() ? 2 : 1, size: s.size } : { type: 0, size: 0 }; }
    const n = this.find(p)?.node;
    return n ? { type: n.dir ? 2 : 1, size: n.size } : { type: 0, size: 0 };
  }
  list(p: string): string[] | null {
    const l = this.local(p);
    if (l) { try { return readdirSync(l).sort(); } catch { return null; } }
    const f = this.find(p);
    return f?.node?.dir ? [...this.kids(f.node, f.at).values()].map((k) => k.name) : null;
  }
  fopen(p: string, mode: string): number {
    if (mode === "r") {
      const s = this.sourceOf(p);
      if (!s) return ENOENT;
      const node: Node = { name: "", dir: false, size: s.size, src: s.src, kids: null };
      if ("remote" in s.src) { const b = this.card.file(s.src.remote); if (!b) { if (s.size > READ_MAX) return EIO; throw new Missing({ file: s.src.remote }); } node.src = { parts: [b], n: 1 }; }
      if ("parts" in node.src!) node.src = { parts: [Buffer.concat(node.src.parts.slice(0, node.src.n))], n: 1 };
      return this.open.push({ node, at: 0, path: p, write: false, fd: "local" in node.src! ? openSync(node.src.local, "r") : null }) - 1;
    }
    const f = this.find(p);
    if (!f || f.node?.dir) return ENOENT;
    let n = f.node;
    if (!n) f.parent.kids!.set(f.name.toLowerCase(), (n = { name: f.name, dir: false, size: 0, src: null, kids: null }));
    if (mode === "a" && n.src && "parts" in n.src) n.src = { parts: n.src.parts.length === n.src.n ? n.src.parts : n.src.parts.slice(0, n.src.n), n: n.src.n };
    else if (mode === "a" && n.src && "remote" in n.src) { const b = this.card.file(n.src.remote); if (!b) throw new Missing({ file: n.src.remote }); n.src = { parts: [b], n: 1 }; }
    else { n.src = { parts: [], n: 0 }; n.size = 0; }
    return this.open.push({ node: n, at: 0, path: f.at, write: true, fd: null }) - 1;
  }
  fread(fd: number, out: Uint8Array): number {
    const f = this.open[fd];
    if (!f || f.write) return EIO;
    const n = f.fd !== null ? readSync(f.fd, out, 0, out.length, f.at) : (f.node.src as { parts: Buffer[] }).parts[0].copy(out, 0, f.at, f.at + out.length);
    f.at += n;
    return n;
  }
  fwrite(fd: number, b: Uint8Array): number {
    const f = this.open[fd];
    if (!f?.write) return EIO;
    const s = f.node.src as { parts: Buffer[]; n: number };
    s.parts.push(Buffer.from(b));
    s.n++;
    f.node.size += b.length;
    return b.length;
  }
  fclose(fd: number): number {
    const f = this.open[fd];
    if (!f) return EIO;
    if (f.fd !== null) closeSync(f.fd);
    if (f.write) { const s = f.node.src as { parts: Buffer[]; n: number }; this.ops.push({ op: "write", path: f.path, parts: s.parts, n: s.n }); }
    this.open[fd] = null;
    return 0;
  }
  closeAll(): void { for (const f of this.open) if (f && f.fd !== null) closeSync(f.fd); }
  remove(p: string): number {
    const f = this.find(p);
    if (!f?.node || f.node.dir) return ENOENT;
    if (this.refused.has(f.at.toLowerCase())) return EIO;
    f.parent.kids!.delete(f.name.toLowerCase());
    this.ops.push({ op: "remove", path: f.at });
    return 0;
  }
  rename(a: string, b: string): number {
    const f = this.find(a), t = this.find(b);
    if (!f?.node || !t || f.node.dir) return ENOENT;
    if (t.node) return EEXIST;
    f.parent.kids!.delete(f.name.toLowerCase());
    t.parent.kids!.set(t.name.toLowerCase(), { ...f.node, name: t.name });
    this.ops.push({ op: "move", from: f.at, path: t.at, size: f.node.size });
    return 0;
  }
  mkdir(p: string): number {
    const f = this.find(p);
    if (!f) return ENOENT;
    if (f.node) return EEXIST;
    f.parent.kids!.set(f.name.toLowerCase(), { name: f.name, dir: true, size: 0, src: null, kids: new Map() });
    this.ops.push({ op: "mkdir", path: f.at });
    return 0;
  }
  rmdir(p: string): number {
    const f = this.find(p);
    if (!f?.node?.dir) return ENOENT;
    if (this.kids(f.node, f.at).size) return EEXIST;
    f.parent.kids!.delete(f.name.toLowerCase());
    this.ops.push({ op: "rmdir", path: f.at });
    return 0;
  }
  copy(a: string, b: string): number {
    const s = this.sourceOf(a), t = this.find(b);
    if (!s || !t || t.node?.dir) return ENOENT;
    const over = !!t.node;
    t.parent.kids!.set(t.name.toLowerCase(), { name: t.name, dir: false, size: s.size, src: s.src, kids: null });
    this.ops.push("local" in s.src ? { op: "put", path: t.at, local: s.src.local, size: s.size, over } : "parts" in s.src ? { op: "write", path: t.at, parts: s.src.parts, n: s.src.n } : { op: "copy", from: s.at, path: t.at, size: s.size, over });
    return 0;
  }
  equal(a: string, b: string): number {
    const x = this.sourceOf(a), y = this.sourceOf(b);
    if (!x || !y || x.size !== y.size) return 0;
    if (x.src === y.src || (keyOf(x.src) && keyOf(x.src) === keyOf(y.src))) return 1;
    const bytes = (s: Source): Buffer | null => ("parts" in s ? Buffer.concat(s.parts.slice(0, s.n)) : null);
    const p = bytes(x.src), q = bytes(y.src);
    if (p && q) return p.equals(q) ? 1 : 0;
    if (p || q) return 0; // text written in this run against a file: the code never asks this
    const known = this.card.pair(x.src, y.src);
    if (known === undefined) throw new Missing({ pair: [x.src, y.src] });
    return known ? 1 : 0;
  }
}

export interface Exports { memory: WebAssembly.Memory; alloc(n: number): number; out(): number; out_len(): number }
export type Arg = string | number;

/** Runs one exported function. It starts again each time the model had to learn something. */
export async function runOnCard<T>(module: WebAssembly.Module, card: CardView, fn: string, args: Arg[], opts: { input?: string; refused?: ReadonlySet<string>; signal?: AbortSignal } = {}): Promise<PlanResult<T>> {
  for (let round = 0; round < 20_000; round++) {
    if (opts.signal?.aborted) throw new AbortedError();
    const m = new Model(card, opts.input ?? null, opts.refused ?? new Set());
    let e!: Exports;
    const mem = (): Uint8Array => new Uint8Array(e.memory.buffer);
    const text = (p: number): string => { const b = mem(); return Buffer.from(b.buffer, p, b.indexOf(0, p) - p).toString("utf8"); };
    const sd = {
      stat: (p: number, size: number) => { const s = m.stat(text(p)); new DataView(e.memory.buffer).setBigInt64(size, BigInt(s.size), true); return s.type; },
      list: (p: number, out: number, cap: number) => { const l = m.list(text(p)); if (!l) return ENOENT; const b = Buffer.from(l.map((n) => n + "\0").join("") + "\0"); if (cap) mem().set(b.subarray(0, cap), out); return b.length; },
      open: (p: number, mode: number) => m.fopen(text(p), String.fromCharCode(mode)),
      read: (fd: number, p: number, n: number) => m.fread(fd, mem().subarray(p, p + n)),
      write: (fd: number, p: number, n: number) => m.fwrite(fd, mem().subarray(p, p + n)),
      close: (fd: number) => m.fclose(fd),
      remove: (p: number) => m.remove(text(p)),
      rename: (a: number, b: number) => m.rename(text(a), text(b)),
      mkdir: (p: number) => m.mkdir(text(p)),
      rmdir: (p: number) => m.rmdir(text(p)),
      copy: (a: number, b: number) => m.copy(text(a), text(b)),
      equal: (a: number, b: number) => m.equal(text(a), text(b)),
      log: (p: number) => { m.log.push(text(p)); },
      now: () => Math.floor(Date.now() / 1000),
    };
    e = new WebAssembly.Instance(module, { sd }).exports as unknown as Exports;
    try {
      const ptrs = args.map((a) => { if (typeof a === "number") return a; const b = Buffer.from(a + "\0"); const p = e.alloc(b.length); mem().set(b, p); return p; });
      (e as unknown as Record<string, (...a: number[]) => void>)[fn](...ptrs);
      return { answer: JSON.parse(Buffer.from(e.memory.buffer, e.out(), e.out_len()).toString("utf8")) as T, ops: tidy(m.ops), log: m.log };
    } catch (x) { if (!(x instanceof Missing)) throw x; await card.learn(x); } finally { m.closeAll(); }
  }
  throw new Error("The mod files on the SD card kept changing.");
}

/** "write x.tmp, remove x, move x.tmp to x" is what writeSmall() does anyway. */
export function tidy(ops: Op[]): Op[] {
  const a: Op[] = [];
  for (const o of ops) {
    if (o.op === "move") {
      const gone = a.at(-1)?.op === "remove" && a.at(-1)!.path === o.path, w = a.at(gone ? -2 : -1);
      if (w?.op === "write" && w.path === o.from) { a.length -= gone ? 2 : 1; a.push({ ...w, path: o.path }); continue; }
    }
    a.push(o);
  }
  return groupJournal(a);
}
/**
 * KaiMods notes each step of turning a mod on in a journal before it takes it: B for an old file
 * that moves aside, C for a new copy. Over a network that is two transfers for each file. Its way
 * back handles any order in which a note comes before its step, with one limit: a C removes the
 * file at that place, so it must not be noted while the old file is still there. So: note all B,
 * move, note all C, copy. Copies over a file that stays in place keep a note each, at the end.
 */
function groupJournal(ops: Op[]): Op[] {
  const first = ops.findIndex((o) => o.op === "write" && o.path.endsWith(".journal"));
  if (first < 0) return ops;
  const journal = ops[first].path, end = ops.findIndex((o, i) => i > first && o.op === "remove" && o.path === journal);
  let last = first;
  for (let i = first; i < (end < 0 ? ops.length : end); i++) if (ops[i].op === "write" && ops[i].path === journal) last = i;
  while (ops[last + 1]?.op === "mkdir") last++;
  if (["put", "copy", "move"].includes(ops[last + 1]?.op)) last++;
  if (ops[last]?.op === "move" && ["put", "copy"].includes(ops[last + 1]?.op)) last++;
  const part = ops.slice(first, last + 1), moves: Op[] = [], fresh: Op[] = [], over: Op[] = [], dirs: Op[] = [];
  for (const o of part) {
    if (o.op === "mkdir") dirs.push(o);
    else if (o.op === "move") moves.push(o);
    else if (o.op === "put" || o.op === "copy") (o.over ? over : fresh).push(o);
    else if (o.op !== "write" || o.path !== journal) return ops; // not the shape that this knows
  }
  const text = [...part].reverse().find((o) => o.op === "write") as Extract<Op, { op: "write" }>;
  const lines = Buffer.concat(text.parts.slice(0, text.n)).toString("utf8").split("\n").filter(Boolean);
  const note = (kind: string, list: Op[]): string[] => list.map((o) => { const want = (o.op === "move" ? o.from : o.path).toLowerCase(), l = lines.find((x) => x[0] === kind && ("/" + x.slice(2)).toLowerCase() === want); if (!l) throw new Error("the journal misses a step"); return l; });
  let so: string[];
  try { so = note("B", moves); note("C", [...fresh, ...over]); } catch { return ops; }
  const write = (): Op => ({ op: "write", path: journal, parts: [Buffer.from(so.map((l) => l + "\n").join(""))], n: 1 });
  const out = [...ops.slice(0, first), ...dirs];
  if (moves.length) out.push(write(), ...moves);
  if (fresh.length) { so = [...so, ...note("C", fresh)]; out.push(write(), ...fresh); }
  for (const o of over) { so = [...so, ...note("C", [o])]; out.push(write(), o); }
  return [...out, ...ops.slice(last + 1)];
}

export const bytesOf = (ops: Op[], t: Transport): number => ops.reduce((n, o) => n + (o.op === "put" ? o.size : o.op === "copy" && !t.caps.copy ? 2 * o.size : 0), 0);
/** Space that the steps need on the card. */
export const growthOf = (ops: Op[]): number => ops.reduce((n, o) => n + (o.op === "put" || o.op === "copy" ? o.size : 0), 0);

export class ReplayError extends Error {
  override name = "ReplayError";
  constructor(message: string, readonly step: Op, options?: ErrorOptions) { super(message, options); }
}
export async function replay(t: Transport, ops: Op[], opts: { allowed: RegExp; readBack: boolean; temp: string; signal?: AbortSignal; onProgress?: (done: number, total: number, path: string) => void }): Promise<void> {
  for (const o of ops) for (const p of "from" in o ? [o.from, o.path] : [o.path]) if (!opts.allowed.test(p) || p.split("/").includes("..")) throw new Error(`refused to change ${p}`);
  const total = bytesOf(ops, t);
  let done = 0, dir: string | null = null;
  const say = (p: string, extra = 0): void => opts.onProgress?.(done + extra, total, p);
  try {
    for (const o of ops) {
      if (opts.signal?.aborted) throw new AbortedError();
      say(o.path);
      try {
        if (o.op === "mkdir") await t.mkdir(o.path);
        else if (o.op === "rmdir" || o.op === "remove") await t.del(o.path);
        else if (o.op === "write") await writeSmall(t, o.path, Buffer.concat(o.parts.slice(0, o.n)));
        else if (o.op === "move") { await t.mkdir(dirnameSd(o.path)); await t.rename(o.from, o.path); }
        else if (o.op === "put") { await uploadFile(t, o.local, o.path, { signal: opts.signal, readBack: opts.readBack, onProgress: (n) => say(o.path, n) }); done += o.size; }
        else if (t.caps.copy) {
          const tmp = o.path + ".nx2up";
          if ((await t.stat(tmp)).type === EntryType.File) await t.del(tmp);
          await t.copy(o.from, tmp);
          if ((await fingerprint(t, { remote: o.from })) !== (await fingerprint(t, { remote: tmp }))) throw new Error("the copy differs");
          await swapIn(t, tmp, o.path);
        } else {
          dir ??= await mkdtemp(opts.temp);
          const l = join(dir, "file");
          await downloadFile(t, o.from, l, { signal: opts.signal, onProgress: (n) => say(o.path, n) });
          done += o.size;
          await uploadFile(t, l, o.path, { signal: opts.signal, readBack: opts.readBack, onProgress: (n) => say(o.path, n) });
          done += o.size;
          await rm(l, { force: true });
        }
      } catch (e) { if (e instanceof AbortedError || opts.signal?.aborted) throw new AbortedError(); throw new ReplayError(`${o.path}: ${(e as Error).message}`, o, { cause: e }); }
    }
  } finally { if (dir) await rm(dir, { recursive: true, force: true }); }
}
