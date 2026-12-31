// The kaiHEN installation on the SD card: which build it is, and replacing it with another one.
// Builds are told apart by the checksums of their files, because forks reuse version numbers.
// Only the files that a release puts on the SD card are touched. An update is staged and checked
// on the card first, and then renamed into place, so the working files stay until the end.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { AbortedError, dirnameSd, EntryType, Transport } from "../transport/types.js";
import { downloadFile, readSmall, safeLocalName, uploadFile, writeSmall } from "./files.js";
import type { GitHub } from "./github.js";
import { isSwitch2Nro, readNro } from "./library.js";
import { log } from "./log.js";
import { assertCompleteNso, carryStarts } from "./plugins.js";
import { JsonStore } from "./store.js";
import { unzip } from "./unzip.js";

const HOUR = 3_600_000;
const FORKS = ["SeanHeuc/kaihen", "ouncebrew/kaihen"];
const RECORD = "/switch/nx2upload/data/kaihen.json";
const STAGE = "/switch/nx2upload/data/kaihen-update";
const JOURNAL = `${STAGE}/journal.json`;
const MENU = "/hbmenu.nro";
const BOOT = ["/kaihen/bin/bootstrap.bin", "/kaihen/bootstrap.bin"]; // the entry points try them in this order
const HEN = "/kaihen/bin/hen/main";
/** Which build this is, for Companion, which cannot tell the forks apart. */
const NOW = "/switch/nx2upload/data/kaihen-now.json";
const CORE = [HEN, "/kaihen/bin/ro/main", "/kaihen/bin/game/main"];
/** Everything that a release may write. Settings, plugins and mods are not in it. */
const OURS = /^\/(kaihen\/(bin|lib)\/[^/]+(\/[^/]+)*|kaihen\/(system\.json|bootstrap\.bin)|hbmenu\.nro|switch\/(ounceshell\/)?ounceshell\.nro)$/;
const allowed = (p: string): boolean => OURS.test(p) && !p.split("/").some((x) => x === "." || x === "..");
/** Libraries first, the parts that start kaiHEN last. */
const rank = (p: string): number => (BOOT.includes(p) ? 3 : p === HEN ? 2 : p.startsWith("/kaihen/bin/") ? 1 : 0);

export interface Build { id: string; repo: string; tag: string; file: string; url: string; size: number; sha256: string | null; published: number; notes: string }
/** By place on the SD card. from = the name inside the archive. */
type Files = Record<string, [crc: number, size: number, from: string]>;
export interface Fork { repo: string; builtin: boolean; error: string | null; checkedAt: number | null; builds: Build[] }
export interface KaihenBackup { id: string; at: number; label: string; files: number; bytes: number }
export interface KaihenState {
  present: boolean;
  /** exact: every program file is the build's. partial: only some are. */
  match: "exact" | "partial" | "none"; build: Build | null; matched: [number, number];
  /** Other forks that published the same files. */ alsoIn: string[];
  /** What kaihen/system.json says, which only covers the libraries. */ version: string | null; libs: Array<{ name: string; version: string }>;
  installedAt: number | null; dateFrom: "nx2upload" | "card" | "seen"; missing: string[];
  menu: { title: string; version: string; own: boolean } | null;
  forks: Fork[]; backups: KaihenBackup[]; unfinished: string | null;
}
export interface Plan { build: Build; files: number; bytes: number; older: boolean; otherFork: boolean; looseLayout: boolean; menuDiffers: boolean; menuTitle: string }
export interface KaihenJob { phase: "downloading" | "backing up" | "sending" | "replacing"; done: number; total: number; label: string }
interface Rec { version: 1; id: string | null; repo: string; tag: string; sha256: string | null; installedAt: number; hen: number }
interface Journal { version: 1; label: string; targets: string[]; rec: Omit<Rec, "hen"> }
interface Saved { version: 1; at: number; label: string; id: string | null; repo: string; tag: string; files: string[] }
interface Cache { custom: string[]; releases: Record<string, { at: number; builds: Build[] }>; index: Record<string, Files>; seen: Record<string, { hen: number; at: number }> }

const sha = async (f: string): Promise<string> => { const h = createHash("sha256"); for await (const c of createReadStream(f)) h.update(c as Buffer); return h.digest("hex"); };

/** Reads the list of files, with their CRC-32, from the end of a zip archive. */
export function zipIndex(tail: Buffer, size: number): Files {
  let e = tail.length - 22;
  while (e >= 0 && tail.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip archive");
  const count = tail.readUInt16LE(e + 10);
  let p = tail.readUInt32LE(e + 16) - (size - tail.length);
  const all = new Map<string, [number, number]>();
  for (let i = 0; i < count; i++) {
    if (p < 0 || p + 46 > e || tail.readUInt32LE(p) !== 0x02014b50) throw new Error("the archive's file list is damaged");
    const n = tail.readUInt16LE(p + 28), name = tail.toString("utf8", p + 46, p + 46 + n);
    if (!name.endsWith("/")) all.set(name, [tail.readUInt32LE(p + 16), tail.readUInt32LE(p + 24)]);
    p += 46 + n + tail.readUInt16LE(p + 30) + tail.readUInt16LE(p + 32);
  }
  return place(all);
}
/** Releases differ in layout. The SD card's root is the folder that holds kaihen/bin/hen/main. */
function place(all: Map<string, [number, number]>): Files {
  const hen = [...all.keys()].find((n) => n === "kaihen/bin/hen/main" || n.endsWith("/kaihen/bin/hen/main"));
  const out: Files = {};
  if (!hen) return out;
  const root = hen.slice(0, -HEN.length + 1);
  for (const [name, x] of all) if (name.startsWith(root) && allowed("/" + name.slice(root.length))) out["/" + name.slice(root.length)] = [...x, name];
  // Official releases keep the bootstrap outside the folder to copy, for entry points on a
  // computer. Civ-Autoloader reads it from the card, at this place.
  const extra = [root + "bootstrap.bin", root.replace(/sdcard\/$/, "") + "bootstrap.bin"].find((n) => all.has(n));
  if (!BOOT.some((p) => out[p]) && extra) out[BOOT[1]] = [...all.get(extra)!, extra];
  return out;
}

export class Kaihen {
  job: KaihenJob | null = null;
  private readonly store: JsonStore<Cache>;
  private readonly cache: Cache;
  private readonly errors: Record<string, string> = {};
  private abort: AbortController | null = null;
  constructor(private readonly d: { dataDir: string; backupDir(): string; github: GitHub; fetch?: typeof fetch; changed(): void }) {
    this.store = new JsonStore<Cache>(d.dataDir, "kaihen.json", { custom: [], releases: {}, index: {}, seen: {} });
    this.cache = this.store.load();
  }

  // ---------------------------------------------------------------- releases

  private get repos(): string[] { return [...FORKS, ...this.cache.custom]; }
  private async refresh(force: boolean): Promise<void> {
    await Promise.all(this.repos.map(async (repo) => {
      if (!force && Date.now() - (this.cache.releases[repo]?.at ?? 0) < HOUR) return;
      try { this.cache.releases[repo] = { at: Date.now(), builds: await this.read(repo) }; delete this.errors[repo]; } catch (e) { this.errors[repo] = (e as Error).message; }
    }));
    this.store.save(this.cache);
  }
  private async read(repo: string): Promise<Build[]> {
    const list = (await this.d.github.api(`repos/${repo}/releases?per_page=30`)) as Array<Record<string, unknown>>;
    return list.filter((r) => !r.draft).flatMap((r) => {
      const tag = String(r.tag_name);
      return ((r.assets as Array<Record<string, unknown>> | undefined) ?? []).filter((a) => /^kaihen.*\.zip$/i.test(String(a.name)))
        .sort((a, b) => Number(String(b.name).includes(tag)) - Number(String(a.name).includes(tag)))
        .map((a) => ({ id: `${repo}/${tag}/${String(a.name)}`, repo, tag, file: String(a.name), url: String(a.browser_download_url), size: Number(a.size) || 0, sha256: /^sha256:([0-9a-f]{64})$/.exec(String(a.digest))?.[1] ?? null, published: Date.parse(String(r.published_at)) || 0, notes: String(r.body ?? "").slice(0, 20_000) }));
    }).sort((a, b) => b.published - a.published);
  }
  async addFork(text: string): Promise<void> {
    const m = /^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git|\/.*)?$/.exec(text.trim());
    if (!m) throw new Error("Enter a GitHub project as owner/name.");
    if (this.repos.some((r) => r.toLowerCase() === m[1].toLowerCase())) throw new Error("That fork is already in the list.");
    const builds = await this.read(m[1]);
    if (!builds.length) throw new Error("That project has no kaiHEN release to install.");
    this.cache.custom.push(m[1]);
    this.cache.releases[m[1]] = { at: Date.now(), builds };
    this.store.save(this.cache);
  }
  removeFork(repo: string): void { this.cache.custom = this.cache.custom.filter((r) => r !== repo); delete this.cache.releases[repo]; this.store.save(this.cache); }
  /** Two forks sometimes publish the very same archive. The first to publish it counts. */
  private builds(): Build[] {
    const all = this.repos.flatMap((r) => this.cache.releases[r]?.builds ?? []);
    return all.filter((b) => !b.sha256 || !all.some((o) => o !== b && o.sha256 === b.sha256 && o.published < b.published));
  }
  private build(id: string): Build { const b = this.repos.flatMap((r) => this.cache.releases[r]?.builds ?? []).find((x) => x.id === id); if (!b) throw new Error("That release is not in the list any more."); return b; }

  /** The files of a build. Reads only the end of the archive, a few kilobytes. */
  private async index(b: Build): Promise<Files> {
    const key = b.sha256 ?? b.url;
    if (this.cache.index[key]) return this.cache.index[key];
    const from = Math.max(0, b.size - 65536);
    const r = await (this.d.fetch ?? fetch)(b.url, { headers: { "user-agent": "nx2upload", range: `bytes=${from}-${b.size - 1}` }, signal: AbortSignal.timeout(20_000) });
    if (r.status !== 206) { await r.body?.cancel(); throw new Error(`the server answered ${r.status}`); }
    return (this.cache.index[key] = zipIndex(Buffer.from(await r.arrayBuffer()), b.size));
  }

  // ---------------------------------------------------------------- what is installed

  private async crc(t: Transport, path: string): Promise<number | null> {
    const s = await t.stat(path);
    if (s.type !== EntryType.File) return null;
    return t.caps.hash ? (await t.hash(path)).crc32 : crc32(await t.readRange(path, 0, s.size));
  }
  private async record(t: Transport): Promise<Rec | null> {
    if ((await t.stat(RECORD)).type !== EntryType.File) return null;
    try { const r = JSON.parse((await readSmall(t, RECORD, 65536)).toString("utf8")) as Rec; return r.version === 1 && Number.isFinite(r.installedAt) ? r : null; } catch { return null; }
  }
  private async identify(t: Transport, rec: Rec | null, version: string | null): Promise<Pick<KaihenState, "match" | "build" | "matched" | "alsoIn"> & { hen: number | null }> {
    const have = new Map<string, number | null>();
    for (const p of [...CORE, ...BOOT]) have.set(p, await this.crc(t, p));
    const boot = have.get(BOOT[0]) ?? have.get(BOOT[1]) ?? null;
    const score = (f: Files): [number, number] => {
      const want = [...CORE.filter((p) => f[p]).map((p) => f[p][0] === have.get(p)), (f[BOOT[0]] ?? f[BOOT[1]])?.[0] === boot];
      return [want.filter(Boolean).length, want.length];
    };
    const near = (b: Build): number => (b.id === rec?.id ? 2 : 0) + (b.tag === version ? 1 : 0);
    const list = this.builds().sort((a, b) => near(b) - near(a) || b.published - a.published);
    let best: { b: Build; m: [number, number] } | null = null;
    const exact: Build[] = [];
    // The likely ones first. Without a match there, all of them.
    for (let i = 0; i < list.length && !exact.length; ) {
      const n = near(list[i]) ? list.filter((b) => near(b)).length - i : 4;
      const part = list.slice(i, i + n);
      i += n;
      const files = await Promise.all(part.map((b) => this.index(b).catch(() => null)));
      part.forEach((b, k) => {
        if (!files[k]?.[HEN]) return;
        const m = score(files[k]);
        if (m[0] === m[1]) exact.push(b);
        else if (m[0] && m[0] > (best?.m[0] ?? 0)) best = { b, m };
      });
    }
    this.store.save(this.cache);
    const hen = have.get(HEN) ?? null;
    if (exact.length) return { match: "exact", build: exact[0], matched: [4, 4], alsoIn: [...new Set(exact.slice(1).map((b) => b.repo).filter((r) => r !== exact[0].repo))], hen };
    const b = best as { b: Build; m: [number, number] } | null;
    return { match: b ? "partial" : "none", build: b?.b ?? null, matched: b?.m ?? [0, 4], alsoIn: [], hen };
  }
  private async menu(t: Transport): Promise<KaihenState["menu"]> {
    const s = await t.stat(MENU);
    if (s.type !== EntryType.File) return null;
    const crc = await this.crc(t, MENU);
    const own = Object.values(this.cache.index).some((f) => f[MENU]?.[0] === crc);
    const m = await readNro(t, MENU, s.size).catch(() => null);
    return { title: m?.title || "an unknown menu", version: m?.version ?? "", own };
  }

  async state(t: Transport, host: string, force: boolean): Promise<KaihenState> {
    await this.refresh(force);
    const sys = await readSmall(t, "/kaihen/system.json", 65536).then((b) => JSON.parse(b.toString("utf8")) as { version?: unknown; components?: Array<{ name?: unknown; version?: unknown }> }, () => null).catch(() => null);
    const version = typeof sys?.version === "string" ? sys.version.slice(0, 60) : null;
    const rec = await this.record(t);
    const { hen, ...id } = await this.identify(t, rec, version);
    if (hen !== null) await this.tellCompanion(t, id.match === "exact" ? id.build : null, hen).catch(() => {});
    const missing: string[] = [];
    for (const p of [MENU, ...CORE]) if ((await t.stat(p)).type !== EntryType.File) missing.push(p);
    if (!(await this.bootAt(t))) missing.push(BOOT[0]);
    let installedAt: number | null = null, dateFrom: KaihenState["dateFrom"] = "seen";
    if (hen !== null) {
      const seen = this.cache.seen[host];
      if (seen?.hen !== hen) { this.cache.seen[host] = { hen, at: Date.now() }; this.store.save(this.cache); }
      if (rec?.hen === hen) { installedAt = rec.installedAt; dateFrom = "nx2upload"; } else {
        const at = (await t.created?.(HEN)) ?? null;
        installedAt = at ?? this.cache.seen[host].at;
        if (at) dateFrom = "card";
      }
    }
    return {
      present: hen !== null, ...id, version, installedAt, dateFrom, missing, menu: await this.menu(t),
      libs: Array.isArray(sys?.components) ? sys.components.slice(0, 20).map((c) => ({ name: String(c.name).slice(0, 40), version: String(c.version).slice(0, 40) })) : [],
      forks: this.repos.map((repo) => ({ repo, builtin: FORKS.includes(repo), error: this.errors[repo] ?? null, checkedAt: this.cache.releases[repo]?.at ?? null, builds: this.cache.releases[repo]?.builds ?? [] })),
      backups: await this.backups(), unfinished: (await this.journal(t))?.label ?? null,
    };
  }
  private async tellCompanion(t: Transport, b: Build | null, hen: number): Promise<void> {
    if ((await t.stat("/switch/nx2upload/data")).type !== EntryType.Dir) return;
    const newest = b && this.cache.releases[b.repo]?.builds.find((x) => x.published > b.published && x.tag !== b.tag);
    const day = (n: number): string => (n ? new Date(n).toISOString().replace(".000Z", "Z") : "");
    const text = JSON.stringify({ version: 1, hen, repo: b?.repo ?? "", tag: b?.tag ?? "", published: day(b?.published ?? 0), newest: newest?.tag ?? "" });
    const was = (await t.stat(NOW)).type === EntryType.File ? (await readSmall(t, NOW, 4096)).toString("utf8") : "";
    if (was !== text) await writeSmall(t, NOW, Buffer.from(text));
  }
  private async bootAt(t: Transport): Promise<string | null> { for (const p of BOOT) if ((await t.stat(p)).type === EntryType.File) return p; return null; }

  // ---------------------------------------------------------------- replacing it

  /** What an install would mean, for the question that comes before it. */
  async plan(t: Transport, id: string, current: Build | null): Promise<Plan> {
    const b = this.build(id), f = await this.index(b), menu = await this.menu(t);
    if (!f[HEN] || !BOOT.some((p) => f[p])) throw new Error("This release is too old to install from here. Its files are arranged in another way.");
    return {
      build: b, files: Object.keys(f).length, bytes: Object.values(f).reduce((n, x) => n + x[1], 0),
      older: !!current && b.published < current.published, otherFork: !!current && current.repo !== b.repo,
      looseLayout: !f[BOOT[0]], // the releases before plugin folders kept the bootstrap elsewhere
      menuDiffers: !!menu && !menu.own, menuTitle: menu ? `${menu.title} ${menu.version}`.trim() : "",
    };
  }
  cancel(): void { this.abort?.abort(); }

  private async exclusive<T>(f: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.abort) throw new Error("Another kaiHEN change is running.");
    const a = (this.abort = new AbortController());
    const dir = join(this.d.dataDir, "kaihen-stage");
    try { return await f(a.signal); } catch (e) { if (a.signal.aborted) throw new AbortedError(); throw e; } finally { this.abort = null; this.job = null; await rm(dir, { recursive: true, force: true }).catch(() => {}); this.d.changed(); }
  }
  private shown = 0;
  private step(phase: KaihenJob["phase"], label: string, done: number, total: number): void {
    const fresh = this.job?.phase !== phase;
    this.job = { phase, label, done, total };
    if (fresh || Date.now() - this.shown > 200) { this.shown = Date.now(); this.d.changed(); }
  }

  install(t: Transport, id: string, withMenu: boolean, current: string): Promise<void> {
    return this.exclusive(async (signal) => {
      const b = this.build(id), label = `${b.tag} from ${b.repo}`;
      if (!b.sha256) throw new Error("GitHub gives no checksum for this release, so it cannot be checked.");
      const dir = join(this.d.dataDir, "kaihen-stage", randomUUID());
      await mkdir(dir, { recursive: true });
      const zip = join(dir, "release.zip");
      await this.fetchTo(b, zip, label, signal);
      const names = new Map(Object.entries(await this.index(b)).map(([to, x]) => [x[2], to.slice(1)]));
      const list = await unzip(zip, join(dir, "files"), (n) => names.get(n) ?? null, signal);
      const files = new Map(list.map((f) => ["/" + f.rel, f.local]));
      if ((await t.stat(MENU)).type === EntryType.File && !withMenu) files.delete(MENU);
      await this.apply(t, files, label, { id: b.id, repo: b.repo, tag: b.tag, sha256: b.sha256 }, current, signal);
    });
  }
  restore(t: Transport, id: string, current: string): Promise<void> {
    return this.exclusive(async (signal) => {
      const dir = join(this.backupRoot, safeLocalName(id)), m = await this.saved(dir);
      if (!m) throw new Error("not a kaiHEN backup made by this app");
      await this.apply(t, new Map(m.files.map((p) => [p, join(dir, "sd", ...p.slice(1).split("/"))])), `backup of ${m.label}`, { id: m.id, repo: m.repo, tag: m.tag, sha256: null }, current, signal);
    });
  }

  private async fetchTo(b: Build, file: string, label: string, signal: AbortSignal): Promise<void> {
    const stall = new AbortController();
    const arm = (): NodeJS.Timeout => setTimeout(() => stall.abort(), 30_000);
    let timer = arm(), n = 0;
    const h = createHash("sha256"), f = await open(file, "wx");
    try {
      const r = await (this.d.fetch ?? fetch)(b.url, { headers: { "user-agent": "nx2upload" }, signal: AbortSignal.any([signal, stall.signal]) });
      if (!r.ok || !r.body) throw new Error(`GitHub answered ${r.status}`);
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = arm();
        n += c.length;
        if (n > b.size) throw new Error("the download is larger than the release");
        h.update(c);
        await f.writeFile(c);
        this.step("downloading", label, n, b.size);
      }
    } catch (e) { if (stall.signal.aborted) throw new Error("the download stopped"); throw e; } finally { clearTimeout(timer); await f.close(); }
    if (h.digest("hex") !== b.sha256) throw new Error("The download does not match the checksum on GitHub. Nothing was changed.");
  }

  /** Checks the files, backs up the ones they replace, sends them beside, and swaps them in. */
  private async apply(t: Transport, files: Map<string, string>, label: string, to: Pick<Rec, "id" | "repo" | "tag" | "sha256">, current: string, signal: AbortSignal): Promise<void> {
    if (await this.journal(t)) throw new Error("An earlier update is not finished. Finish it first.");
    for (const p of files.keys()) if (!allowed(p)) throw new Error(`unexpected file: ${p}`);
    const boot = files.get(BOOT[0]) ?? files.get(BOOT[1]);
    // Both places are tried, so a file left from another version must not win over the new one.
    if (boot) for (const p of BOOT) if (!files.has(p) && (await t.stat(p)).type === EntryType.File) files.set(p, boot);
    const whole = CORE.every((p) => files.has(p)) && !!boot;
    if (!whole) throw new Error("These files are not a complete kaiHEN.");
    for (const p of CORE) { try { assertCompleteNso(await readFile(files.get(p)!)); } catch (e) { throw new Error(`${p}: ${(e as Error).message}`); } }
    if (files.has(MENU) && !isSwitch2Nro((await readFile(files.get(MENU)!)).subarray(0, 0x400))) throw new Error("The menu in this release is not a Switch 2 program.");
    if (!files.has(MENU) && (await t.stat(MENU)).type !== EntryType.File) throw new Error("The SD card has no hbmenu.nro, and these files do not bring one.");

    // Backup, and at the same time the comparison: files that are the same stay as they are.
    const id = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    let dir = join(this.backupRoot, id);
    for (let n = 2; await stat(dir).then(() => true, () => false); n++) dir = join(this.backupRoot, `${id}-${n}`); // never into another backup
    const rec = await this.record(t), cur = current || "unknown build";
    const m: Saved = { version: 1, at: Date.now(), label: cur, id: null, repo: "", tag: "", files: [] };
    const known = this.repos.flatMap((r) => this.cache.releases[r]?.builds ?? []).find((b) => `${b.tag} from ${b.repo}` === cur);
    Object.assign(m, known ? { id: known.id, repo: known.repo, tag: known.tag } : rec ? { repo: rec.repo, tag: rec.tag } : {});
    const targets: string[] = [];
    let i = 0;
    for (const [p, local] of files) {
      signal.throwIfAborted();
      this.step("backing up", p, i++, files.size);
      if ((await t.stat(p)).type === EntryType.File) {
        const copy = join(dir, "sd", ...p.slice(1).split("/"));
        await downloadFile(t, p, copy, { signal });
        m.files.push(p);
        if ((await sha(copy)) === (await sha(local))) continue;
      }
      targets.push(p);
    }
    if (m.files.length) await writeFile(join(dir, "manifest.json"), JSON.stringify(m, null, 2));
    const now = { version: 1 as const, ...to, installedAt: Date.now() };
    if (!targets.length) { await this.write(t, now); return; }

    const sizes = new Map<string, number>();
    for (const p of targets) sizes.set(p, (await stat(files.get(p)!)).size);
    const total = [...sizes.values()].reduce((a, b) => a + b, 0), free = (await t.info()).freeBytes;
    if (free && free < total + 16e6) throw new Error("The SD card does not have enough free space.");
    if ((await t.stat(STAGE)).type === EntryType.Dir) await t.del(STAGE, true); // sent, but never put in place
    let sent = 0;
    try {
      for (const p of targets) {
        await uploadFile(t, files.get(p)!, STAGE + p, { signal, onProgress: (n) => this.step("sending", p, sent + n, total) });
        sent += sizes.get(p)!;
      }
    } catch (e) { await t.del(STAGE, true).catch(() => {}); throw e; }
    signal.throwIfAborted();
    const lost = await carryStarts(t); // 1.0.0 and the builds before it keep this in different places
    if (lost.length) log("the start setting of some plugins was not noted", { lost });
    targets.sort((a, b) => rank(a) - rank(b));
    const j: Journal = { version: 1, label, targets, rec: now };
    await writeSmall(t, JOURNAL, Buffer.from(JSON.stringify(j)));
    await this.swap(t, j, true);
  }

  private async journal(t: Transport): Promise<Journal | null> {
    if ((await t.stat(JOURNAL)).type !== EntryType.File) return null;
    const j = JSON.parse((await readSmall(t, JOURNAL, 65536)).toString("utf8")) as Journal;
    if (j.version !== 1 || !Array.isArray(j.targets) || !j.targets.every((p) => typeof p === "string" && allowed(p))) throw new Error(`${JOURNAL} is not readable`);
    return j;
  }
  /** Continues a swap that a lost connection cut short. */
  finish(t: Transport): Promise<void> {
    return this.exclusive(async () => { const j = await this.journal(t); if (j) await this.swap(t, j, false); });
  }
  /** Renames only. The replaced files wait as .nx2old until every new one is in place. */
  private async swap(t: Transport, j: Journal, undo: boolean): Promise<void> {
    const is = async (p: string): Promise<boolean> => (await t.stat(p)).type === EntryType.File;
    const done: string[] = [];
    try {
      for (const p of j.targets) {
        this.step("replacing", p, done.length, j.targets.length);
        const from = STAGE + p, old = p + ".nx2old";
        if (await is(from)) {
          if (await is(p)) { if (await is(old)) await t.del(old); await t.rename(p, old); }
          done.push(p);
          if (dirnameSd(p) !== "/") await t.mkdir(dirnameSd(p));
          await t.rename(from, p);
        } else if (!(await is(p))) throw new Error(`${p} is missing. Restore the backup instead.`);
      }
      await this.write(t, j.rec);
    } catch (e) {
      if (!undo || !t.alive) throw new Error(`The update stopped while files were being replaced: ${(e as Error).message}. Do not restart the console. Connect again and finish it here.`);
      for (const p of done.reverse()) {
        if (!(await is(STAGE + p)) && (await is(p))) await t.rename(p, STAGE + p);
        if (await is(p + ".nx2old")) await t.rename(p + ".nx2old", p);
      }
      await t.del(STAGE, true);
      throw new Error(`Nothing was changed: ${(e as Error).message}`);
    }
    // The journal goes first: from here on the new files are complete.
    await t.del(JOURNAL);
    for (const p of j.targets) if (await is(p + ".nx2old").catch(() => false)) await t.del(p + ".nx2old").catch(() => {});
    await t.del(STAGE, true).catch(() => {});
  }
  private async write(t: Transport, r: Omit<Rec, "hen">): Promise<void> { await writeSmall(t, RECORD, Buffer.from(JSON.stringify({ ...r, hen: await this.crc(t, HEN) }, null, 1))); }

  // ---------------------------------------------------------------- backups on this computer

  private get backupRoot(): string { return join(this.d.backupDir(), "kaiHEN"); }
  private async saved(dir: string): Promise<Saved | null> {
    try { const m = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as Saved; return m.version === 1 && Array.isArray(m.files) && m.files.every(allowed) ? m : null; } catch { return null; }
  }
  private async backups(): Promise<KaihenBackup[]> {
    const out: KaihenBackup[] = [];
    for (const n of await readdir(this.backupRoot).catch(() => [])) {
      const dir = join(this.backupRoot, n), m = await this.saved(dir);
      if (!m || !CORE.every((p) => m.files.includes(p))) continue;
      const sizes = await Promise.all(m.files.map((p) => stat(join(dir, "sd", ...p.slice(1).split("/"))).then((s) => s.size, () => 0)));
      out.push({ id: n, at: m.at, label: m.label, files: m.files.length, bytes: sizes.reduce((a, b) => a + b, 0) });
    }
    return out.sort((a, b) => b.at - a.at);
  }
}
