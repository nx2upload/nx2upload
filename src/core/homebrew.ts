// The homebrew store and manager. This computer downloads and checks the packages, so the
// console needs no internet. Files then go through the transfer queue like any other upload.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { assertSdPath, basenameSd, dirnameSd, EntryType, Transport } from "../transport/types.js";
import { compareVersions, exeName, Link, mergeOffers, Offer, parseCatalog, Parsed, SourceDef, SOURCES, StoreApp, StorePackage, webUrl } from "./catalog.js";
import { readSmall, uploadFile, writeSmall } from "./files.js";
import { appAsset, GitHub, Popularity, ReleaseNotes } from "./github.js";
import { requireAllowed } from "./guard.js";
import { pictureInside, projectPicture } from "./inside.js";
import { isSwitch2Nro, NroMeta, scan } from "./library.js";
import { assertCompleteNso, listPlugins } from "./plugins.js";
import type { Job, TransferQueue } from "./queue.js";
import { JsonStore } from "./store.js";
import { unzip } from "./unzip.js";

const RECORD = "/switch/nx2upload/data/installed.json";
/** The list that nx2upload Companion shows when the console is offline, and what the user chose there for this computer to install. */
const isPicture = (b: Buffer): "jpeg" | "png" | null => (b[0] === 0xff && b[1] === 0xd8 ? "jpeg" : b.toString("latin1", 1, 4) === "PNG" ? "png" : null);
const INSIDE = "inside:"; // a picture that is in the program at this address
export const CARD_LIST = "/switch/nx2upload/data/store.json", WANTED = "/switch/nx2upload/data/wanted.txt";
const MAX_CATALOG = 8 * 1024 * 1024;
const MAX_PACKAGE = 1024 ** 3;
const FRESH_MS = 60 * 60_000;
/** Settings that a package ships: an update must not overwrite the user's copy. */
const SETTINGS = /\.(ini|cfg|conf|toml|json|xml|txt|ya?ml|opt)$/i;

export interface SourceState { id: string; name: string; url: string; enabled: boolean; builtin: boolean; count: number; links: number; error: string | null; fetchedAt: number | null }
export interface InstallState { phase: "downloading" | "checking" | "sending" | "failed"; done: number; total: number; error: string | null }
interface Rec { title: string; version: string; sha256: string; exe: string; files: string[]; installedAt: number; source: string; /** Archive files outside /switch, which are left out. */ skipped: string[] }
interface Pending { key: string; host: string; group: string; stage: string; rec: Rec; left: string[] }
export interface Installed {
  key: string | null; title: string; path: string; size: number; version: string; tracked: boolean; files: number; /** nx2upload Companion itself: Home installs and updates it, with its helper. */ own?: boolean;
  switch2: boolean | null; plugin: boolean; /** likely: the title fits a store app, but the file is not where that app installs. copy: the app is on the card twice. */
  state: "current" | "newer" | "update" | "unknown" | "unlisted" | "likely" | "copy"; /** The store cannot install this app: its project page says how. */ manual: boolean; /** Name of the store app that it belongs to. */ store: string | null; latest: string | null; skipped: string[];
}
export interface Listed extends StoreApp { popularity: Popularity }
export interface Storefront { apps: Listed[]; /** Linked projects that GitHub has not been asked about. */ unread: number; waitUntil: number | null }
/** nx2upload's own files on the card. They come and go with nx2upload itself, never through the store. */
export const OWN = "/switch/nx2upload/nx2upload.nro";
export const ownPack = (p: string): boolean => /^\/switch\/nx2upload\/nx2(upload|-game)\.nro$/i.test(p);
type Status = Pick<SourceState, "count" | "links" | "error" | "fetchedAt">;
interface Copy { at: number; url: string; body: string; extra?: string }
interface Deps { dataDir: string; queue: TransferQueue; /** Install progress. */ changed: () => void; /** New catalog data or numbers. */ news: () => void; /** An app was installed. */ finished?: () => void; /** A smaller copy of an icon, for this app. */ small?: (b: Buffer) => Buffer | null; /** A small JPEG for the console. */ thumb?: (b: Buffer) => Buffer | null; log?: (what: string, x: Record<string, unknown>) => void; meta: (t: Transport, path: string, size: number) => Promise<NroMeta | null>; fetch?: typeof fetch }

/** What an app may bring along outside /switch: plugins, libraries for homebrew, and settings. Never kaiHEN's own programs, and never the helper. */
export const bringable = (p: string): boolean => { try { assertSdPath(p); } catch { return false; } return !/^\/(kaihen\/plugins|config)\/nx2upload[./]/i.test(p) && (/^\/kaihen\/plugins\/([^/]+)\/(\1\.nso|(?!.*\.(nso|nsp)$).+)$/i.test(p) || /^\/kaihen\/preload\/[^/]+\.so$/i.test(p) || /^\/config\/[^/]+\/.+$/i.test(p)); };
/** The place on the card of a file outside /switch, by its name in the archive. A plugin gets a folder of its own, where kaiHEN would move it. */
const placeOf = (n: string): string | null => { const p = /(?:^|\/)((?:kaihen|config)\/.+)$/i.exec(n)?.[1]; return p ? "/" + p.replace(/^(kaihen\/plugins\/)([^/]+)\.nso$/i, "$1$2/$2.nso") : null; };
/** Adds the files of an archive that belong outside /switch and are not on the card. Replaces nothing. Returns what it wrote. */
export async function bringFiles(t: Transport, pkg: string, stage: string, signal?: AbortSignal): Promise<string[]> {
  const list = await unzip(pkg, stage, (n) => { if (/(^|\/)(__MACOSX|\._[^/]*|\.DS_Store)(\/|$)/.test(n)) return null; const p = placeOf(n); return p && bringable(p) ? p.slice(1) : null; }, signal);
  const todo: Array<{ local: string; to: string }> = [];
  for (const f of list) {
    const to = "/" + f.rel;
    if (!bringable(to)) throw new Error(`${to} does not belong to an app`);
    const loose = to.replace(/^(\/kaihen\/plugins\/)([^/]+)\/\2\.nso$/i, "$1$2.nso");
    if ((await t.stat(to)).type !== EntryType.Missing || (loose !== to && (await t.stat(loose)).type !== EntryType.Missing)) continue;
    if (/\.(nso|so)$/i.test(to)) {
      if (f.size > 64e6) throw new Error(`${to}: the file is too large`);
      const b = await readFile(f.local);
      if (/\.nso$/i.test(to)) assertCompleteNso(b); else if (b.length < 64 || b.readUInt32BE(0) !== 0x7f454c46 || b[4] !== 2 || b.readUInt16LE(18) !== 183) throw new Error(`${to} is not a library for this console`);
    }
    todo.push({ local: f.local, to });
  }
  if (!todo.length) throw new Error("There is nothing to add. The files are on the card, or this app's download does not have them any more.");
  todo.sort((a, b) => Number(/\.nso$/i.test(a.to)) - Number(/\.nso$/i.test(b.to))); // plugins last: kaiHEN starts nothing without them
  const done: string[] = [];
  try { for (const f of todo) { signal?.throwIfAborted(); done.push(f.to); await uploadFile(t, f.local, f.to); } } catch (e) { await takeAway(t, done).catch(() => {}); throw e; }
  return done;
}
/** Undoes bringFiles. Folders go when nothing is left in them. */
export async function takeAway(t: Transport, files: string[]): Promise<void> {
  for (const f of files) if (bringable(f) && (await t.stat(f)).type === EntryType.File) await t.del(f);
  for (const d of new Set(files.map(dirnameSd))) if (/^\/(kaihen\/plugins|config)\/./.test(d) && (await t.stat(d)).type === EntryType.Dir && !(await t.list(d)).length) await t.del(d);
}
/** Which files that an archive had for other places on the card are not there. Readmes and the like do not count. */
export async function missing(t: Transport, skipped: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const n of skipped) {
    const p = /(?:^|\/)((?:kaihen|config)\/.+)$/i.exec(n)?.[1], own = placeOf(n);
    if (!p || !own) continue;
    let there = false;
    for (const x of new Set(["/" + p, own])) there ||= (await t.stat(x)).type === EntryType.File;
    if (!there) out.push(own);
  }
  return out;
}

export class Homebrew {
  installs: Record<string, InstallState> = {};
  private apps: StoreApp[] = [];
  private status = new Map<string, Status>();
  private lists: Offer[][] = [];
  private links: Link[] = [];
  private notes = new Map<string, string>();
  readonly github: GitHub;
  private readonly heads: JsonStore<Record<string, boolean>>;
  private readonly switch2: Record<string, boolean>;
  private readonly thumbStore: JsonStore<Record<string, string>>;
  private readonly thumbs: Record<string, string>;
  private readonly sent = new Map<string, string>(); // host: the hash of the list on its card
  private sending: Promise<void> | null = null;
  private readonly fetcher: typeof fetch;
  private loading: Promise<void> | null = null;
  private loadedAt = 0;
  private readonly cfg: JsonStore<{ disabled: string[]; custom: SourceDef[] }>;
  private readonly pendingStore: JsonStore<Pending[]>;
  private pending: Pending[];
  private readonly aborts = new Map<string, AbortController>();
  private icons = new Map<string, Promise<string | null>>();
  private looking = 0;
  private readonly unsure = new Set<string>(); // pictures to look for again at the next start
  private readonly homes = new Map<string, string>(); // a picture that is looked for: the project
  private conf: { disabled: string[]; custom: SourceDef[] };
  private recording: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: Deps, private readonly transport: (host: string) => Promise<Transport>) {
    this.cfg = new JsonStore(d.dataDir, "sources.json", { disabled: [], custom: [] });
    this.conf = this.cfg.load();
    this.fetcher = d.fetch ?? fetch;
    this.github = new GitHub(new JsonStore(d.dataDir, "github.json", {}), this.fetcher);
    this.heads = new JsonStore(d.dataDir, "checked.json", {});
    this.switch2 = this.heads.load();
    this.thumbStore = new JsonStore(d.dataDir, "thumbs128.json", {});
    this.thumbs = this.thumbStore.load();
    void rm(join(d.dataDir, "thumbs.json"), { force: true }).catch(() => {}); // up to 0.1.5: too small for the grid
    this.pendingStore = new JsonStore(d.dataDir, "installs.json", []);
    const known = new Set(d.queue.jobs.map((j) => j.group));
    this.pending = this.pendingStore.load().filter((p) => known.has(p.group));
    for (const p of this.pending) this.installs[p.key] = { phase: "sending", done: 0, total: 0, error: null };
    d.queue.on("finished", (j) => { void this.jobDone(j); });
    void this.sweep();
  }
  private get staging(): string { return join(this.d.dataDir, "staging"); }
  private async sweep(): Promise<void> { for (const n of await readdir(this.staging).catch(() => [])) if (!this.pending.some((p) => p.stage.endsWith(n)) && !this.aborts.size) await rm(join(this.staging, n), { recursive: true, force: true }).catch(() => {}); }

  // ---------------------------------------------------------------- sources

  private defs(): Array<SourceDef & { builtin: boolean }> { return [...SOURCES.map((s) => ({ ...s, builtin: true })), ...this.conf.custom.map((s) => ({ ...s, builtin: false }))]; }
  sources(): SourceState[] {
    return this.defs().map((s) => ({ id: s.id, name: s.name, url: s.url, builtin: s.builtin, enabled: !this.conf.disabled.includes(s.id), ...(this.status.get(s.id) ?? { count: 0, links: 0, error: null, fetchedAt: null }) }));
  }
  async setSource(id: string, on: boolean): Promise<void> {
    this.conf.disabled = this.conf.disabled.filter((x) => x !== id);
    if (!on) this.conf.disabled.push(id);
    this.cfg.save(this.conf);
    await this.load(false, true);
  }
  /** Accepts a catalog in any format, a web page, a GitHub repository, user or gist, or a local file. */
  async addSource(input: string): Promise<SourceState> {
    const text = input.trim();
    const url = isAbsolute(text) ? text : webUrl(/^[a-z]+:\/\//i.test(text) ? text : /^[\w-]+(\/[\w.-]+)?$/.test(text) ? `https://github.com/${text}` : `https://${text}`)?.href;
    if (!url) throw new Error("Enter an https:// address, a GitHub owner/name, or choose a file.");
    if (this.defs().some((s) => s.url === url || s.raw === url)) throw new Error("That source is already in the list.");
    const raw = await this.locate(url);
    if (this.defs().some((s) => s.url === raw)) throw new Error("That source is already in the list.");
    parseCatalog("new", await this.fetchText(raw)); // refuses what holds no apps
    const u = webUrl(url);
    const name = !u ? basename(url) : /(^|\.)github(usercontent)?\.com$/.test(u.hostname) ? u.pathname.split("/").filter(Boolean).slice(0, 2).join("/") : u.hostname + (u.pathname.length > 1 ? u.pathname : "");
    const id = `c-${randomUUID().slice(0, 8)}`;
    this.conf.custom.push({ id, name: name.slice(0, 60), url, raw });
    this.cfg.save(this.conf);
    await this.load(false, true);
    return this.sources().find((s) => s.id === id)!;
  }
  /** Turns the address of a GitHub page into the address of its data. */
  private async locate(url: string): Promise<string> {
    const u = webUrl(url);
    if (!u) return url;
    if (u.hostname === "gist.github.com") return `https://gist.githubusercontent.com${u.pathname.replace(/\/$/, "")}/raw`;
    if (u.hostname !== "github.com" && u.hostname !== "www.github.com") return url;
    const [owner, name, view, ...rest] = u.pathname.split("/").filter(Boolean);
    if (!owner) return url;
    if (!name) return `https://api.github.com/users/${owner}/repos?per_page=100&sort=updated`;
    if ((view === "blob" || view === "raw") && rest.length > 1) return `https://raw.githubusercontent.com/${owner}/${name}/${rest.join("/")}`;
    if (view === "releases") return `https://api.github.com/repos/${owner}/${name}/releases?per_page=1`;
    const repo = `${owner}/${name.replace(/\.git$/, "")}`;
    const tree = (await this.github.api(`repos/${repo}/git/trees/HEAD?recursive=1`)) as { tree?: Array<{ path: string; type: string; size?: number }> };
    const files = (tree.tree ?? []).filter((f) => f.type === "blob" && /\.(json|tsv|csv)$/i.test(f.path) && /catalog|store|repo|packages|apps|homebrew|index|feed/i.test(f.path) && !/node_modules|package(-lock)?\.json|tsconfig|schema/i.test(f.path) && (f.size ?? 0) > 100 && (f.size ?? 0) < MAX_CATALOG)
      .sort((a, b) => Number(/catalog/i.test(b.path)) - Number(/catalog/i.test(a.path)) || (b.size ?? 0) - (a.size ?? 0)).slice(0, 6);
    let best: { url: string; n: number } | null = null;
    for (const f of files) {
      const at = `https://raw.githubusercontent.com/${repo}/HEAD/${f.path.split("/").map(encodeURIComponent).join("/")}`;
      try { const p = parseCatalog("new", await this.fetchText(at)); const n = p.offers.length * 10 + p.links.length; if (n > (best?.n ?? 0)) best = { url: at, n }; } catch { /* not a catalog */ }
    }
    if (best && best.n >= 20) return best.url;
    // A project of its own: if its latest releases ship an installable app, install that rather than read the README as a list of other projects.
    try {
      const rels = (await this.github.api(`repos/${repo}/releases?per_page=5`)) as Array<{ draft?: boolean; assets?: Array<{ name: string }> }>;
      if ((rels ?? []).some((r) => !r.draft && (r.assets ?? []).some((a) => appAsset(a.name)))) return `https://api.github.com/repos/${repo}/releases?per_page=1`;
    } catch { /* no releases, or the repo is private */ }
    // Otherwise a list of links in its README.
    const readme = `https://raw.githubusercontent.com/${repo}/HEAD/README.md`;
    const listed = await this.fetchText(readme).then((t) => parseCatalog("new", t).links.length).catch(() => 0); // no README, or one without links
    return listed >= 8 ? readme : `https://api.github.com/repos/${repo}/releases?per_page=1`;
  }
  async removeSource(id: string): Promise<void> { this.conf.custom = this.conf.custom.filter((s) => s.id !== id); this.cfg.save(this.conf); await this.load(false, true); }

  private async get(url: string, signal: AbortSignal): Promise<Response> {
    const r = await this.fetcher(url, { signal, redirect: "follow", headers: { "user-agent": "nx2upload" } });
    if (!r.ok) throw new Error(r.status === 404 ? "not found on the server (404)" : `the server answered ${r.status}`);
    if (r.url && !r.url.startsWith("https://")) throw new Error("the server redirected to an insecure address");
    return r;
  }
  private async fetchText(url: string): Promise<string> {
    if (isAbsolute(url)) { if ((await stat(url)).size > MAX_CATALOG) throw new Error("the file is too large"); return readFile(url, "utf8"); }
    return (await this.fetchBytes(url, MAX_CATALOG)).toString("utf8");
  }
  private async fetchBytes(url: string, max: number): Promise<Buffer> {
    const r = await this.get(url, AbortSignal.timeout(20_000));
    const parts: Buffer[] = [];
    let n = 0;
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { n += c.length; if (n > max) throw new Error("the file is too large"); parts.push(Buffer.from(c)); }
    return Buffer.concat(parts);
  }

  /** Loads the enabled catalogs. One that cannot be reached is served from its last copy. */
  async load(force: boolean, rebuild = false): Promise<StoreApp[]> {
    if (this.loading) await this.loading;
    if (rebuild || force || Date.now() - this.loadedAt > FRESH_MS || !this.apps.length) await (this.loading = this.loadAll(force).finally(() => { this.loading = null; }));
    return this.apps;
  }
  private async loadAll(force: boolean): Promise<void> {
    const dir = join(this.d.dataDir, "catalogs");
    await mkdir(dir, { recursive: true });
    const read = await Promise.all(this.defs().filter((s) => !this.conf.disabled.includes(s.id)).map(async (s): Promise<Parsed | null> => {
      const file = join(dir, `${s.id}.json`), from = s.raw ?? s.url;
      let copy = await readFile(file, "utf8").then((t) => JSON.parse(t) as Copy).then((c) => (c.url === from ? c : null), () => null);
      let error: string | null = null;
      if (force || !copy || Date.now() - copy.at > FRESH_MS) {
        try {
          const next: Copy = { at: Date.now(), url: from, body: await this.fetchText(from), extra: s.extra ? await this.fetchText(s.extra).catch(() => copy?.extra) : undefined };
          parseCatalog(s.id, next.body, next.extra); // keep the last copy when the new one is broken
          copy = next;
          await writeFile(file + ".tmp", JSON.stringify(next));
          await rename(file + ".tmp", file);
        } catch (e) { error = (e as Error).message; }
      }
      try {
        const p = copy ? parseCatalog(s.id, copy.body, copy.extra) : null;
        this.status.set(s.id, { count: p?.offers.length ?? 0, links: p?.links.length ?? 0, error, fetchedAt: copy?.at ?? null });
        return p;
      } catch (e) { this.status.set(s.id, { count: 0, links: 0, error: (e as Error).message, fetchedAt: null }); return null; }
    }));
    const ok = read.filter((p): p is Parsed => !!p);
    this.lists = ok.map((p) => p.offers);
    this.links = ok.flatMap((p) => p.links);
    this.notes = new Map(ok.flatMap((p) => [...p.notes]));
    this.loadedAt = Date.now();
    await this.build();
    this.count();
  }
  /** The same file from the project's newest release, when the catalog is behind. It needs GitHub's checksum. */
  private ahead(o: Offer): Offer {
    const r = this.github.repo(this.github.canon(o.repo)), at = /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/([^/?#]+)$/.exec(o.url);
    if (!r?.tag || !at || !/\d/.test(o.version) || compareVersions(o.version, r.tag) !== -1) return o;
    const number = (v: string): string => v.replace(/^\D+/, ""), old = number(o.version), name = decodeURIComponent(at[1]), next = name.split(old).join(number(r.tag));
    if (o.member?.includes(old)) return o; // its place in the archive changes with the version
    const a = r.assets.find((x) => x.name === name) ?? r.assets.find((x) => x.name === next);
    return a?.sha256 ? { ...o, version: /^\d/.test(o.version) ? number(r.tag) : r.tag, url: a.url, sha256: a.sha256, size: a.size, memberSha: null, exeSize: o.kind === "nro" ? a.size : null, published: r.published } : o;
  }
  /** Joins the catalogs with what GitHub said about the projects that are only linked. */
  private async build(): Promise<void> {
    const listed = new Set(this.lists.flat().map((o) => this.github.canon(o.repo)));
    const linked = await Promise.all(this.links.filter((l) => !listed.has(this.github.canon(l.repo))).map((l) => this.github.offers(l, (u) => this.isSwitch2(u)).catch(() => [])));
    this.apps = mergeOffers([...this.lists.map((l) => l.map((o) => this.ahead(o))), ...linked], this.notes, this.github.canon);
    for (const a of this.apps) if (!a.icon) { const p = a.packages.find((x) => x.kind === "nro" || (x.kind === "zip" && /\.nro$/i.test(x.member ?? ""))); if (p || a.key.startsWith("github.com/")) this.homes.set((a.icon = `${INSIDE}${p?.url ?? a.key}#${p?.member ?? ""}`), a.key); }
    this.heads.save(this.switch2);
  }
  /** Updates stars and downloads in the background. */
  private count(): void {
    const linked = new Set(this.links.map((l) => l.repo));
    const keys = [...new Set([...this.apps.map((a) => a.key), ...linked])];
    void this.github.refresh(keys, linked, () => { void this.build().then(this.d.news); });
  }
  private async isSwitch2(url: string): Promise<boolean> {
    if (this.switch2[url] === undefined) {
      const r = await this.fetcher(url, { headers: { "user-agent": "nx2upload", range: "bytes=0-1023" }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok || !r.body) throw new Error(`the server answered ${r.status}`);
      const parts: Buffer[] = [];
      let n = 0;
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { parts.push(Buffer.from(c)); n += c.length; if (n >= 0x400) break; } // leaving the loop closes the connection
      this.switch2[url] = isSwitch2Nro(Buffer.concat(parts));
    }
    return this.switch2[url];
  }
  async store(force: boolean): Promise<Storefront> {
    await this.load(force);
    if (!force) this.count();
    return {
      apps: this.apps.map((a) => {
        const p = this.github.popularity(a.key);
        return { ...a, description: a.description || (this.github.repo(a.key)?.description ?? ""), popularity: { ...p, stars: p.stars ?? a.stars, downloads: p.downloads ?? a.downloads } };
      }),
      unread: new Set(this.links.filter((l) => l.repo.startsWith("github.com/") && !this.github.repo(l.repo)?.downloadsAt).map((l) => l.repo)).size,
      waitUntil: this.github.waitUntil(),
    };
  }
  private get packages(): StorePackage[] { return this.apps.flatMap((a) => a.packages); }
  /** A package by its key. Names inside a repository can change, so a lone package matches too. */
  private pkg(key: string): StorePackage | undefined {
    const [repo, name] = key.split("#");
    const now = this.github.canon(repo), app = this.apps.find((a) => a.key === now);
    return app?.packages.find((p) => p.key === `${now}#${name}`) ?? (app?.packages.length === 1 ? app.packages[0] : undefined);
  }

  releaseNotes(key: string, since: string): Promise<ReleaseNotes[]> { return key.startsWith("github.com/") ? this.github.notes(key, since) : Promise.resolve([]); }
  /** The picture of an app, small, from this computer when it was there before. The catalog's are asked for again after a month. Empty: there is none. */
  private async picture(at: string): Promise<Buffer> {
    const dir = join(this.d.dataDir, "icons"), file = join(dir, `${createHash("sha256").update(at).digest("hex").slice(0, 32)}.jpg`), small = (b: Buffer): Buffer => this.d.small?.(b) ?? b;
    const kept = await readFile(file).catch(() => null), inside = at.startsWith(INSIDE);
    const keep = async (b: Buffer): Promise<void> => { const part = `${file}.${process.hrtime.bigint()}.part`; await mkdir(dir, { recursive: true }); await writeFile(part, b); await rename(part, file); };
    if (kept?.length && (inside || Date.now() - ((await stat(file).catch(() => null))?.mtimeMs ?? 0) < 30 * 86_400_000)) {
      if (kept.length <= 48 * 1024) return kept;
      const b = small(kept); // 0.1.5 kept them whole
      if (b.length < kept.length) await keep(b).catch(() => {});
      return b;
    }
    if (inside) { const b = small(await this.lookInside(at)), sure = !this.unsure.delete(at); if (sure) await keep(b).catch(() => {}); return b; }
    let whole: Buffer;
    try { whole = await this.fetchBytes(at, 1024 * 1024); } catch (e) { if (kept?.length) return kept; throw e; }
    const b = small(whole);
    if (isPicture(b)) await keep(b).catch(() => {}); // a full disk only costs the time next time
    return b;
  }
  /** From the program itself, its project, or the project's owner. */
  private async lookInside(at: string): Promise<Buffer> {
    const cut = at.indexOf("#");
    while (this.looking >= 3) await new Promise((r) => setTimeout(r, 100));
    this.looking++;
    try {
      const url = at.slice(INSIDE.length, cut), home = /^github\.com\/([\w.-]+)\/([\w.-]+)$/.exec(this.homes.get(at) ?? "");
      let b = url.startsWith("https://") ? await pictureInside(url, at.slice(cut + 1) || null, this.fetcher) : null, sure = true;
      if (!b && home) {
        try {
          const l = (await this.github.api(`repos/${home[1]}/${home[2]}/git/trees/HEAD?recursive=1`, 8)) as { tree?: Array<{ path: string; size?: number }> }, p = projectPicture(l.tree ?? []);
          if (p) b = await this.fetchBytes(`https://raw.githubusercontent.com/${home[1]}/${home[2]}/HEAD/${p.split("/").map(encodeURIComponent).join("/")}`, 1024 * 1024);
        } catch { sure = false; } // GitHub allows few questions an hour: asked again at the next start
        b ??= await this.fetchBytes(`https://github.com/${home[1]}.png?size=128`, 1024 * 1024);
      }
      b ??= Buffer.alloc(0);
      if (!sure) this.unsure.add(at);
      return b;
    } finally { this.looking--; }
  }
  icon(key: string): Promise<string | null> {
    const url = this.apps.find((a) => a.key === key)?.icon;
    if (!url) return Promise.resolve(null);
    let p = this.icons.get(url);
    if (!p) {
      p = this.picture(url).then((b) => { const t = isPicture(b); return t && `data:image/${t};base64,${b.toString("base64")}`; }, () => { this.icons.delete(url); return null; });
      this.icons.set(url, p);
    }
    return p;
  }

  // ---------------------------------------------------------------- the store in nx2upload Companion

  private cardList(): string {
    let left = 2_800_000; // Companion reads 4 MB at most
    const picture = (at: string | null): string => { const p = (at && this.thumbs[at]) || ""; return (left -= p.length) < 0 ? "" : p; };
    const apps = this.apps.filter((a) => !a.blocked).flatMap((a) => {
      const downloads = this.github.popularity(a.key).downloads ?? a.downloads ?? 0, stars = this.github.popularity(a.key).stars ?? a.stars ?? 0, about = a.description || (this.github.repo(a.key)?.description ?? "");
      return a.packages.filter((p) => p.kind !== "plugin").map((p) => ({
        key: p.key, title: p.title, author: a.author, about: about.slice(0, 400), category: a.category, version: p.version, source: p.source, downloads, stars,
        // Without a checksum, or as an archive, only this computer can install it.
        ...(p.kind === "nro" && p.sha256 && p.size ? { url: p.url, sha256: p.sha256, size: p.size } : { size: p.size ?? 0 }), target: p.kind === "nro" ? p.target : `${p.target}/${exeName(p)}`, icon: picture(a.icon),
      }));
    });
    return JSON.stringify({ version: 1, /** Projects that need a manual install. */ no: this.apps.filter((a) => a.blocked).map((a) => a.key), apps });
  }
  /** Puts the list on the card when it differs from the one there. Pictures that are missing are fetched afterwards. */
  toCard(host: string, open: () => Promise<Transport>): Promise<void> {
    return (this.sending ??= (async () => {
      await this.load(false);
      const put = async (): Promise<void> => {
        const text = this.cardList(), hash = createHash("sha256").update(text).digest("hex");
        if (!this.apps.length || this.sent.get(host) === hash) return;
        const t = await open(), old = this.sent.has(host) ? null : await readSmall(t, CARD_LIST, 8 * 1024 * 1024).catch(() => null);
        if (!old || createHash("sha256").update(old).digest("hex") !== hash) await writeSmall(t, CARD_LIST, Buffer.from(text));
        this.sent.set(host, hash);
      };
      await put();
      const left = this.d.thumb ? [...new Set(this.apps.flatMap((a) => (a.icon && this.thumbs[a.icon] === undefined ? [a.icon] : [])))] : [];
      if (!left.length) return;
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let u = left.pop(); u; u = left.pop()) {
          const b = await this.picture(u).catch(() => null);
          if (b) { const j = b.length ? this.d.thumb!(b) : null; this.thumbs[u] = j && j.length < 16384 ? j.toString("base64") : ""; }
        }
      }));
      this.thumbStore.save(this.thumbs);
      await put();
    })().finally(() => { this.sending = null; }));
  }
  /** Installs what the user chose in Companion. Each is taken off the list first, so that nothing is tried again and again. */
  async wanted(host: string, t: Transport): Promise<number> {
    if ((await t.stat(WANTED)).type !== EntryType.File) return 0;
    const keys = [...new Set((await readSmall(t, WANTED, 64 * 1024)).toString("utf8").split("\n").map((l) => l.trim()).filter(Boolean))];
    await t.del(WANTED);
    await this.load(false);
    let n = 0;
    for (const key of keys.slice(0, 100)) {
      const p = this.pkg(key);
      if (!p || p.kind === "plugin") { this.d.log?.("an app that was chosen on the console is not in the store", { key: key.slice(0, 200) }); continue; }
      try { await this.install(p.key, host, t, false, false); n++; } catch (e) { this.d.log?.("an app that was chosen on the console was not installed", { key: p.key, why: (e as Error).message }); }
    }
    return n;
  }

  // ---------------------------------------------------------------- installing

  async install(key: string, host: string, t: Transport, confirmed: boolean, unverified: boolean): Promise<void> {
    const app = this.pkg(key);
    if (!app) throw new Error("That app is no longer in the catalogs.");
    const blocked = this.apps.find((a) => a.packages.includes(app))?.blocked;
    if (blocked) throw new Error(`This app needs a manual install: ${blocked}`);
    if (this.installs[key] && this.installs[key].phase !== "failed") throw new Error("already being installed");
    requireAllowed(app.target, "write", confirmed);
    const st: InstallState = (this.installs[key] = { phase: "downloading", done: 0, total: app.size ?? 0, error: null });
    const abort = new AbortController();
    this.aborts.set(key, abort);
    const stage = join(this.staging, randomUUID());
    this.d.changed();
    try {
      const want = app.sha256 ?? (await this.published(app));
      if (!want && !unverified) throw new Error("Nobody publishes a checksum for this file, so it needs your confirmation.");
      await mkdir(stage, { recursive: true });
      const pkg = join(stage, "package");
      const got = await this.download(app, pkg, want, st, abort.signal);
      st.phase = "checking";
      this.d.changed();
      const old = await this.find(app, t);
      const { files, skipped } = await this.unpack(app, pkg, stage, old?.path ?? null, abort.signal);
      abort.signal.throwIfAborted();
      const exe = files[files.length - 1].remote; // last, so that a half-done install does not start
      const before = (await this.records(t))[key];
      const rec: Rec = { title: app.title, version: app.version, sha256: got, exe, files: [...new Set([...(before?.files ?? []), ...files.map((f) => f.remote)])], installedAt: Date.now(), source: app.source, skipped };
      const p: Pending = { key, host, group: `install:${randomUUID()}`, stage, rec, left: files.map((f) => f.remote) };
      this.pending = [...this.pending.filter((x) => x.key !== key), p];
      this.pendingStore.save(this.pending);
      st.phase = "sending";
      this.d.queue.uploadFiles(host, files, confirmed, p.group);
    } catch (e) {
      await rm(stage, { recursive: true, force: true }).catch(() => {});
      this.pending = this.pending.filter((x) => x.stage !== stage);
      if (abort.signal.aborted) delete this.installs[key];
      else { this.installs[key] = { ...st, phase: "failed", error: (e as Error).message }; throw e; }
    } finally { this.aborts.delete(key); this.d.changed(); }
  }
  /** Adds the files that an installed app brought along for other places on the card. They come from the same download as the app. */
  async extras(key: string, t: Transport, hold: (f: () => Promise<string[]>) => Promise<string[]>): Promise<string[]> {
    const app = this.pkg(key), rec = (await this.records(t))[key];
    if (!app || !rec) throw new Error("That app is no longer in the catalogs.");
    if (rec.sha256 && app.sha256 && rec.sha256 !== app.sha256) throw new Error("There is another version of this app in the Store. Update the app first, so that its files fit together.");
    const want = rec.sha256 || app.sha256 || (await this.published(app));
    if (!want) throw new Error("Nobody publishes a checksum for this file. Its project page says how to add the files.");
    const stage = join(this.staging, randomUUID()), st: InstallState = { phase: "downloading", done: 0, total: app.size ?? 0, error: null };
    try {
      await mkdir(stage, { recursive: true });
      const pkg = join(stage, "package"), none = new AbortController().signal;
      await this.download(app, pkg, want, st, none);
      return await hold(() => bringFiles(t, pkg, join(stage, "files"), none));
    } finally { await rm(stage, { recursive: true, force: true }).catch(() => {}); }
  }
  cancel(key: string): void {
    this.aborts.get(key)?.abort();
    const p = this.pending.find((x) => x.key === key);
    if (p) for (const j of this.d.queue.jobs.filter((x) => x.group === p.group)) this.d.queue.remove(j.id);
    if (p || this.installs[key]?.phase === "failed") { delete this.installs[key]; this.prune(); }
    this.d.changed();
  }

  /** GitHub's own checksum of a release file, for catalogs that give none. */
  private async published(app: StorePackage): Promise<string | null> {
    if (new URL(app.url).hostname !== "github.com") return null;
    const m = /^\/([^/]+\/[^/]+)\/releases\/(?:download\/([^/]+)|latest\/download)\//.exec(new URL(app.url).pathname);
    if (!m) return null;
    const rel = (await this.github.api(`repos/${m[1]}/releases/${m[2] ? `tags/${m[2]}` : "latest"}`)) as { assets?: Array<{ name: string; digest?: string }> };
    const file = decodeURIComponent(app.url.split("/").pop()!);
    return /^sha256:([0-9a-f]{64})$/.exec(rel.assets?.find((a) => a.name === file)?.digest ?? "")?.[1] ?? null;
  }

  private async download(app: StorePackage, file: string, want: string | null, st: InstallState, signal: AbortSignal): Promise<string> {
    const limit = app.size ?? MAX_PACKAGE;
    if (limit > MAX_PACKAGE) throw new Error("the package is too large");
    const stall = new AbortController();
    let timer = setTimeout(() => stall.abort(new Error("the download server stopped answering")), 30_000);
    const hash = createHash("sha256");
    const f = await open(file, "wx");
    try {
      const r = await this.get(app.url, AbortSignal.any([signal, stall.signal]));
      st.total ||= Number(r.headers.get("content-length")) || 0;
      let shown = 0;
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = setTimeout(() => stall.abort(new Error("the download server stopped answering")), 30_000);
        st.done += c.length;
        if (st.done > limit) throw new Error("the package is larger than its catalog entry says");
        hash.update(c);
        await f.writeFile(c);
        if (Date.now() - shown > 200) { shown = Date.now(); this.d.changed(); }
      }
    } finally { clearTimeout(timer); await f.close(); }
    const got = hash.digest("hex");
    if (want && got !== want) throw new Error("The download does not match its published checksum. Its author may have replaced the file. Refresh the catalogs and try again.");
    return got;
  }

  private async unpack(app: StorePackage, pkg: string, stage: string, existing: string | null, signal: AbortSignal): Promise<{ files: Array<{ local: string; remote: string; size: number; mtime: number; conflict: "replace" | "skip" }>; skipped: string[] }> {
    const entry = async (local: string, remote: string, exe: boolean) => { assertSdPath(remote); const s = await stat(local); return { local, remote, size: s.size, mtime: s.mtimeMs, conflict: !exe && SETTINGS.test(remote) ? ("skip" as const) : ("replace" as const) }; };
    if (app.kind === "nro") { await checkNro(pkg); return { files: [await entry(pkg, existing ?? app.target, true)], skipped: [] }; }
    if (app.kind === "bundle") {
      const files = join(stage, "files");
      const junk = (n: string): boolean => /(^|\/)(__MACOSX|\._[^/]*|\.DS_Store)(\/|$)/.test(n);
      // Only files for these three roots are taken. A plugin .nso gets a folder of its own, where
      // kaiHEN would put it. Anything else means it is not an overlay bundle, and nothing is written.
      const place = (n: string): string | null => { const m = /(?:^|\/)((?:switch|config|kaihen)\/.+)$/i.exec(n); return m ? "/" + m[1].replace(/^(kaihen\/plugins\/)([^/]+)\.nso$/i, "$1$2/$2.nso") : null; };
      const outside: string[] = [];
      const list = await unzip(pkg, files, (n) => { if (junk(n)) return null; const p = place(n); if (!p) { if (outside.length < 5) outside.push(n); return null; } return p.slice(1); }, signal);
      if (outside.length) throw new Error(`the bundle has files outside /switch, /config and /kaihen (e.g. ${outside[0]}), so it is not an overlay bundle`);
      const out: Array<{ local: string; remote: string; size: number; mtime: number; conflict: "replace" | "skip" }> = [];
      let loader: string | null = null;
      for (const f of list) {
        const remote = "/" + f.rel; assertSdPath(remote);
        const nso = /\.nso$/i.test(remote);
        if (nso) { assertCompleteNso(await readFile(f.local)); loader ??= remote; } // a bad plugin here can freeze games, so check it first
        const s = await stat(f.local);
        // Keep what is already under /config (the overlay's own settings and wallpaper), and other settings files.
        const keep = /^\/config\//i.test(remote) || (!nso && SETTINGS.test(remote));
        out.push({ local: f.local, remote, size: s.size, mtime: s.mtimeMs, conflict: keep ? "skip" : "replace" });
      }
      if (!loader) throw new Error("the bundle has no overlay loader plugin, so nx2upload cannot manage it");
      if (!out.length) throw new Error("the bundle is empty");
      out.sort((a, b) => Number(/\.nso$/i.test(a.remote)) - Number(/\.nso$/i.test(b.remote))); // the loader last: kaiHEN starts nothing until the overlay is on the card
      return { files: out, skipped: [] };
    }

    const member = app.member ?? (await findProgram(pkg, join(stage, "look"), signal));
    const files = join(stage, "files");
    if (app.kind === "plugin") {
      const [x] = await unzip(pkg, files, (n) => (n === member ? "plugin.nso" : null), signal);
      if (!x) throw new Error("the archive does not hold the plugin");
      if (app.memberSha && (await fileSha(x.local)) !== app.memberSha) throw new Error("the plugin in the archive does not match its checksum");
      assertCompleteNso(await readFile(x.local));
      return { files: [await entry(x.local, app.target, true)], skipped: [] };
    }
    // An archive laid out like the SD card keeps its place under /switch. In any other one, the
    // program's folder becomes the app's folder.
    const sd = /^((?:[^/]+\/)*?)switch\/[^/]+/i.exec(member);
    const up = member.slice(0, member.lastIndexOf("/") + 1);
    // Keeps an app that is already there in its folder.
    const home = existing && dirnameSd(existing) !== "/switch" && exeName(app).toLowerCase() === basenameSd(existing).toLowerCase() ? dirnameSd(existing) : app.target;
    const skipped: string[] = [];
    const map = (n: string): string | null => {
      if (/(^|\/)(__MACOSX|\._[^/]*|\.DS_Store)(\/|$)/.test(n)) return null;
      const to = place(n);
      if (to === null && skipped.length < 200 && !/(^|\/)(readme|license|licence|changelog|notice)[^/]*$/i.test(n)) skipped.push(n);
      return to;
    };
    const place = (n: string): string | null => {
      for (const r of app.roots) if (r && n.startsWith(r + "/")) return `${home.slice(1)}/${n.slice(r.length + 1)}`;
      if (app.roots.some(Boolean)) return null;
      if (sd) return n.toLowerCase().startsWith((sd[1] + "switch/").toLowerCase()) ? "switch/" + n.slice(sd[1].length + 7) : null;
      return n.startsWith(up) ? `${home.slice(1)}/${n.slice(up.length)}` : null;
    };
    const list = await unzip(pkg, files, map, signal);
    const exeRel = place(member);
    const exe = list.find((f) => f.rel === exeRel);
    if (!exe) throw new Error("the archive does not hold the program that the catalog names");
    if (app.memberSha && (await fileSha(exe.local)) !== app.memberSha) throw new Error("the program in the archive does not match its checksum");
    await checkNro(exe.local);
    return { files: await Promise.all([...list.filter((f) => f !== exe), exe].map((f) => entry(f.local, f === exe && existing ? existing : "/" + f.rel, f === exe))), skipped };
  }

  private async jobDone(j: Job): Promise<void> {
    const p = this.pending.find((x) => x.group === j.group);
    if (!p) return;
    if (j.state === "failed") { this.installs[p.key] = { phase: "failed", done: 0, total: 0, error: j.error }; return; } // Retry in Transfers continues it
    p.left = p.left.filter((r) => r !== j.remote);
    this.installs[p.key] = { phase: "sending", done: 0, total: 0, error: null };
    this.pendingStore.save(this.pending);
    if (p.left.length) return;
    try { const t = await this.transport(p.host); await this.record(t, (r) => { r[p.key] = p.rec; }); delete this.installs[p.key]; } catch (e) { this.installs[p.key] = { phase: "failed", done: 0, total: 0, error: `Installed, but the list on the SD card was not updated: ${(e as Error).message}` }; }
    this.pending = this.pending.filter((x) => x !== p);
    this.pendingStore.save(this.pending);
    await rm(p.stage, { recursive: true, force: true }).catch(() => {});
    this.d.changed();
    this.d.finished?.();
  }
  /** Forgets installs whose transfers the user removed from the queue. */
  private prune(): void {
    const live = new Set(this.d.queue.jobs.map((j) => j.group));
    for (const p of this.pending) if (!live.has(p.group)) { delete this.installs[p.key]; void rm(p.stage, { recursive: true, force: true }).catch(() => {}); }
    this.pending = this.pending.filter((p) => live.has(p.group));
    this.pendingStore.save(this.pending);
  }

  // ---------------------------------------------------------------- what is installed

  /** The list lives on the SD card, so that every computer sees it. Its paths are checked. */
  private async records(t: Transport): Promise<Record<string, Rec>> {
    if ((await t.stat(RECORD)).type !== EntryType.File) return {};
    const out: Record<string, Rec> = {};
    try {
      const j = JSON.parse((await readSmall(t, RECORD, 4 * 1024 * 1024)).toString("utf8")) as { apps?: Record<string, Rec> };
      for (const [k, r] of Object.entries(j.apps ?? {})) if (typeof r?.exe === "string" && managed(r.exe) && Array.isArray(r.files)) out[this.github.canon(k.split("#")[0]) + "#" + (k.split("#")[1] ?? "app")] = { ...r, title: String(r.title), version: String(r.version), files: r.files.filter((f) => typeof f === "string" && managed(f)), skipped: Array.isArray(r.skipped) ? r.skipped.map(String) : [] };
    } catch { /* unreadable: apps show as found, not as installed by us */ }
    return out;
  }
  private record(t: Transport, change: (r: Record<string, Rec>) => void): Promise<void> {
    const run = async (): Promise<void> => { const r = await this.records(t); change(r); await writeSmall(t, RECORD, Buffer.from(JSON.stringify({ version: 1, apps: r }, null, 1))); };
    const p = this.recording.then(run, run);
    this.recording = p.catch(() => {});
    return p;
  }
  /** An installed copy: ours by the list, or one that another store or the user put there. */
  private async find(app: StorePackage, t: Transport): Promise<{ path: string; size: number } | null> {
    const r = (await this.records(t))[app.key];
    if (r) { const s = await t.stat(r.exe); if (s.type === EntryType.File) return { path: r.exe, size: s.size }; }
    if (app.kind === "plugin") return null;
    const m = (await this.scan(t)).find((i) => this.match(i.path) === app); // a likely match is never overwritten
    return m ? { path: m.path, size: m.size } : null;
  }
  /** The package that a program file belongs to: by its full path, or by a name that only one has. */
  private match(path: string): StorePackage | undefined {
    const p = path.toLowerCase(), nros = this.packages.filter((a) => a.kind !== "plugin");
    const exact = nros.find((a) => a.kind === "nro" && a.target.toLowerCase() === p);
    if (exact) return exact;
    const same = nros.filter((a) => exeName(a).toLowerCase() === basenameSd(p));
    return same.length === 1 ? same[0] : undefined;
  }
  /** The one package with this title, for files that were renamed or moved. */
  private likely(title: string): StorePackage | undefined {
    const n = plainTitle(title);
    const same = n.length > 2 ? this.packages.filter((a) => a.kind !== "plugin" && plainTitle(a.title) === n) : [];
    return same.length === 1 ? same[0] : undefined;
  }
  /** Links files on the card to the store apps that the user chose for them. Only the list changes. */
  async adopt(t: Transport, items: Array<{ path: string; key: string }>): Promise<number> {
    const recs: Array<[string, Rec]> = [];
    for (const { path, key } of items) {
      const app = this.pkg(key);
      if (!app) throw new Error("That app is no longer in the catalogs.");
      if (!managed(path) || !(app.kind === "plugin" ? path === app.target : /\.nro$/i.test(path))) throw new Error(`${path} cannot be managed here.`);
      const s = await t.stat(path);
      if (s.type !== EntryType.File) throw new Error(`${path} is not on the SD card.`);
      const m = app.kind === "plugin" ? null : await this.d.meta(t, path, s.size).catch(() => null);
      const same = !!app.exeSize && app.exeSize === s.size;
      // Only the program file is known to belong to the app. An update adds the files that it writes.
      recs.push([app.key, { title: app.title, version: same ? app.version : (m?.version ?? ""), sha256: "", exe: path, files: [path], installedAt: Date.now(), source: app.source, skipped: [] }]);
    }
    if (new Set(recs.map(([k]) => k)).size !== recs.length) throw new Error("Two of these files belong to the same app. Choose it for one of them only.");
    await this.record(t, (r) => {
      for (const [k, v] of recs) {
        if (r[k] && r[k].exe !== v.exe) throw new Error(`${v.title} is already linked to ${r[k].exe}.`);
        for (const [o, x] of Object.entries(r)) if (x.exe === v.exe) delete r[o]; // linked to another app before
        r[k] = v;
      }
    });
    return recs.length;
  }
  /**
   * Notes the apps that were on the card before, when their place or name leaves no doubt which one it is. Companion
   * has no catalogs: it looks for updates of what is in this list.
   */
  async linkSure(t: Transport, l: Installed[]): Promise<void> {
    const sure = l.filter((a) => !a.own && !a.tracked && !a.plugin && a.key && a.switch2 && !a.manual && ["update", "current", "newer"].includes(a.state));
    if (!sure.length) return;
    await this.adopt(t, sure.map((a) => ({ path: a.path, key: a.key! })));
    for (const a of sure) a.tracked = true;
  }
  private async scan(t: Transport): Promise<Array<{ path: string; size: number }>> { return (await t.stat("/switch")).type === EntryType.Dir ? (await scan(t, ["/switch"])).filter((i) => i.format === "nro" && !ownPack(i.path)) : []; }

  /** What is on the card, compared with the catalogs and with the newest releases of these projects. */
  async installed(t: Transport): Promise<Installed[]> {
    this.prune();
    await this.load(false);
    const l = await this.present(t);
    if (!(await this.github.newer(l.flatMap((i) => (i.key ? [i.key.split("#")[0]] : []))))) return l;
    await this.build();
    this.d.news();
    return this.present(t);
  }
  private async present(t: Transport): Promise<Installed[]> {
    const [recs, nros] = [await this.records(t), await this.scan(t)];
    const out: Installed[] = [];
    const used = new Set<string>();
    const state = (app: StorePackage | undefined, version: string, exact: boolean): Installed["state"] => {
      if (!app) return "unlisted";
      if (exact) return "current";
      const c = compareVersions(version, app.version);
      return c === null ? "unknown" : c < 0 ? "update" : c > 0 ? "newer" : "current";
    };
    const manual = (app: StorePackage | undefined): boolean => !!app && !!this.apps.find((a) => a.packages.includes(app))?.blocked;
    for (const [key, r] of Object.entries(recs)) {
      if (ownPack(r.exe)) continue;
      const s = await t.stat(r.exe);
      if (s.type !== EntryType.File) continue; // removed in some other way
      used.add(r.exe.toLowerCase());
      const app = this.pkg(key), plugin = r.exe.endsWith(".nso");
      const m = plugin ? null : await this.d.meta(t, r.exe, s.size).catch(() => null);
      let st = state(app, r.version, app?.sha256 === r.sha256 || (plugin && !r.sha256 && (await samePlugin(t, r.exe, app))));
      // The same version with other contents is a rebuild.
      if (app && st === "current" && r.sha256 && app.sha256 !== r.sha256 && app.version === r.version && app.source === r.source) st = "update";
      out.push({ key, title: r.title, path: r.exe, size: s.size, version: r.version, tracked: true, files: r.files.length, switch2: plugin ? true : (m?.switch2 ?? null), plugin, state: st, store: app?.title ?? null, latest: app?.version ?? null, manual: manual(app), skipped: await missing(t, r.skipped ?? []) });
    }
    const taken = new Set(Object.keys(recs));
    for (const n of nros) {
      if (used.has(n.path.toLowerCase())) continue;
      const m = await this.d.meta(t, n.path, n.size).catch(() => null);
      const sure = this.match(n.path), hit = sure ?? this.likely(m?.title ?? "");
      const copy = !!hit && taken.has(hit.key), app = copy ? undefined : hit;
      if (app) taken.add(app.key);
      out.push({ key: app?.key ?? null, title: m?.title || basenameSd(n.path).replace(/\.nro$/i, ""), path: n.path, size: n.size, version: m?.version ?? "", tracked: false, files: 1, switch2: m?.switch2 ?? null, plugin: false, state: copy ? "copy" : app && !sure ? "likely" : state(app, m?.version ?? "", !!app?.exeSize && app.exeSize === n.size), store: hit?.title ?? null, latest: app?.version ?? null, manual: manual(app), skipped: [] });
    }
    const own = await t.stat(OWN);
    if (own.type === EntryType.File) {
      const m = await this.d.meta(t, OWN, own.size).catch(() => null), app = this.packages.find((a) => a.target.toLowerCase() === OWN);
      out.push({ key: app?.key ?? null, title: m?.title || "nx2upload Companion", path: OWN, size: own.size, version: m?.version ?? "", tracked: false, files: 1, own: true, switch2: true, plugin: false, state: "current", store: app?.title ?? null, latest: app?.version ?? null, manual: false, skipped: [] });
    }
    for (const p of (await listPlugins(t)).plugins) {
      const path = `/kaihen/plugins/${p.name}/${p.name}.nso`;
      if (p.loose || used.has(path.toLowerCase()) || p.name === "nx2upload") continue; // the helper has its own page
      const app = this.packages.find((a) => a.kind === "plugin" && a.target.toLowerCase() === path.toLowerCase());
      const same = await samePlugin(t, path, app);
      out.push({ key: app?.key ?? null, title: app?.title ?? p.name, path: app?.target ?? path, size: p.size, version: same ? app!.version : "", tracked: false, files: 1, switch2: true, plugin: true, state: same ? "current" : app ? "unknown" : "unlisted", store: app?.title ?? null, latest: app?.version ?? null, manual: manual(app), skipped: [] });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Deletes what the store installed, or the one file of an app that it did not install. */
  async uninstall(t: Transport, path: string, confirmed: boolean): Promise<void> {
    if (ownPack(path)) throw new Error("This is a part of nx2upload, which needs it to start games.");
    const found = Object.entries(await this.records(t)).find(([, r]) => r.exe === path);
    if (!found && !(managed(path) && /\.nro$/i.test(path))) throw new Error("not an app that can be removed here");
    // A bundle's files under /config are its settings and wallpaper: they are kept, so a later install finds them.
    const files = found ? [...found[1].files.filter((f) => f !== path && !/^\/config\//i.test(f)), path] : [path];
    for (const f of files) requireAllowed(f, "remove", confirmed);
    for (const f of files) if ((await t.stat(f)).type === EntryType.File) await t.del(f);
    // Folders go only when nothing is left in them.
    const dirs = new Set<string>();
    for (const f of files) for (let d = dirnameSd(f); d.split("/").length > (d.startsWith("/kaihen/plugins/") ? 3 : 2); d = dirnameSd(d)) dirs.add(d);
    for (const d of [...dirs].sort((a, b) => b.length - a.length)) if ((await t.stat(d)).type === EntryType.Dir && !(await t.list(d)).length) await t.del(d);
    if (found) await this.record(t, (r) => { delete r[found[0]]; });
  }
}

/** Plugins carry no version, so their contents are compared with the listed release. */
const samePlugin = async (t: Transport, path: string, app: StorePackage | undefined): Promise<boolean> => !!app?.memberSha && (await readSmall(t, path, 16 * 1024 * 1024).then((b) => createHash("sha256").update(b).digest("hex") === app.memberSha, () => false));
const plainTitle = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const managed = (p: string): boolean => { try { assertSdPath(p); } catch { return false; } return /^\/switch\/./.test(p) || /^\/kaihen\/plugins\/([^/]+)\/\1\.nso$/.test(p); };
/** Archives whose source does not name the program: the Switch 2 program inside, if it is clear. */
async function findProgram(pkg: string, dir: string, signal: AbortSignal): Promise<string> {
  let n = 0;
  const names = new Map<string, string>();
  const list = await unzip(pkg, dir, (f) => { if (!/\.nro$/i.test(f)) return null; const rel = `${n++}.nro`; names.set(rel, f); return rel; }, signal);
  const good: string[] = [];
  for (const f of list) if (await checkNro(f.local).then(() => true, () => false)) good.push(names.get(f.rel)!);
  await rm(dir, { recursive: true, force: true });
  if (good.length === 1) return good[0];
  throw new Error(good.length ? `The archive holds several programs (${good.slice(0, 5).join(", ")}), so it needs a manual install.` : "The archive holds no Switch 2 program.");
}
async function checkNro(file: string): Promise<void> {
  const f = await open(file, "r");
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(0x400), 0, 0x400, 0);
    const head = buffer.subarray(0, bytesRead);
    if (head.toString("latin1", 0x10, 0x14) !== "NRO0") throw new Error("the download is not a homebrew program");
    if (!isSwitch2Nro(head)) throw new Error("This is a Switch 1 build. It can crash a Switch 2, so it was not installed.");
    if (head.readUInt32LE(0x18) > (await f.stat()).size) throw new Error("the program is incomplete");
  } finally { await f.close(); }
}
async function fileSha(p: string): Promise<string> { const h = createHash("sha256"); for await (const c of createReadStream(p)) h.update(c as Buffer); return h.digest("hex"); }
