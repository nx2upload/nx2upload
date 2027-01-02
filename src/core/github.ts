// Stars and downloads from GitHub, without an account. Stars come 40 repositories at a time.
// Downloads need one request per repository and GitHub allows 60 an hour, so they are filled in
// over time, the most starred first, and kept. A daily record shows how an app gains users.
import { BUNDLE, CARD, compareVersions, offer, Offer, repoOf } from "./catalog.js";
import type { JsonStore } from "./store.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RESERVE = 8; // requests left for installs and new sources
const SWITCH2 = /switch[\s_-]?2|nx2|ns2|sw2|kaihen|ounce|(^|[^a-z0-9])s2([^a-z0-9]|$)/i;
const OTHER = /switch[\s_-]?1([^\d]|$)|nx1|ns1|windows|win(32|64)|macos|darwin|linux|android|(^|[^a-z])pc([^a-z]|$)|debug|symbols|source/i;
/** A release asset that is an installable Switch 2 app or bundle (by its name alone). */
export const appAsset = (name: string): boolean => /\.(nro|zip)$/i.test(name) && (!CARD.test(name) || BUNDLE.test(name)) && !OTHER.test(name) && (/\.nro$/i.test(name) || SWITCH2.test(name));

export interface Asset { url: string; name: string; sha256: string | null; size: number; downloads: number }
export interface Repo {
  stars: number | null; starsAt: number; downloads: number | null; downloadsAt: number;
  tag: string; published: number | null; assets: Asset[]; description: string; gone: boolean;
  /** Address after a rename. */
  now: string | null;
  /** [day number, stars, downloads] */
  history: Array<[number, number | null, number | null]>;
}
/** What a project says about one release. */
export interface ReleaseNotes { tag: string; published: number | null; notes: string }
export interface Popularity { stars: number | null; downloads: number | null; starsWeek: number | null; downloadsWeek: number | null; tag: string }
type Json = Record<string, unknown>;

export class GitHub {
  private readonly data: Record<string, Repo>;
  private left = 60;
  private resetAt = 0;
  private searchAt = 0;
  private running: Promise<void> | null = null;
  constructor(private readonly store: JsonStore<Record<string, Repo>>, private readonly fetcher: typeof fetch) { this.data = store.load(); }

  repo(key: string): Repo | undefined { return this.data[key]; }
  canon = (key: string): string => { const n = this.data[key]?.now; return n && n !== key ? n : key; };
  /** When GitHub answers again, or null while requests are left. */
  waitUntil(): number | null { return this.left <= RESERVE && this.resetAt > Date.now() ? this.resetAt : null; }

  popularity(key: string): Popularity {
    const r = this.data[key];
    if (!r) return { stars: null, downloads: null, starsWeek: null, downloadsWeek: null, tag: "" };
    const day = Math.floor(Date.now() / DAY);
    const gain = (i: 1 | 2, now: number | null): number | null => {
      const past = r.history.find((h) => h[0] >= day - 7 && h[0] < day && h[i] !== null);
      return past && now !== null ? Math.max(0, now - past[i]!) : null;
    };
    return { stars: r.stars, downloads: r.downloads, starsWeek: gain(1, r.stars), downloadsWeek: gain(2, r.downloads), tag: r.tag };
  }

  async api(path: string, spare = 0): Promise<unknown> {
    if (this.resetAt < Date.now()) this.left = Math.max(this.left, 60);
    if (this.left <= spare) throw new Error(`GitHub's hourly limit is reached. It ends at ${new Date(this.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`);
    const r = await this.fetcher(`https://api.github.com/${path}`, { headers: { "user-agent": "nx2upload", accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000) });
    const left = r.headers.get("x-ratelimit-remaining"), search = r.headers.get("x-ratelimit-resource") === "search";
    if (left !== null && !search) { this.left = Number(left); this.resetAt = Number(r.headers.get("x-ratelimit-reset")) * 1000; }
    if (r.status === 404 || r.status === 451) throw Object.assign(new Error("not found on GitHub"), { gone: true });
    if (r.status === 403 || r.status === 429) { if (!search) { this.left = 0; this.resetAt = Math.max(this.resetAt, Date.now() + 60_000); } throw new Error("GitHub's request limit is reached. Try again later."); }
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.json();
  }

  private entry(key: string): Repo { return (this.data[key] ??= { stars: null, starsAt: 0, downloads: null, downloadsAt: 0, tag: "", published: null, assets: [], description: "", gone: false, now: null, history: [] }); }
  private note(r: Repo): void {
    const day = Math.floor(Date.now() / DAY);
    r.history = [...r.history.filter((h) => h[0] !== day && h[0] > day - 90), [day, r.stars, r.downloads]];
  }

  /** Brings the numbers of these repositories up to date, as far as the limits allow. */
  refresh(keys: string[], first: Set<string>, changed: () => void): Promise<void> {
    return (this.running ??= this.run(keys.filter((k) => k.startsWith("github.com/")), first, changed).catch(() => false).then((news) => { this.running = null; if (news) { this.store.save(this.data); changed(); } }));
  }
  private async run(keys: string[], first: Set<string>, changed: () => void): Promise<boolean> {
    let news = false;
    const stale = keys.filter((k) => Date.now() - (this.data[k]?.starsAt ?? 0) > 6 * HOUR);
    for (let i = 0; i < stale.length; i += 40) {
      const batch = stale.slice(i, i + 40);
      const wait = this.searchAt + 6500 - Date.now(); // ten searches a minute
      if (wait > 0 && i > 0) await new Promise((r) => setTimeout(r, wait));
      this.searchAt = Date.now();
      const q = [...batch.map((k) => `repo:${k.slice(11)}`), "fork:true"].join("+");
      let j: Json;
      try { j = (await this.api(`search/repositories?per_page=100&q=${q}`)) as Json; } catch { break; }
      for (const x of (j.items as Json[] | undefined) ?? []) {
        const r = this.entry(`github.com/${String(x.full_name)}`.toLowerCase());
        r.stars = Number(x.stargazers_count) || 0;
        r.description = String(x.description ?? "").slice(0, 600);
        this.note(r);
      }
      for (const k of batch) this.entry(k).starsAt = Date.now();
      news = true;
      changed();
    }
    const due = keys.filter((k) => Date.now() - (this.data[k]?.downloadsAt ?? 0) > DAY);
    const rank = (k: string): number => { const r = this.data[k]; return (r?.downloadsAt ? 0 : 1e9) + (first.has(k) ? 1e8 : 0) + (r?.stars ?? 0); };
    let n = 0;
    for (const k of due.sort((a, b) => rank(b) - rank(a))) {
      if (this.left <= RESERVE && this.resetAt > Date.now()) break;
      try { await this.releases(k, RESERVE); } catch (e) { if (!(e as { gone?: boolean }).gone) break; }
      news = true;
      if (++n % 10 === 0) { this.store.save(this.data); changed(); }
    }
    return news;
  }

  private readonly looked = new Map<string, number>();
  private readonly told = new Map<string, ReleaseNotes[]>(); // read with the releases, not kept on the disk
  /** Looks whether these projects released something since. The page of the latest release tells it and
   *  does not count for GitHub's limit, so only a new release costs a request. True: there is one. */
  async newer(keys: string[]): Promise<boolean> {
    let news = false;
    await Promise.all([...new Set(keys)].filter((k) => k.startsWith("github.com/") && Date.now() - (this.looked.get(k) ?? 0) > HOUR).map(async (k) => {
      try {
        const r = await this.fetcher(`https://${k}/releases/latest`, { method: "HEAD", headers: { "user-agent": "nx2upload" }, signal: AbortSignal.timeout(5000) });
        const tag = r.ok ? /\/releases\/tag\/([^/?#]+)$/.exec(r.url)?.[1] : undefined;
        if (tag && decodeURIComponent(tag) !== this.data[k]?.tag) { await this.releases(k); news = true; }
        this.looked.set(k, Date.now());
      } catch { /* the next look tries again */ }
    }));
    if (news) this.store.save(this.data);
    return news;
  }

  /** The releases since this version, newest first. Without a version that can be compared: the newest one. */
  async notes(key: string, since: string): Promise<ReleaseNotes[]> {
    if (!this.told.has(key)) { await this.releases(key); this.store.save(this.data); }
    const all = this.told.get(key) ?? [], tag = this.data[key]?.tag, l = all.filter((r) => compareVersions(since, r.tag) === -1 && (!tag || compareVersions(tag, r.tag) !== -1));
    return l.length ? l : all.filter((r) => r.tag === tag).slice(0, 1);
  }

  /** Reads a repository's releases: downloads in total, and the files of the newest usable one. */
  async releases(key: string, spare = 0): Promise<Repo> {
    const r = this.entry(key);
    let list: Json[];
    try { list = (await this.api(`repos/${key.slice(11)}/releases?per_page=100`, spare)) as Json[]; } catch (e) { if ((e as { gone?: boolean }).gone) { r.gone = true; r.downloadsAt = Date.now(); } throw e; }
    const files = (x: Json): Asset[] => ((x.assets as Json[] | undefined) ?? []).map((a) => ({ url: String(a.browser_download_url), name: String(a.name), sha256: /^sha256:([0-9a-f]{64})$/.exec(String(a.digest))?.[1] ?? null, size: Number(a.size) || 0, downloads: Number(a.download_count) || 0 }));
    const ready = list.filter((x) => !x.draft);
    this.told.set(key, ready.slice(0, 30).map((x) => ({ tag: String(x.tag_name), published: Date.parse(String(x.published_at)) || null, notes: String(x.body ?? "").slice(0, 20_000) })));
    r.downloads = ready.reduce((n, x) => n + files(x).reduce((m, a) => m + a.downloads, 0), 0);
    const usable = (x: Json): boolean => files(x).some((a) => /\.(nro|zip)$/i.test(a.name));
    const top = ready.find((x) => !x.prerelease && usable(x)) ?? ready.find(usable);
    r.tag = top ? String(top.tag_name) : "";
    r.published = top ? Date.parse(String(top.published_at)) / 1000 || null : null;
    r.assets = top ? files(top).filter((a) => /\.(nro|zip)$/i.test(a.name)).slice(0, 40) : [];
    r.gone = false;
    const now = repoOf(ready[0]?.html_url)?.repo;
    r.now = now && now !== key ? now : null;
    if (r.now) { const n = this.entry(r.now); Object.assign(n, { ...r, now: null, stars: n.stars ?? r.stars, starsAt: n.starsAt, history: n.history }); this.note(n); }
    r.downloadsAt = Date.now();
    this.note(r);
    return r;
  }

  /** What a linked project publishes for Switch 2. Programs are checked by their first bytes. */
  async offers(l: { source: string; repo: string; link: string; title: string; description: string }, isSwitch2: (url: string) => Promise<boolean>): Promise<Offer[]> {
    const r = this.data[l.repo];
    if (!r?.downloadsAt || !r.assets.length) return [];
    const name = l.link.split("/").pop()!;
    const about = SWITCH2.test(`${name} ${r.description} ${l.description}`);
    let list = r.assets.filter((a) => (!CARD.test(a.name) || BUNDLE.test(a.name)) && !OTHER.test(a.name) && (/\.nro$/i.test(a.name) || SWITCH2.test(a.name) || about));
    if (list.some((a) => SWITCH2.test(a.name))) list = list.filter((a) => SWITCH2.test(a.name));
    if (list.some((a) => /\.nro$/i.test(a.name))) list = list.filter((a) => /\.nro$/i.test(a.name));
    const out: Offer[] = [];
    for (const a of list.slice(0, 4)) {
      if (/\.nro$/i.test(a.name) && !(await isSwitch2(a.url))) continue;
      const o = offer(l.source, { id: name, title: list.length > 1 ? a.name.replace(/\.\w+$/, "") : l.title || name, description: r.description || l.description, version: r.tag, url: a.url, project: l.link, sha: a.sha256, size: a.size, exeSize: /\.nro$/i.test(a.name) ? a.size : null, published: r.published });
      if (o) out.push(o);
    }
    return out;
  }
}
