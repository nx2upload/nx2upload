// Homebrew catalogs: reads the known community formats, and finds apps in any other JSON, table,
// Markdown, web page or text. Everything is merged into one list with one entry per GitHub
// repository. Catalog text is untrusted: every URL, hash and path is checked here.
import { assertSdPath, basenameSd } from "../transport/types.js";
import { safeLocalName } from "./files.js";

export type Category = "Games" | "Emulators" | "Media" | "Tools" | "System" | "Network" | "Other";
export interface Offer {
  source: string; id: string; title: string; author: string; description: string; category: Category; version: string;
  /** The project's address, e.g. github.com/owner/name in lower case: the key for merging. */
  repo: string; link: string;
  kind: "nro" | "zip" | "plugin" | "bundle";
  url: string; /** null: the source gives no checksum. */ sha256: string | null; size: number | null;
  /** zip and plugin: the program inside the archive, and its own hash where the catalog has one. */
  member: string | null; memberSha: string | null;
  /** zip: folders whose contents go into dir. Otherwise the member's place decides. */
  roots: string[];
  /** Where it goes: the .nro or .nso for single files, a folder for a zip. */
  target: string;
  exeSize: number | null; icon: string | null; published: number | null; stars: number | null; downloads: number | null;
}
/** A project that a source only links to. GitHub's release list tells what it offers. */
export interface Link { source: string; repo: string; link: string; title: string; description: string }
export interface SourceDef { id: string; name: string; url: string; extra?: string; /** Where the data of a repository or user address was found. */ raw?: string }
/** The list names no pictures. They are beside it in the project, as .png or .jpg. */
const HPAK_FILES = "https://api.github.com/repos/ouncebrew/hpak-repo/git/trees/main?recursive=1";
export const SOURCES: SourceDef[] = [
  { id: "sw2store", name: "Orbit (SW2 Store)", url: "https://raw.githubusercontent.com/theeteempire/orbit-catalog/refs/heads/main/switch2-kaihen-catalog.json" },
  { id: "dadadush", name: "dadadush", url: "https://raw.githubusercontent.com/dadadush/switch2-homebrew-catalog/main/catalog/catalog-v4.tsv" },
  { id: "mariomasta", name: "MarioMasta64", url: "https://raw.githubusercontent.com/MarioMasta64/switch2-homebrew-catalog/main/catalog/catalog-v4.tsv" },
  { id: "herxayah", name: "HerXayah (brewstore)", url: "https://raw.githubusercontent.com/HerXayah/brewstore-repo/refs/heads/main/catalog.json" },
  { id: "switch2homebrew", name: "Switch2Homebrew", url: "https://raw.githubusercontent.com/coldbreathAI/Switch2Homebrew-Store/main/source/catalog-reviewed.json", extra: "https://raw.githubusercontent.com/coldbreathAI/Switch2Homebrew-Store/main/source/catalog-en.json" },
  { id: "kaiupdater", name: "KaiUpdater", url: "https://raw.githubusercontent.com/thedavidweng/KaiUpdater/main/catalog/v1/catalog.json" },
  { id: "ns2store", name: "NS2 Homebrew Store", url: "https://raw.githubusercontent.com/fsmirne/ns2-homebrew-store/main/catalog.json" },
  { id: "ouncebrew", name: "Ouncebrew (hpak)", url: "https://hpak.ouncebrew.org/core/repo.json", extra: HPAK_FILES },
  { id: "ouncebrew-community", name: "Ouncebrew Community (hpak)", url: "https://hpak.ouncebrew.org/community/repo.json", extra: HPAK_FILES },
];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 200): string => (typeof v === "string" ? v.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, max) : ""); // eslint-disable-line no-control-regex
const count = (v: unknown): number | null => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
const sha = (v: unknown): string | null => (typeof v === "string" && /^[0-9a-f]{64}$/i.test(v) ? v.toLowerCase() : null);

/** An https address on a public host name. */
export function webUrl(v: unknown): URL | null {
  try { const u = new URL(String(v)); return u.protocol === "https:" && !u.username && !u.port && /\.[a-z][a-z0-9-]+$/i.test(u.hostname) && !/\.(local|localhost|internal|lan|home|arpa)$/i.test(u.hostname) ? u : null; } catch { return null; }
}
const NOT_OWNERS = new Set(["about", "apps", "collections", "contact", "customer-stories", "enterprise", "events", "explore", "features", "login", "marketplace", "orgs", "pricing", "search", "settings", "site", "sponsors", "topics", "trending", "user-attachments", "users"]);
/** The project behind an address on GitHub or GitLab, else null. */
export function repoOf(v: unknown): { repo: string; link: string } | null {
  const u = webUrl(typeof v === "string" ? v.replace(/^http:/, "https:").replace(/^git\+/, "") : v);
  if (!u) return null;
  const host = u.hostname.replace(/^www\./, "");
  if (host !== "github.com" && host !== "gitlab.com") return null;
  const [owner, raw] = u.pathname.split("/").filter(Boolean);
  const name = raw?.replace(/\.git$/, "");
  if (!owner || !name || NOT_OWNERS.has(owner.toLowerCase()) || !/^[\w-]+$/.test(owner) || !/^[\w.-]+$/.test(name)) return null;
  return { repo: `${host}/${owner}/${name}`.toLowerCase(), link: `https://${host}/${owner}/${name}` };
}
const CATEGORY: Record<string, Category> = { ports: "Games", games: "Games", game: "Games", emulator: "Emulators", emulators: "Emulators", emulation: "Emulators", media: "Media", tools: "Tools", utilities: "Tools", system: "System", network: "Network", development: "Tools" };
const slug = (s: string): string => safeLocalName(s.replace(/[^\w.+ -]/g, "-").replace(/^[.\- ]+|[.\- ]+$/g, "") || "app").slice(0, 60);
/** "sdmc:/switch/x" or "switch/x" to "/switch/x"; null when it is not a plain path under /switch. */
function sdTarget(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const p = "/" + v.replace(/^sdmc:/, "").replace(/^\/+|\/+$/g, "");
  try { assertSdPath(p); } catch { return null; }
  return p.startsWith("/switch/") || p === "/switch" ? p : null;
}

interface Raw { id: string; title: unknown; author?: unknown; description?: unknown; category?: unknown; version?: unknown; url: unknown; sha: unknown; size?: unknown; member?: unknown; memberSha?: unknown; exeSize?: unknown; roots?: string[]; target?: unknown; installAs?: unknown; plugin?: unknown; icon?: unknown; published?: unknown; project?: unknown; stars?: unknown; downloads?: unknown }
export function offer(source: string, r: Raw): Offer | null {
  const u = webUrl(r.url);
  if (!u) return null;
  const said = (v: unknown, max: number): string => text(v, max).replace(/Pok\?mon/g, "Pokémon"); // one catalog lost its accents
  let file = u.pathname.split("/").pop() ?? "";
  try { file = decodeURIComponent(file); } catch { /* used as it is */ }
  // A project can publish somewhere else, and a mirror can hold other people's files.
  const project = repoOf(r.project) ?? repoOf(r.url) ?? { repo: `${u.hostname}/${slug(r.id)}`.toLowerCase(), link: `https://${u.hostname}/` };
  const zip = /\.zip$/i.test(file);
  if (!zip && !/\.nro$/i.test(file)) return null;
  const member = text(r.member, 500) || null;
  const id = slug(r.id);
  let kind: Offer["kind"] = zip ? "zip" : "nro";
  let target: string;
  if (r.plugin) {
    if (!zip || !member || typeof r.plugin !== "string" || !/^[\w-]{1,63}$/.test(r.plugin)) return null;
    kind = "plugin";
    target = `/kaihen/plugins/${r.plugin}/${r.plugin}.nso`;
  } else if (zip && BUNDLE.test(file)) {
    // A Switch 2 SD bundle: an overlay or loader that also brings files for /config and /kaihen.
    // The real per-root layout is read from the archive at install; the target is only the folder
    // whose guard makes the install ask before it writes to kaiHEN.
    kind = "bundle";
    target = "/kaihen/plugins";
  } else if (zip) {
    const t = sdTarget(r.target);
    target = t && t !== "/switch" ? t : `/switch/${id}`;
    if (/\.nro$/i.test(target)) target = target.slice(0, target.lastIndexOf("/")) || "/switch";
    if (target === "/switch") target = `/switch/${id}`;
  } else {
    const as = sdTarget(r.installAs), t = sdTarget(r.target);
    target = as && /\.nro$/i.test(as) ? as : t && /\.nro$/i.test(t) ? t : `${t ?? `/switch/${id}`}/${slug(file)}`;
  }
  const icon = webUrl(r.icon) && /\.(jpe?g|png)$/i.test(webUrl(r.icon)!.pathname) ? String(r.icon) : null;
  return {
    source, id, title: said(r.title, 80) || id, author: text(r.author, 80), description: said(r.description, 1200), category: CATEGORY[String(r.category).toLowerCase()] ?? "Other",
    version: text(r.version, 40), ...project, kind, url: u.href, sha256: sha(r.sha), size: count(r.size),
    member, memberSha: sha(r.memberSha), roots: r.roots ?? [], target, exeSize: count(r.exeSize), icon, published: count(r.published), stars: count(r.stars), downloads: count(r.downloads),
  };
}

export interface Parsed { offers: Offer[]; links: Link[]; notes: Map<string, string> }
/** Reads a catalog in any format; the content decides which. */
export function parseCatalog(source: string, body: string, extra?: string): Parsed {
  const out: Array<Offer | null> = [];
  const links: Link[] = [];
  const notes = new Map<string, string>();
  const start = body.trimStart().slice(0, 1);
  if (body.startsWith("IZSTORE")) parseCheese(source, body, out);
  else {
    let j: unknown;
    if (start === "{" || start === "[") try { j = JSON.parse(body); } catch { /* read as text */ }
    if (j === undefined) parseText(source, body, out, links);
    else {
      if (isObj(j) && Array.isArray(j.entries) && j.entries.some((e) => isObj(e) && isObj(e.package))) parseSwitch2Homebrew(source, j.entries, extra, out);
      else if (isObj(j) && Array.isArray(j.packages) && j.packages.some((p) => isObj(p) && isObj(p.asset))) {
        parseKaiUpdater(source, j.packages, out);
        if (Array.isArray(j.manual_updates)) for (const m of j.manual_updates) if (isObj(m)) notes.set(`github.com/${text(m.repo_slug)}`.toLowerCase(), text(m.reason, 300));
      } else if (isObj(j) && Array.isArray(j.packages) && j.packages.some((p) => isObj(p) && "download_url" in p)) parseSw2(source, j.packages, out);
      else if (isObj(j) && Array.isArray(j.packages) && j.packages.some((p) => isObj(p) && "direct_url" in p && "source" in p)) { parseHpak(source, j.packages, extra, out, links); return finish(); }
      if (!out.some(Boolean)) walk(source, j, out, links, 0);
    }
  }
  return finish();
  function finish(): Parsed {
    const offers = out.filter((o): o is Offer => !!o).slice(0, MAX_ENTRIES);
    const have = new Set(offers.map((o) => o.repo));
    const uniq = new Map(links.filter((l) => !have.has(l.repo)).map((l) => [l.repo, l]));
    if (!offers.length && !uniq.size) throw new Error("no apps or GitHub projects found there");
    return { offers, links: [...uniq.values()].slice(0, MAX_ENTRIES), notes };
  }
}
const MAX_ENTRIES = 5000;
const PACKAGE = /\.(nro|zip)$/i;
const isPackage = (u: unknown): boolean => { const w = webUrl(u); return !!w && PACKAGE.test(w.pathname) && !/\/archive\//.test(w.pathname); };

/** Any JSON: each object that names a download or a project counts as an entry. */
function walk(source: string, v: unknown, out: Array<Offer | null>, links: Link[], depth: number): void {
  if (depth > 12 || out.length + links.length > MAX_ENTRIES * 2) return;
  if (Array.isArray(v)) { for (const x of v) if (typeof x === "string") parseText(source, x, out, links); else walk(source, x, out, links, depth + 1); return; }
  if (!isObj(v)) return;
  const pick = (...keys: string[]): unknown => { for (const [k, x] of Object.entries(v)) if (keys.includes(k.toLowerCase().replace(/[^a-z0-9]/g, "")) && (typeof x === "string" || typeof x === "number") && x !== "") return x; return undefined; };
  const strings = Object.entries(v).flatMap(([k, x]) => (typeof x === "string" ? [[k, x]] : Array.isArray(x) ? x.filter((y) => typeof y === "string").map((y) => [k, y]) : [])) as Array<[string, string]>;
  const slugged = strings.find(([k, x]) => /^(repo|repository|github|repo_?slug|full_?name)$/i.test(k) && /^[\w-]+\/[\w.-]+$/.test(x))?.[1];
  const project = strings.map(([, x]) => x).find((x) => !isPackage(x) && !/\.(png|jpe?g|gif|svg|webp)$/i.test(x) && repoOf(x)) ?? (slugged ? `https://github.com/${slugged}` : undefined);
  const title = pick("title", "name", "appname", "label", "displayname"), description = pick("description", "summary", "details", "desc", "about");
  const files = [...new Set(strings.map(([, x]) => x).filter(isPackage))];
  const hash = String(pick("sha256", "sha256sum", "checksum", "digest", "hash") ?? "").replace(/^sha256:/i, "");
  for (const url of files) {
    const own = webUrl(url)!.pathname.split("/").pop()!.replace(PACKAGE, "");
    out.push(offer(source, { id: text(pick("id", "slug", "packageid")) || text(title).replace(PACKAGE, "") || own, title: text(title).replace(PACKAGE, "") || own, author: pick("author", "developer", "publisher", "creator", "owner"), description, category: pick("category", "type", "section"), version: pick("version", "tag", "tagname", "releasetag", "latest"), url, project, sha: files.length === 1 ? hash : null, size: files.length === 1 ? pick("size", "sizebytes", "filesize") : null, icon: pick("icon", "iconurl", "image", "cover"), stars: pick("stars", "stargazerscount"), downloads: pick("downloads", "downloadcount") }));
  }
  const p = repoOf(project);
  if (p && !files.length) links.push({ source, ...p, title: text(title, 80), description: text(description, 1200) });
  for (const x of Object.values(v)) if (typeof x === "object" && !(Array.isArray(x) && x.every((y) => typeof y === "string"))) walk(source, x, out, links, depth + 1);
}

/** Markdown, web pages, tables and plain text: takes links, their names and checksums beside them. */
function parseText(source: string, body: string, out: Array<Offer | null>, links: Link[]): void {
  const plain = (h: string): string => h.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&(lt|gt|quot|nbsp|#\d+);/g, " ").replace(/[*_`#|]+/g, " ").replace(/\s+/g, " ").trim();
  for (const line of body.split(/\r?\n/)) {
    if (line.length > 2_000_000 || !line.includes("://")) continue;
    const names = new Map<string, string>();
    for (const m of line.matchAll(/\[([^[\]]{1,200})\]\((https?:\/\/[^\s)]+)/g)) names.set(m[2], plain(m[1]));
    for (const m of line.matchAll(/<a\b[^>]{0,2000}?href=["'](https?:\/\/[^"']+)["'][^>]{0,2000}>(.{0,400}?)<\/a>/gi)) names.set(m[1].replace(/&amp;/g, "&"), plain(m[2]));
    const urls = [...new Set([...line.matchAll(/https?:\/\/[^\s"'<>()[\]\\|,;`]+/g)].map((m) => m[0].replace(/&amp;/g, "&").replace(/[.:!?*_]+$/, "")))];
    const files = urls.filter(isPackage), hashes = [...new Set(line.match(/\b[0-9a-f]{64}\b/gi) ?? [])];
    const projects = urls.filter((u) => !isPackage(u) && !/\.(png|jpe?g|gif|svg|webp)([?#]|$)/i.test(u) && repoOf(u));
    const good = (n: string | undefined): string => (n && n.length > 1 && !/^https?:|^(download|here|link|github|repo|release|source|latest)s?$/i.test(n) ? n.slice(0, 80) : "");
    const cells = line.includes("](") || line.includes("|") || /^\s*[-*]/.test(line) ? plain(line.replace(/!?\[([^[\]]*)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "")).replace(/^(\d+[.)]|-) /, "").slice(0, 400) : "";
    for (const url of files) {
      const own = webUrl(url)!.pathname.split("/").pop()!.replace(PACKAGE, "");
      out.push(offer(source, { id: own, title: good(names.get(url)) || own, description: cells, url, project: files.length === 1 && projects.length === 1 ? projects[0] : undefined, sha: files.length === 1 && hashes.length === 1 ? hashes[0] : null }));
    }
    for (const u of projects) links.push({ source, ...repoOf(u)!, title: good(names.get(u)), description: projects.length === 1 ? cells : "" });
  }
}

function parseSw2(source: string, list: unknown[], out: Array<Offer | null>): void {
  for (const p of list) {
    if (!isObj(p) || p.local_only || typeof p.name !== "string" || /^uninstalled[-:]/i.test(p.name)) continue; // leftovers of a console's list
    out.push(offer(source, {
      id: p.name, title: p.title, author: p.author, description: p.description, category: p.category, version: p.version, url: p.download_url,
      sha: p.member ? p.archive_sha256 : p.sha256, size: p.member ? null : p.size, member: p.member, memberSha: p.member ? p.sha256 : null, exeSize: p.member ? null : p.size,
      target: p.target, installAs: p.install_as, project: p.url, stars: p.stars, downloads: p.downloads, plugin: p.kind === "kaihen-plugin" ? p.plugin_name : undefined, icon: p.icon, published: p.published,
    }));
  }
}
function parseSwitch2Homebrew(source: string, list: unknown[], extra: string | undefined, out: Array<Offer | null>): void {
  const en = new Map<string, unknown[]>(); // id: [summary, requirement]
  try { const x: unknown = extra ? JSON.parse(extra) : null; if (isObj(x)) for (const [k, v] of Object.entries(x)) if (Array.isArray(v)) en.set(k, v); } catch { /* the Spanish text stays */ }
  for (const e of list) {
    if (!isObj(e) || !isObj(e.package)) continue;
    const p = e.package, t = en.get(String(e.id));
    const root = text(p.archive_root, 300), marker = text(p.marker, 200);
    const need = text(t?.[1] ?? e.requirement, 400);
    out.push(offer(source, {
      id: String(e.id), title: e.name, description: `${text(t?.[0] ?? e.summary, 600)}${need ? ` ${need}` : ""}`, category: e.category, version: p.version, url: p.url, sha: p.sha256, size: p.size,
      member: p.kind === "zip" ? (root ? `${root}/${marker}` : marker) : null, roots: p.kind === "zip" ? [p.archive_root, p.archive_secondary_root].filter((r): r is string => typeof r === "string") : [],
      exeSize: p.kind === "nro" ? p.size : null, target: p.target, project: p.source,
    }));
  }
}
function parseKaiUpdater(source: string, list: unknown[], out: Array<Offer | null>): void {
  for (const p of list) if (isObj(p) && isObj(p.asset) && p.platform === "switch2" && p.install_type === "nro") {
    out.push(offer(source, { id: String(p.package_id), title: p.title, author: p.author, version: p.nacp_version, url: p.asset.download_url, sha: p.asset.sha256, size: p.asset.size, exeSize: p.asset.size, target: p.default_target_rel, project: p.canonical_repo_url, published: Date.parse(String(p.published_at)) / 1000 }));
  }
}
/** hpak's lists. Its libraries are no apps, and what it would delete with a package is not used: nx2upload has its own rules. */
function parseHpak(source: string, list: unknown[], extra: string | undefined, out: Array<Offer | null>, links: Link[]): void {
  const icons = new Map<string, string>();
  try { const t: unknown = extra ? JSON.parse(extra) : null; if (isObj(t) && Array.isArray(t.tree)) for (const f of t.tree) { const m = isObj(f) ? /^((?:core|community)\/icons\/([\w.-]+)\.(?:png|jpe?g))$/.exec(String(f.path)) : null; if (m) icons.set(m[2], `https://raw.githubusercontent.com/ouncebrew/hpak-repo/main/${m[1]}`); } } catch { /* without pictures */ }
  for (const p of list) {
    if (!isObj(p) || typeof p.name !== "string" || /^librar(y|ies)$/i.test(text(p.category))) continue;
    const day = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d)$/.exec(text(p.UpdateDateTime));
    const o = offer(source, { id: p.name, title: p.title, author: p.author, description: p.description, category: p.category, version: p.version, url: p.source, sha: p.sha256, size: p.size, exeSize: /\.nro$/i.test(text(p.file)) ? p.size : null, target: p.path, project: p.url, icon: icons.get(p.name), published: day ? Date.UTC(+day[3], +day[2] - 1, +day[1], +day[4], +day[5]) / 1000 : null });
    const r = repoOf(p.url);
    if (o) out.push(o); else if (r && !/\.pem$/i.test(text(p.file))) links.push({ source, ...r, title: text(p.title, 80), description: text(p.description, 1200) });
  }
}
/** IZ2S Cheese feeds. IZA packages need the IZ2S system, so only nro and nro-zip entries count. */
function parseCheese(source: string, body: string, out: Array<Offer | null>): void {
  let project = "", app: string[] | null = null, file: string[] | null = null, zip: string[] | null = null;
  for (const line of body.split(/\r?\n/)) {
    const f = line.split("\t");
    if (f[0] === "app") { app = f; file = zip = null; project = ""; } else if (f[0] === "repository") project = f[1]; else if (f[0] === "file" && f[3] === "launcher.nro") file = f; else if (f[0] === "zip") zip = f;
    else if (f[0] === "github" && app && file && (app[2] === "nro" || (app[2] === "nro-zip" && zip))) {
      const a = zip ?? file;
      out.push(offer(source, { id: app[1], title: app[4], author: app[5], category: app[6], description: app[7], version: app[3], url: f[1], sha: a[2], size: a[1], member: zip?.[3], memberSha: zip ? file[2] : null, exeSize: file[1], project }));
      app = null;
    }
  }
}

/** -1, 0 or 1 by the leading numbers; null when either has none. A number is only read when it
 *  leads the string (after an optional v/V/#/space), so a tag like "switch-2-port" has no version
 *  and compares as null instead of being misread as 2 — which used to show phantom updates. */
export function compareVersions(a: string, b: string): number | null {
  const n = (v: string): number[] | null => /^[vV#\s]{0,4}(\d+(?:\.\d+)*)/.exec(v)?.[1].split(".").map(Number) ?? null;
  const x = n(a), y = n(b);
  if (!x || !y) return a === b && a ? 0 : null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}

/** One installable program. A repository can publish several. */
export interface StorePackage extends Offer { key: string; sources: string[] }
/** One entry per repository. */
export interface StoreApp { key: string; link: string; title: string; author: string; description: string; category: Category; icon: string | null; sources: string[]; stars: number | null; downloads: number | null; published: number | null; blocked: string | null; packages: StorePackage[] }

export const exeName = (o: Offer): string => (o.member ? basenameSd("/" + o.member) : o.kind === "zip" ? basenameSd(new URL(o.url).pathname) : basenameSd(o.target));
const BROKEN = /[\p{L}]\?[\p{L}]/u; // in brackets for scripts/android.mjs
const quality = (o: Offer): number => (o.description.length < 20 || /upload_plan|Official latest|Agreed override|catalog hash|verified by KaiUpdater/i.test(o.description) ? 0 : BROKEN.test(o.description) ? 1 : o.source === "dadadush" || o.source === "mariomasta" ? 3 : 2);
const plainName = (s: string): string => s.toLowerCase().replace(/\.(nro|nso|zip)$/, "").replace(/[-_ .]*v?\d+(\.\d+)+.*$/, "").replace(/[^\p{L}\p{N}]/gu, "");
/** A whole SD card (sdout.zip, sdout-ounce.zip): libraries, overlays and settings, not an app. */
export const CARD = /^sd[-_]?out([^a-z]|$)/i;
/** A Switch 2 SD bundle asset (sdout-ounce/-nx2/-switch2): an overlay or loader with files for several roots, installed with care rather than blocked like a whole-card dump. */
export const BUNDLE = /(^|[^a-z])sdout[-_](ounce|nx2|switch2)/i;
const fileOf = (o: Offer): string => basenameSd(new URL(o.url).pathname);
const max = (l: Array<number | null>): number | null => l.reduce<number | null>((a, b) => (b !== null && (a === null || b > a) ? b : a), null);

/** Merges by repository address. canon gives the current address of a renamed repository. */
export function mergeOffers(lists: Offer[][], notes: Map<string, string>, canon: (repo: string) => string): StoreApp[] {
  const repos = new Map<string, Offer[]>();
  for (const o of lists.flat()) { const k = canon(o.repo); repos.set(k, [...(repos.get(k) ?? []), o]); }
  return [...repos].map(([key, every]): StoreApp => {
    // Of a project that only has whole SD cards, one stays, for its page. The one for the Switch 2 comes first.
    const apps = every.filter((o) => o.kind === "bundle" || !CARD.test(fileOf(o))), whole = !apps.length;
    const all = whole ? [every.find((o) => /ounce|switch[-_]?2|nx2/i.test(fileOf(o))) ?? every[0]] : apps;
    const perSource = new Map<string, number>();
    for (const o of all) { const k = o.source + o.kind; perSource.set(k, (perSource.get(k) ?? 0) + 1); }
    const several = [...perSource.values()].some((n) => n > 1);
    // Sources name the same program differently. Only when one of them lists several programs
    // of a repository do names have to tell them apart.
    const groups: Offer[][] = [];
    for (const o of all) {
      const g = groups.find((x) => (x[0].kind === "plugin") === (o.kind === "plugin") && (!several || x.some((y) => y.url === o.url && y.member === o.member || plainName(exeName(y)) === plainName(exeName(o)) || plainName(y.title) === plainName(o.title) || y.url !== o.url && plainName(fileOf(y)) === plainName(fileOf(o)))));
      if (g) g.push(o); else groups.push([o]);
    }
    const packages = groups.map((g): StorePackage => {
      const score = (o: Offer): number => (o.sha256 ? 4 : 0) + (o.member || o.kind === "nro" ? 2 : 0) + (o.exeSize ? 1 : 0);
      const best = g.reduce((a, b) => { const c = compareVersions(b.version, a.version); return c === 1 || (c !== -1 && score(b) > score(a)) ? b : a; });
      return { ...best, key: `${key}#${plainName(exeName(best)) || "app"}`, sources: [...new Set(g.map((o) => o.source))], title: (g.find((o) => !BROKEN.test(o.title)) ?? g[0]).title };
    });
    const seen = new Set<string>();
    for (const p of packages) { while (seen.has(p.key)) p.key += "+"; seen.add(p.key); }
    // Some catalogs hold build notes or damaged letters where others have proper text.
    const text = [...all].sort((a, b) => quality(b) - quality(a))[0];
    return {
      key, link: all[0].link, title: whole || packages.length > 1 ? all[0].link.split("/").pop()! : packages[0].title, author: all.find((o) => o.author)?.author || (key.split("/")[1] ?? ""), description: quality(text) > 0 ? text.description : "",
      category: all.find((o) => o.category !== "Other")?.category ?? "Other", icon: all.find((o) => o.icon)?.icon ?? null, sources: [...new Set(all.map((o) => o.source))],
      stars: max(all.map((o) => o.stars)), downloads: max(all.map((o) => o.downloads)), published: max(all.map((o) => o.published)), blocked: notes.get(key) ?? (whole ? "It is a set of files for the whole SD card, with parts outside /switch." : null), packages,
    };
  }).sort((a, b) => a.title.localeCompare(b.title));
}
