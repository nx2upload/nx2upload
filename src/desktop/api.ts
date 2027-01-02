// Everything the window can ask for. Electron-free, so the parts that need the desktop
// (dialogs, opening folders) come in through Shell. Arguments come from the renderer and are
// checked here or in the core functions that they reach.
import { APP_LOG, cardLogs, cardTail, fileTail, LogPart, LogPlace, LogSource } from "../core/logs.js";
import { cleanLogs, errorOf, log, logText, quietly, stamp } from "../core/log.js";
import { hide, wipe } from "../core/wipe.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, statfs, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse } from "node:path";
import * as backup from "../core/backup.js";
import { Agent, Tool } from "../core/agent.js";
import { ARCHIVE, innerFolder, unpack } from "../core/archive.js";
import { Clips } from "./clips.js";
import { SmallShots } from "../core/shots.js";
import { Capture, captureName, cardCaptures, deleteCaptures, helperCaptures, helperPicture, helperSave, NxGallery } from "../core/captures.js";
import { webUrl } from "../core/catalog.js";
import { CheatDetail, CheatGame, Cheats, readKaiCheat } from "../core/cheats.js";
import { downloadFile, isClosed, readSmall, safeLocalName, writeSmall } from "../core/files.js";
import { checkChange, requireAllowed, Verdict } from "../core/guard.js";
import { connectKaiDump, DumpShelf, findKaiDump, giveToSeedswap, LiveDump, shelf } from "../core/dumps.js";
import { type EntryInfo, entryMethods } from "../core/entry.js";
import { InstallResult, installTitle, planInstall } from "../core/titles.js";
import { autoSaves, type AutoSaves, backupFlow, backupSave, backupSwap, dropFlow, FlowSave, flowSaves, GameSave, gameSaves, homeGames, HomeGame, keepNames, restoreSave, restoreSwap, savesRoot, type SeenSaves, swapSaves, SwapSave, withContent, undoRestore, type Face, faces } from "../core/saves.js";
import { OwnTitle, STORE } from "../transport/frame.js";
import { Dump, dumpFolder, gamesState, GamesState, inspect, verify, verifyTar } from "../core/games.js";
import { Homebrew, Installed, InstallState, SourceState, Storefront, takeAway } from "../core/homebrew.js";
import { LibraryCache } from "../core/libcache.js";
import { DEFAULT_FOLDERS, LibraryItem, NroMeta, readNro, scan } from "../core/library.js";
import { Kaihen, KaihenJob, KaihenState, Plan } from "../core/kaihen.js";
import { ModAction, ModJob, ModList, ModOffer, Mods } from "../core/mods.js";
import { Reach, reach } from "../core/reach.js";
import { redact } from "../core/report.js";
import { TEST_BUILD } from "../core/built.js";
import { listTrash, moveToTrash, purge, restore, Trashed, undo } from "../core/trash.js";
import { sameContent, Usage, usage } from "../core/usage.js";
import { CardTransport } from "../transport/card.js";
import { watched } from "../transport/watched.js";
import { findNetLoaders, sendByNetLoader } from "../transport/netloader.js";
import { folderOf, foldersFor, inFolder, movedPath, oneFolder } from "../core/folder.js";
import { FtpTransport } from "../transport/ftp.js";
import { cardToken, controlPlugin, deletePlugin, setFast, allowSsh, pairSsh, HelperBundle, helperMissing, HelperState, helperState, installHelper, installPlugins, listPlugins, NewPlugin, PluginAction, readBundle, readPlugins, packCard, removeHelper, restorePlugin, rollBackHelper, stopSsh, setPlugin } from "../core/plugins.js";
import { Conflict, Job, Preview, TransferQueue } from "../core/queue.js";
import { Session, SessionStatus, DEFAULT_PORTS, parseAddress } from "../core/session.js";
import { ConsoleProfile, JsonStore, Settings } from "../core/store.js";
import { portOpen, discover, findByAddress, Found, searched } from "../transport/discovery.js";
import { Nx2dClient } from "../transport/frame.js";
import { Opened, openOnConsole } from "../core/open.js";
import { makeKey } from "../transport/ssh.js";
import { type Cable, type UsbState, UsbTunnel } from "../transport/usb.js";
import { type Copy, Updater, type UpdateState } from "../core/update.js";
import { type FileTimes, assertSdPath, basenameSd, DirEntry, EntryType, HashResult, joinSd, Transport } from "../transport/types.js";

export interface ModGame extends Face { mods: number }
export interface Shell {
  dataDir: string; downloads: string; documents: string; home: string; version: string; helperDir: string; logDir: string;
  pick(kind: "files" | "folder"): Promise<string[]>;
  /** The system's dialog for saving. It asks before it replaces a file. */ saveAs(name: string): Promise<string | null>;
  openPath(p: string): Promise<void>;
  /** Hands files to the system's drag and drop. */ startDrag?(files: string[]): void;
  /** Opens the way to the USB cable. */ cable?(): Cable;
  /** How this copy of the app was installed. */ copy: Copy; /** Its Electron and packaging, for small updates. */ shell: string | null; quit(): void; /** Android's installer. */ installApk?(file: string): Promise<boolean>;
  /** For checks. */ agentPort?: number;
  /** For checks. */ kaidumpPort?: number; galleryPort?: number;
  openLink(url: string): Promise<void>;
  /** An icon as the app shows it, 256 pixels wide at most; a PNG stays one. Null: not a picture. */ shrinkIcon?(b: Buffer): Buffer | null;
  /** A small JPEG of a picture; null when it is not whole or not a picture. */ shrinkPicture?(b: Buffer, width?: number): Buffer | null;
}
export interface PublicConsole { host: string; name: string; paired: boolean; lastSeen: number }
export interface AppState {
  version: string; update: UpdateState; usb: UsbState; settings: Settings; consoles: PublicConsole[]; status: SessionStatus | null; connecting: string | null;
  jobs: Job[]; queuePaused: boolean; helperBundled: boolean; /** Ask whether to install the helper on this console. */ helperOffer: boolean; /** A newer helper is in this app. from null: unknown. */ helperUpdate: { from: string | null; to: string } | null;
  /** on: kept awake now. old: needs a newer helper. link: needs the helper. */ awake: "on" | "off" | "old" | "link" | "failed" | null;
  installs: Record<string, InstallState>; /** Grows when the store has news. */ storeTick: number; /** Apps with an update, as last seen on this console. */ updates: number; /** Grows when the helper on the card changed. */ helperTick: number; /** It was restarted and does not answer yet. */ helperRestarting: boolean;
  /** The automatic copies of saves. at: when the console was last looked at. now: the game being copied. null: not yet. */ autoSaves: (AutoSaves & { at: number; now: string | null }) | null;
  kaihenJob: KaihenJob | null; modJob: ModJob | null; /** Why the last restore of a backup did not happen. */ restoreError: string | null;
  /** The card is being searched, or an archive unpacked. */ task: { what: string; detail: string } | null;
  /** Dumps copied to this computer since the app started. */ dumpChecks: DumpCheck[];
  /** The door for scripts and agents, when it is open. */ agent: { url: string | null; error: string | null };
  /** The dump that is being checked before it is sent. */ gameCheck: { name: string; done: number; total: number; /** Without it, the file is being checked on this computer. */ step?: "sending" | "finishing" } | null;
}

export interface InstallFile { local: string; name: string; bytes: number; error: string | null; warning: string | null }
/** good = every checksum matches; whole = complete, but the format has no checksums. */
export interface DumpCheck { local: string; name: string; state: "checking" | "good" | "whole" | "bad"; done: number; total: number; error: string | null }

const str = (v: unknown, what: string): string => { if (typeof v !== "string" || !v) throw new Error(`missing ${what}`); return v; };
const strs = (v: unknown, what: string): string[] => { if (!Array.isArray(v) || !v.length) throw new Error(`missing ${what}`); return v.map((x) => str(x, what)); };
const hostOf = (v: unknown): string => parseAddress(str(v, "address")).host;
const TEXT_MAX = 256 * 1024;
const PICTURE_FILE = /\.(jpe?g|png)$/i, TEXT_FILE = /\.(txt|ini|json|cfg|conf|log|md|xml|toml|ya?ml|markdown)$|\/(readme|license|changelog)$/i;
export interface LocalEntry { name: string; path: string; dir: boolean; size: number }
/** Free bytes in a folder of this computer, or in the nearest folder above it that exists. */
const freeIn = async (dir: string): Promise<number | null> => { for (let d = dir; ; d = dirname(d)) { try { const s = await statfs(d); return s.bavail * s.bsize; } catch { if (dirname(d) === d) return null; } } };

export function createApi(shell: Shell, push: (s: AppState) => void) {
  keepNames(shell.dataDir, shell.shrinkPicture);
  const smallShots = new SmallShots(shell.dataDir, shell.shrinkPicture);
  void smallShots.tidy();
  /** A whole screenshot, from wherever it is. Null: only the window can make a picture of this one. */
  const wholeShot = async (c: Capture): Promise<Buffer | null> => {
    if (c.video) return null;
    if (c.from === "console") { const h = await albumHelper(); if (!h) throw new Error("Update the helper on the Home page to see the console's album."); return helperPicture(h, c); }
    const p = str(c.path, "path");
    return /^\/Nintendo\/Album\/[\d/]+\/[\w-]+\.jpg$/i.test(p) ? readSmall(await tx(), p, 16 * 1024 * 1024) : null;
  };
  const picture = (b: Buffer): string => `data:image/jpeg;base64,${b.toString("base64")}`;
  const settingsStore = new JsonStore<Partial<Settings>>(shell.dataDir, "settings.json", {});
  const consoleStore = new JsonStore<ConsoleProfile[]>(shell.dataDir, "consoles.json", []);
  const kept = settingsStore.load(), folders = foldersFor(kept, shell);
  let settings: Settings = {
    sshKeyPath: join(shell.home, ".ssh", "id_ed25519"), prefer: "auto", ftpReadBack: true, retries: 4, showTemp: false, backupSaves: true, stayAwake: true, agent: false, autoUpdate: true, updateIgnored: "",
    libraryFolders: DEFAULT_FOLDERS, theme: "system", ...kept, ...folders,
  };
  /** Up to 0.1.3 the two folders were elsewhere. They move when the window is there, because macOS may first ask the
   *  user about Documents. What needs the folders, a console first of all, waits for the end of it. */
  let foldersReady: () => void = () => {};
  const ready = new Promise<void>((r) => (foldersReady = r));
  let moving = false;
  const moveFolders = async (): Promise<void> => {
    if (moving) return;
    moving = true;
    try {
      const f = await oneFolder(kept, shell);
      if (f.moved.length || f.failed.length) log("one folder on this computer", { moved: f.moved.length, failed: f.failed });
      settings = { ...settings, downloadDir: f.downloadDir, backupDir: f.backupDir };
      if (f.moved.length) { settingsStore.save(settings); queue.relocate((p) => movedPath(p, f.moved)); }
    } catch (e) { log("the folders were not moved", errorOf(e)); } finally { foldersReady(); changed(); }
  };
  const consoles = consoleStore.load(), UNNAMED = ["Switch 2", "Switch 2 by USB"];
  for (const c of consoles) if (c.name === c.host) c.name = UNNAMED[0];
  const hideConsoles = (): void => hide(consoles.map((c) => c.name).filter((n) => !UNNAMED.includes(n)), "<console>");
  /** Names of the console's users, from the backups that carry them. */
  const hideUsers = async (): Promise<void> => {
    const files = await readdir(savesRoot(settings.backupDir), { recursive: true }).catch(() => [] as string[]);
    hide(files.map((f) => /\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d (.+)\.zip$/.exec(basename(f))?.[1]).filter((n) => n !== "shared"), "<user>");
  };
  hideConsoles();
  void ready.then(hideUsers).then(cleanLogs).catch((e: Error) => log("the old logs were not cleaned", errorOf(e)));
  let session: Session | null = null;
  let status: SessionStatus | null = null;
  let connecting: string | null = null;
  let bundle: HelperBundle | null = null, lacksHelper = false, outdated: AppState["helperUpdate"] = null;
  const offered = new Set<string>(); // consoles that were asked since the app started
  const meta = new Map<string, NroMeta | null>();
  const libCache = new LibraryCache(shell.dataDir);
  let scanning: { of: Session; folders: string; run: Promise<LibraryItem[]> } | null = null;

  const need = (): Session => { if (!session) throw new Error("Connect to a console first."); return session; };
  let live: { host: string; t: Transport } | null = null;
  const jobStore = new JsonStore<Job[]>(shell.dataDir, "queue.json", []);
  const queue = new TransferQueue({
    transport: async (host, via) => {
      if (via === "kaidump") { if (!live?.t.alive || live.host !== host) { await live?.t.close(); live = { host, t: (await connectKaiDump(host, shell.kaidumpPort)).t }; } return live.t; }
      if (session?.profile.host !== host) throw new Error(`not connected to ${host}`);
      return session.forTransfer();
    },
    settings: () => settings,
    cardFree: async (host) => { if (session?.profile.host !== host) return null; const i = await (await session.main()).info().catch(() => null); return i?.freeBytes ?? null; },
    localFree: freeIn,
  }, jobStore);

  const nroMeta = async (t: Transport, p: string, size: number): Promise<NroMeta | null> => {
    const k = `${p}:${size}`;
    if (!meta.has(k)) {
      const m = await readNro(t, p, size), b = m?.icon && shell.shrinkIcon?.(Buffer.from(m.icon.slice(m.icon.indexOf(",") + 1), "base64")); // it is kept with the library
      meta.set(k, m && b ? { ...m, icon: `data:image/jpeg;base64,${b.toString("base64")}` } : m);
    }
    return meta.get(k) ?? null;
  };
  let updatesAt = 0;
  const lookForUpdates = (): void => { if (session) void api.storeInstalled().catch((e: Error) => log("updates of apps", errorOf(e))); };
  let asking = false;
  /** What the user chose in Companion's Store, for this computer to install. */
  const fromConsole = async (): Promise<void> => {
    if (asking || !session || session.kind !== "nx2d" || !queue.idle || kaihen.job || mods.job) return;
    asking = true;
    try { const s = session, n = await store.wanted(s.profile.host, await s.main()); if (n) log("apps that were chosen on the console", { started: n }); }
    catch (e) { log("the list of apps that were chosen on the console", errorOf(e)); } finally { asking = false; }
  };
  let storeTick = 0, helperTick = 0, helperRestarting = false;
  let gameCheck: AppState["gameCheck"] = null;
  let gameAbort: AbortController | null = null;
  let dumpChecks: DumpCheck[] = [];
  let checking: Promise<void> = Promise.resolve();
  const quit = new AbortController();
  const checkDump = (local: string): void => {
    const c: DumpCheck = { local, name: basename(local), state: "checking", done: 0, total: 0, error: null };
    dumpChecks = [c, ...dumpChecks.filter((x) => x.local !== local)].slice(0, 50);
    let shown = 0;
    checking = checking.then(async () => {
      try {
        if (/\.tar$/i.test(local)) { await verifyTar(local); c.state = "whole"; } else {
          const d = await inspect(local);
          if (d.error) throw new Error(`${d.name}: ${d.error}`);
          const n = await verify(local, (done, total) => { Object.assign(c, { done, total }); if (Date.now() - shown > 250) { shown = Date.now(); changed(); } }, quit.signal);
          c.state = n && !d.warning ? "good" : "whole";
        }
      } catch (e) { c.state = "bad"; c.error = (e as Error).message; }
      if (!quit.signal.aborted) changed();
    });
  };
  // Each step of a transfer goes to the log once.
  const steps = new Map<string, string>();
  const noteJobs = (): void => {
    for (const j of queue.jobs) {
      const step = `${j.state} ${j.attempts} ${j.error ?? ""}`;
      if (steps.get(j.id) === step) continue;
      steps.set(j.id, step);
      log("transfer", { id: j.id, kind: j.kind, state: j.state, remote: j.remote, local: j.local, size: j.size, done: j.done, attempts: j.attempts, verified: j.verified, error: j.error });
    }
    if (steps.size > queue.jobs.length + 1000) { const have = new Set(queue.jobs.map((j) => j.id)); for (const id of steps.keys()) if (!have.has(id)) steps.delete(id); }
  };
  const changed = (): void => push(state());
  const updater = new Updater({ version: shell.version, test: TEST_BUILD, arch: process.arch, copy: shell.copy, shell: shell.shell, fetcher: (...a) => fetch(...a), changed, busy: () => busy(), quit: shell.quit, installApk: shell.installApk });
  const store = new Homebrew({ dataDir: shell.dataDir, queue, meta: nroMeta, changed, news: () => { storeTick++; changed(); }, finished: () => lookForUpdates(), thumb: shell.shrinkPicture && ((b) => shell.shrinkPicture!(b, 128)), small: shell.shrinkIcon, log }, async (host) => { if (session?.profile.host !== host) throw new Error(`not connected to ${host}`); return session.main(); });

  const kaihen = new Kaihen({ dataDir: shell.dataDir, backupDir: () => settings.backupDir, github: store.github, changed: () => changed() });
  let current: KaihenState | null = null;
  const nameOf = (): string => (current?.match === "exact" && current.build ? `${current.build.tag} from ${current.build.repo}` : "");
  const mods = new Mods({ dataDir: shell.dataDir, readBack: () => settings.ftpReadBack, changed: () => changed() });
  const cheats = new Cheats(() => settings.backupDir, undefined, () => readKaiCheat(shell.helperDir));
  let task: AppState["task"] = null, taskAbort: AbortController | null = null;
  const longTask = async <T>(what: string, f: (signal: AbortSignal, say: (d: string) => void) => Promise<T>): Promise<T> => {
    if (task) throw new Error("Wait for the other task first.");
    task = { what, detail: "" };
    taskAbort = new AbortController();
    changed();
    let shown = 0;
    try { return await f(taskAbort.signal, (d) => { if (task) task.detail = d; if (Date.now() - shown > 250) { shown = Date.now(); changed(); } }); } catch (e) { if (taskAbort.signal.aborted) throw new Error("Cancelled."); throw e; } finally { task = null; taskAbort = null; changed(); }
  };
  let gallery: { host: string; g: NxGallery } | null = null;
  // the console's album through the helper (0.0.11 on): one connection of its own, kept while it works. null: too old
  let album: { host: string; t: Nx2dClient } | null = null;
  const albumHelper = async (): Promise<Nx2dClient | null> => {
    const host = need().profile.host;
    if (album?.host === host && album.t.alive) return album.t;
    if (need().kind !== "nx2d") return null;
    try { album = { host, t: await need().installer("album") }; return album.t; } catch (e) { if (/too old/.test((e as Error).message)) return null; throw e; }
  };
  /** Games by name and cover. ids: those that the card knows, or what makes them out of those on the console. */
  const withFaces = async <T extends Face>(ids: string[] | ((here: string[]) => Promise<string[]>), noted: (id: string) => string, make: (f: Face) => T): Promise<T[]> => {
    let h: Nx2dClient | null = null;
    if (need().kind === "nx2d") try { h = await need().installer("games"); } catch (e) { if (!/too old/.test((e as Error).message)) throw e; }
    try {
      let here: string[] = [];
      if (h) try { here = (await homeGames(h)).map((g) => g.id.toLowerCase()); } catch (e) { if (!h.alive) throw e; log("the console did not list its games", errorOf(e)); }
      const all = typeof ids === "function" ? await ids(here) : [...new Set([...ids, ...here])];
      return [...(await faces(h, all, new Set(here), async (id) => noted(id) || cheats.titleOf(id))).values()].map(make).sort((a, b) => Number(b.named) - Number(a.named) || a.title.localeCompare(b.title));
    } finally { await h?.close(); }
  };
  /** What the games are called, for logs that only know their IDs. */
  const gameNamesOf = async (t: Nx2dClient): Promise<Map<string, string>> => {
    const ids = (await t.list("/nx2-flow").catch(() => [])).map((e) => e.name).filter((n) => /^[0-9a-f]{16}$/i.test(n));
    if (!ids.length) return new Map();
    return new Map((await withFaces(ids, () => "", (f) => f).catch(() => [])).filter((f) => f.named).map((f) => [f.id.toLowerCase(), f.title]));
  };
  const clips = new Clips();
  const nxGallery = (): NxGallery => { const host = need().profile.host; if (gallery?.host !== host) gallery = { host, g: new NxGallery(host, shell.galleryPort) }; return gallery.g; };
  // The password stays in memory only. SW2Transfer's sign-in ends after 12 hours anyway.
  const sw2Passwords = new Map<string, string>();
  const unpacked = new Map<string, string>(); // transfer group to its folder on this computer
  const sweep = (): void => { for (const [g, d] of unpacked) if (!queue.jobs.some((j) => j.group === g && !["done", "skipped"].includes(j.state))) { unpacked.delete(g); void rm(d, { recursive: true, force: true }); } };
  let savesAt = 0;
  let copies: AppState["autoSaves"] = null, copying: Promise<AutoSaves | null> | null = null;
  /** The saves on the console that a backup belongs to. */
  const ofItem = (l: GameSave[], item: { app?: string; user?: string }): GameSave[] => l.filter((s) => s.app.toLowerCase() === item.app && (!item.user || safeLocalName(s.user || "shared").toLowerCase() === item.user.toLowerCase()));
  const seenSaves = new JsonStore<SeenSaves>(shell.dataDir, "saves.json", {});
  const saves = async (force: boolean): Promise<AutoSaves | null> => {
    if (copying) return copying;
    if (!session || session.kind !== "nx2d" || (!force && (!settings.backupSaves || !queue.idle || kaihen.job || mods.job || Date.now() - savesAt < 10 * 60_000))) return null;
    savesAt = Date.now();
    const s = session;
    return (copying = (async () => {
      const t = await s.installer("saves"), start = settings.backupDir;
      copies = { safe: 0, total: 0, copied: 0, failed: [], at: 0, now: "" };
      try {
        const r = await autoSaves(t, savesRoot(start), seenSaves, () => session === s && settings.backupDir === start && (force || (settings.backupSaves && queue.idle && !kaihen.job && !mods.job)), (title) => { if (copies) copies = { ...copies, now: title }; changed(); });
        copies = { ...r, at: Date.now(), now: null };
        if (r.copied || r.failed.length) log("saves were copied", { copied: r.copied, failed: r.failed.length, of: r.total });
        return r;
      } catch (e) { copies = null; log("the backup of the saves stopped", errorOf(e)); throw e; } finally { await t.close(); }
    })().finally(() => { copying = null; changed(); }));
  };
  let incoming: { host: string; stage: string; plugins: NewPlugin[] } | null = null;
  const dropIncoming = async (): Promise<void> => { const i = incoming; incoming = null; if (i) await rm(i.stage, { recursive: true, force: true }); };

  let restoreError: string | null = null;
  const state = (): AppState => ({ restoreError, autoSaves: copies,
    usb: usb?.state ?? { phase: "none", app: null }, update: updater.state, agent: { url: agent.url, error: agent.error }, kaihenJob: kaihen.job, modJob: mods.job, task,
    installs: store.installs, storeTick, updates: (session && consoles.find((c) => c.host === session?.profile.host)?.updates) ?? 0, helperTick, helperRestarting, gameCheck, dumpChecks,
    version: shell.version, settings, status, connecting, jobs: queue.jobs, queuePaused: queue.paused, helperBundled: !!bundle,
    awake: awakeState(),
    helperUpdate: session && !offered.has(session.profile.host) ? outdated : null,
    helperOffer: !!bundle && lacksHelper && !!session && !offered.has(session.profile.host) && !consoles.find((c) => c.host === session?.profile.host)?.noHelperOffer,
    consoles: consoles.map((c) => ({ host: c.host, name: c.name, paired: !!c.token, lastSeen: c.lastSeen })),
  });
  queue.on("change", changed);
  queue.on("change", noteJobs);
  queue.on("finished", (j) => { if (j.state === "done" && j.group?.startsWith("dumps:") && /\.(nup|xci|tar)$/i.test(j.local)) { checkDump(j.local); changed(); } });
  queue.on("change", sweep);
  // Folders that an earlier run left. Those of paused transfers are still needed.
  void (async () => { for (const d of ["mod-stage", "sent-archives"]) for (const n of await readdir(join(shell.dataDir, d)).catch(() => [])) { const p = join(shell.dataDir, d, n); if (!queue.jobs.some((j) => j.local.startsWith(p) && !["done", "skipped"].includes(j.state))) await rm(p, { recursive: true, force: true }); } })().catch(() => {});
  const bundleRead = readBundle(shell.helperDir).then((b) => { bundle = b; changed(); }, (e: Error) => log("no helper in this app", errorOf(e)));

  let refreshing: Session | null = null;
  let usb: UsbTunnel | null = null;
  let extrasAdded: { host: string; files: string[] } | null = null;
  /** Once the helper runs, use it: the app that this connection needs may close on the console. */
  let helperRefused: Session | null = null;
  const toHelper = async (s: Session): Promise<boolean> => {
    const { host } = s.profile, saved = consoles.find((c) => c.host === host);
    const free = (): boolean => session === s && !connecting && queue.idle && !kaihen.job && !mods.job && !task && !scanning;
    if (s.kind === "nx2d" || settings.prefer !== "auto" || !saved?.token || helperRefused === s || !free() || !(await portOpen(host, s.ports.nx2d, 1200))) return false;
    // An install or a deletion holds the queue: try again at the next check.
    return queue.hold(() => change(s, saved, () => session === s && !connecting && !kaihen.job && !mods.job && !task && !scanning)).catch((e: Error) => { if (/^Wait for the transfers/.test(e.message)) return false; throw e; });
  };
  const usualKey = join(shell.home, ".ssh", "id_ed25519"), ownKey = join(shell.dataDir, "ssh", "id_ed25519");
  /** This computer's public key. Without one at the usual place the app makes one of its own, and leaves ~/.ssh alone. */
  const publicKey = async (): Promise<string> => {
    const file = `${settings.sshKeyPath}.pub`, key = await readFile(file, "utf8").catch(() => null);
    if (key) return key;
    if (settings.sshKeyPath !== usualKey && settings.sshKeyPath !== ownKey) throw new Error(`There is no public key at ${file}. Make one with ssh-keygen, or choose another key in Settings.`);
    const own = await readFile(`${ownKey}.pub`, "utf8").catch(() => null) ?? await makeKey(ownKey);
    settings = { ...settings, sshKeyPath: ownKey };
    settingsStore.save(settings);
    log("uses an SSH key of its own", { file: ownKey });
    return own;
  };
  /** Lets this computer in over SSH, once for each console. What it is part of does not fail with it. */
  const pair = async (t: Transport, host: string): Promise<void> => {
    const p = profile(host);
    if (p.sshPaired) return;
    try {
      log("SSH pairing", { host, done: await pairSsh(t, await publicKey()) });
      p.sshPaired = true;
      consoleStore.save(consoles);
      helperTick++;
    } catch (e) { log("SSH pairing", errorOf(e)); }
  };
  const change = async (s: Session, saved: ConsoleProfile, free: () => boolean): Promise<boolean> => {
    const { host } = s.profile, n = new Session(saved, "nx2d", { ...s.ports });
    try {
      await n.open();
      const now = await n.status(), h = bundle ? await helperState(await n.main(), bundle).catch(() => null) : null;
      if (!free()) { await n.close(); return false; }
      session = n; status = now; lacksHelper = false; current = null;
      outdated = h?.change === "update" && h.installed && bundle ? { from: h.installed.version, to: bundle.version } : null;
      log("changed to the helper", { host });
      await n.main().then((t) => pair(t, host)).catch((e: Error) => log("SSH pairing", errorOf(e)));
    } catch (e) { helperRefused = s; await n.close(); throw e; } finally { if (refreshing === s) refreshing = null; }
    await s.close();
    await keepAwake(n).catch((e: Error) => log("keep awake", errorOf(e)));
    changed();
    return true;
  };
  const refresh = async (): Promise<void> => {
    if (!session || refreshing === session) return; // a sleeping console takes longer to give up on than the time between two checks
    const s = refreshing = session;
    try { if (await toHelper(s)) return; } catch (e) { log("change to the helper", errorOf(e)); }
    try { const r = await s.check(); if (session === s) { status = r; lost = false; } await keepAwake(s); } catch (e) { log("connection lost", errorOf(e)); if (session === s) lost = true; if (session === s && status) status = { ...status, note: s.cable && !s.cable.link ? "The USB cable is not connected, or nx2upload Companion was closed on the console. This app keeps trying." : "The console does not answer. It may be asleep, or in airplane mode. This app keeps trying. To use a cable instead, open nx2upload Companion on the console and plug it in." }; }
    finally { if (refreshing === s) refreshing = null; }
    changed();
    void toCable();
    if (session === s) void toNetwork(s);
    if (session === s && !lost && !busy()) void saves(false).catch(() => {}); // a save made since then, every ten minutes
    if (session === s && !lost && !busy()) void fromConsole();
    if (session === s && !lost && !busy() && Date.now() - updatesAt > 3_600_000) lookForUpdates(); // the number in the menu stays right
  };
  /** Plugging the cable in is the wish to use it: once each time, and never away from another console or from work in progress. */
  let lost = false, plugged = false, phase = "none", connects = 0; // connects: also counts Disconnect, so that a later try never undoes what the user did
  const usbChanged = (): void => {
    const now = usb?.state.phase ?? "none";
    if (now === "ready" && phase !== "ready") { plugged = true; void toCable(); }
    if (now !== "ready" && phase === "ready" && session?.cable) void refresh(); // says so at once
    phase = now;
    changed();
  };
  /** again: how often it may still try. Right after the plug goes in, the helper can be just starting. */
  const toCable = async (again = 4): Promise<void> => {
    const token = usb?.link?.token;
    if (!plugged || !token || connecting || busy()) return;
    if (session && !session.cable && session.profile.token !== token && (session.profile.token || !lost)) return;
    plugged = false;
    if (session?.cable) return; // it goes on by itself
    log("changes to the cable", { from: session ? "network" : "nothing", lost });
    const from = session, asked = connects;
    await api.connect("usb").catch((e: Error) => {
      log("change to the cable", { ...errorOf(e), again });
      if (again > 0) setTimeout(() => { if (connects === asked + 1 && session === from && usb?.link?.token === token) { plugged = true; void toCable(again - 1); } }, 1500).unref();
    });
  };
  const NEAR = 1200;
  /** Is this console on the network now? It may have another address than last time: then that one is used from now on. */
  const onNetwork = async (p: ConsoleProfile): Promise<void> => {
    if (await portOpen(p.host, DEFAULT_PORTS.nx2d, NEAR)) return;
    const far = (await reach(p.host, DEFAULT_PORTS, NEAR)), here = far.mine.join(", ");
    if (Object.values(far.services).some(Boolean)) return;
    throw new Error(!far.mine.length ? "This computer is not on a network. Connect it to the console's Wi-Fi, or plug the cable in again."
      : far.sameNetwork === false ? `The console was last at ${p.host}, but this computer is at ${here}, on another network. Connect both to the same Wi-Fi, or plug the cable in again.`
        : far.console === "yes" ? `The console answers at ${p.host}, but the helper does not run. Open nx2upload Companion on it.`
          : `The console does not answer at ${p.host}. Turn on its Wi-Fi (airplane mode turns it off), or plug the cable in again.`);
  };
  /** The cable is out: goes on over the network by itself, as soon as the console is there. */
  const toNetwork = async (s: Session): Promise<void> => {
    const { host } = s.profile;
    if (!s.cable || s.cable.link || host.startsWith("usb-") || connecting || busy() || !(await portOpen(host, DEFAULT_PORTS.nx2d, NEAR))) return;
    if (session !== s || s.cable.link || connecting || busy()) return;
    log("changes to the network", { host });
    await api.connect(host).catch((e: Error) => log("change to the network", errorOf(e)));
  };
  /** A console that was first known by its cable and then by its address is one console. */
  const oneEach = (): void => {
    for (const c of consoles.filter((x) => x.host.startsWith("usb-") && x.token && x.host !== session?.profile.host)) {
      const same = consoles.find((x) => !x.host.startsWith("usb-") && x.token === c.token);
      if (!same) continue;
      if (UNNAMED.includes(same.name) && !UNNAMED.includes(c.name)) same.name = c.name; // a name that the user gave stays
      same.sshPaired ??= c.sshPaired; same.noHelperOffer ??= c.noHelperOffer; same.lastSeen = Math.max(same.lastSeen, c.lastSeen);
      consoles.splice(consoles.indexOf(c), 1);
    }
  };
  oneEach();
  /** Waits for a helper that started after this time. */
  const helperReturns = async (s: Session, from: number, limit = 40_000): Promise<void> => {
    while (session === s && Date.now() - from < limit) {
      await new Promise((r) => setTimeout(r, 500));
      if (!(await s.helperAnswers(1000))) continue;
      const now = await Promise.race([s.status().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
      if (session !== s || now?.uptimeMs == null || now.uptimeMs > Date.now() - from + 1000) continue;
      status = now;
      log("the helper is back", { version: now.helper?.version, ms: Date.now() - from });
      await keepAwake(s).catch((e: Error) => log("keep awake", errorOf(e)));
      return;
    }
    if (session === s) throw new Error("The helper was restarted and does not answer yet. If it stays away, open nx2upload Companion on the console.");
  };
  let awakeCode = 0;
  const keepAwake = async (s: Session): Promise<void> => {
    if (!settings.stayAwake || !status?.helper?.awake || session !== s) return;
    const t = await s.main();
    if (!(t instanceof Nx2dClient)) return;
    const code = await t.stayAwake();
    if (code !== awakeCode) log("keep awake", { code });
    awakeCode = code;
  };
  const awakeState = (): AppState["awake"] => !status ? null : !settings.stayAwake ? "off" : status.kind !== "nx2d" ? "link" : !status.helper?.awake ? "old" : awakeCode ? "failed" : "on";
  const profile = (host: string): ConsoleProfile => {
    let p = consoles.find((c) => c.host === host);
    if (!p) consoles.push((p = { host, name: host, token: null, sshKey: null, lastSeen: 0 }));
    return p;
  };
  const drop = async (): Promise<void> => { const s = session; session = null; status = null; current = null; copies = null; lacksHelper = false; outdated = null; meta.clear(); await s?.close(); };
  const tx = (): Promise<Transport> => need().main();
  const withSave = async <T>(id: unknown, f: (t: Nx2dClient, s: GameSave) => Promise<T>): Promise<T> => {
    const t = await need().installer("saves");
    try {
      const s = (await gameSaves(t, savesRoot(settings.backupDir))).find((x) => x.id === str(id, "save"));
      if (!s) throw new Error("This save is not on the console any more.");
      return await f(t, s);
    } finally { await t.close(); }
  };
  const withCard = async <T>(path: unknown, f: (t: Nx2dClient, s: FlowSave) => Promise<T>): Promise<T> => {
    const t = await need().installer("saves");
    try {
      const s = (await flowSaves(t, savesRoot(settings.backupDir))).find((x) => x.path === str(path, "save"));
      if (!s) throw new Error("This save is not on the SD card any more.");
      return await f(t, s);
    } finally { await t.close(); }
  };
  const withSwap = async <T>(path: unknown, f: (t: Nx2dClient, s: SwapSave) => Promise<T>): Promise<T> => {
    const t = await need().installer("saves");
    try {
      const s = (await swapSaves(t, savesRoot(settings.backupDir))).find((x) => x.path === str(path, "save"));
      if (!s) throw new Error("This save is not on the SD card any more.");
      return await f(t, s);
    } finally { await t.close(); }
  };
  const dumpDir = (): string => join(settings.downloadDir, "Game dumps");
  /** Refuses a copy that does not fit, and replaces an earlier copy only when the user agreed. */
  const roomFor = async (targets: string[], bytes: number, replace: boolean): Promise<void> => {
    if (!replace) for (const x of targets) if (await stat(x).then(() => true, () => false)) throw new Error(`EXISTS ${x}`);
    await mkdir(dumpDir(), { recursive: true });
    const s = await statfs(dumpDir());
    if (bytes > s.bavail * s.bsize) throw new Error("This computer does not have enough free space.");
  };

  // ---- scripts and agents ----
  const agentStore = new JsonStore<{ token: string }>(shell.dataDir, "agent.json", { token: "" });
  let agentToken = agentStore.load().token;
  const packStore = new JsonStore<{ token: string }>(shell.dataDir, "card.json", { token: "" });
  const newToken = (): void => { agentToken = randomBytes(24).toString("base64url"); agentStore.save({ token: agentToken }); };
  /** s2xfer carries one command at a time, so a question must not cut into a transfer. */
  const quiet = async (): Promise<Transport> => { if (status?.kind === "s2xfer" && !queue.idle) throw new Error("A transfer is running, and this connection does one thing at a time. Try again later."); return tx(); };
  const open = (p: string): string => { assertSdPath(p); if (isClosed(p)) throw new Error("That is not open to programs."); return p; };
  const tools: Tool[] = [
    { name: "status", about: "The console: address, connection, free space, server, note.", run: async () => (status ? { connected: true, ...status } : { connected: false }) },
    { name: "transfers", about: "The transfer list with progress and errors.", run: async () => ({ paused: queue.paused, transfers: queue.jobs.slice(-500).map((j) => ({ kind: j.kind, remote: j.remote, size: j.size, done: j.done, state: j.state, error: j.error, bytesPerSecond: Math.round(j.rate) })) }) },
    { name: "list_folder", about: "Files and folders in one folder of the SD card.", args: { path: { about: "Absolute SD path, for example /switch" } }, run: async (a) => (await (await quiet()).list(open(a.path))).filter((e) => !isClosed(joinSd(a.path, e.name))).map((e) => ({ name: e.name, folder: e.type === EntryType.Dir, size: e.size })) },
    { name: "read_text", about: "A text file on the SD card, up to 256 KB.", args: { path: { about: "Absolute SD path" } }, run: async (a) => { const b = await readSmall(await quiet(), open(a.path), TEXT_MAX); if (b.includes(0)) throw new Error("This is not a text file."); return { path: a.path, text: b.toString("utf8") }; } },
    { name: "homebrew", about: "Homebrew apps and dumps found in the library folders.", run: async () => scan(await quiet(), settings.libraryFolders) },
    { name: "plugins", about: "kaiHEN plugins, whether they are on, and what they reported at the last start.", run: async () => listPlugins(await quiet()) },
    { name: "trash", about: "What is in the trash of the SD card.", run: async () => listTrash(await quiet()) },
  ];
  const agent = new Agent(tools, () => agentToken, shell.version, shell.agentPort);
  const agentSwitch = async (on: boolean): Promise<void> => { if (on) { if (!agentToken) newToken(); await agent.start(); } else await agent.stop(); changed(); };
  if (settings.agent) void agentSwitch(true);

  // ---- files on their way to the desktop ----
  const dragRoot = join(shell.dataDir, "drag-out"), drags = new Map<string, { group: string; files: string[] }>();
  if (queue.jobs.some((j) => j.group?.startsWith("drag:"))) queue.jobs = queue.jobs.filter((j) => !j.group?.startsWith("drag:"));
  void rm(dragRoot, { recursive: true, force: true }).catch(() => {});

  const api = {
    getState: async () => state(),
    updateCheck: async () => updater.check(),
    updateInstall: async () => updater.install(),
    updateCancel: async () => updater.cancel(),
    refresh,
    discover: async (): Promise<{ found: Found[]; networks: string[] }> => {
      const found = (await Promise.all([discover(1800), findByAddress()])).flat(), networks = searched();
      log("search", { networks, found: found.map((f) => `${f.host} ${f.service}:${f.port}`) });
      return { found, networks };
    },

    connect: async (h: unknown) => {
      const to = parseAddress(str(h, "address")), link = /^usb(-|$)/.test(to.host) ? usb?.link ?? null : undefined; // undefined: over the network
      if (connecting) throw new Error("already connecting");
      if (kaihen.job) throw new Error("Wait until kaiHEN is replaced.");
      if (link === null) throw new Error("No console answers at the USB cable. Open nx2upload Companion on the console and connect the cable at its bottom.");
      if (link && !link.token) throw new Error("The helper is not on this console's SD card yet. Put it there over Wi-Fi or with the SD card, as described below.");
      if (link && session && !queue.idle) throw new Error("Wait for the transfers to end, then change to the cable.");
      // The same console may be known from the network: its helper has the same token.
      const host = link ? consoles.find((c) => c.token === link.token)?.host ?? `usb-${createHash("sha256").update(link.token).digest("hex").slice(0, 8)}` : to.host;
      connecting = host;
      connects++;
      changed();
      // From a cable that was pulled out to the network: the page stays, and the old connection ends only when the new one works.
      const stay = !link && session?.cable && session.profile.host === host ? session : null;
      try {
        await ready;
        if (stay) await onNetwork(stay.profile);
        await drop();
        const known = consoles.find((c) => c.host === host);
        const p = known ?? { host, name: UNNAMED[link ? 1 : 0], token: link?.token ?? null, sshKey: null, lastSeen: 0 };
        const s = new Session(p, settings.prefer, to.ports(p.ftpPort), sw2Passwords.get(host) ?? null, packStore.load().token || null, link ? usb : null);
        await s.open();
        session = s;
        lost = false;
        status = await s.status();
        await keepAwake(s).catch((e: Error) => log("keep awake", errorOf(e)));
        lacksHelper = await s.main().then(helperMissing).catch(() => false);
        await bundleRead;
        const h = lacksHelper || !bundle ? null : await s.main().then((t) => helperState(t, bundle)).catch(() => null);
        outdated = h?.change === "update" && h.installed && bundle ? { from: h.installed.version, to: bundle.version } : null;
        // Known by the cable only: over the network the same helper is found by this token.
        if (link && !known && !packStore.load().token) packStore.save({ token: link.token });
        const saved = profile(host);
        Object.assign(saved, p, { lastSeen: Date.now() });
        if (s.ports.ftp === DEFAULT_PORTS.ftp) delete saved.ftpPort; else saved.ftpPort = s.ports.ftp;
        oneEach();
        consoleStore.save(consoles);
        if (status.kind === "nx2d") await pair(await s.main(), host);
        savesAt = 0;
        void saves(false).catch(() => {}); // the next connection tries again
      } catch (e) { if (!stay || session !== stay) await drop(); throw e; } finally { connecting = null; changed(); void toCable(); }
    },
    /** How far the way to a console works. */
    reach: async (h: unknown): Promise<Reach> => { const to = parseAddress(str(h, "address")); return reach(to.host, to.ports(consoles.find((c) => c.host === to.host)?.ftpPort)); },
    agentInfo: async (): Promise<{ token: string }> => ({ token: agentToken }),
    agentToken: async (): Promise<{ token: string }> => { newToken(); return { token: agentToken }; },
    sw2Password: async (h: unknown, p: unknown) => { sw2Passwords.set(hostOf(h), str(p, "password")); },
    disconnect: async () => { if (mods.job) throw new Error("Wait until the mod is finished."); if (kaihen.job) throw new Error("Wait until kaiHEN is replaced."); if (!queue.idle) queue.pauseAll(); plugged = false; connects++; await drop(); changed(); },
    forget: async (h: unknown) => {
      const i = consoles.findIndex((c) => c.host === h);
      if (session?.profile.host === h) await drop();
      libCache.forget(str(h, "address"));
      if (i >= 0) consoles.splice(i, 1);
      consoleStore.save(consoles);
      changed();
    },
    renameConsole: async (h: unknown, name: unknown) => { const c = consoles.find((x) => x.host === h); if (c) c.name = str(name, "name").slice(0, 60); hideConsoles(); consoleStore.save(consoles); changed(); },

    // ---- files ----
    list: async (p: unknown): Promise<DirEntry[]> => (await tx()).list(str(p, "path")),
    fileTimes: async (p: unknown): Promise<FileTimes> => (await (await quiet()).times?.(str(p, "path"))) ?? { made: null, saved: null },
    check: async (paths: unknown, op: "write" | "remove"): Promise<Verdict> => {
      const v = strs(paths, "path").map((p) => checkChange(p, op === "remove" ? "remove" : "write"));
      return v.find((x) => x.level === "deny") ?? v.find((x) => x.level === "confirm") ?? { level: "ok" };
    },
    mkdir: async (p: unknown, ok?: unknown) => { requireAllowed(str(p, "path"), "write", ok === true); await (await tx()).mkdir(p as string); },
    /** Moves to the trash on the card. Returns what undoes it. */
    trash: async (paths: unknown, ok?: unknown): Promise<{ id: string; moved: number }> => {
      const list = strs(paths, "path");
      for (const p of list) requireAllowed(p, "remove", ok === true);
      return moveToTrash(await tx(), list);
    },
    trashList: async (): Promise<Trashed[]> => listTrash(await tx()),
    trashUndo: async (id: unknown, ok?: unknown): Promise<number> => undo(await tx(), str(id, "id"), (p) => requireAllowed(p, "write", ok === true)),
    trashRestore: async (key: unknown, ok?: unknown): Promise<string> => restore(await tx(), str(key, "item"), (p) => requireAllowed(p, "write", ok === true)),
    trashEmpty: async (keys?: unknown) => purge(await tx(), keys === undefined || keys === null ? null : strs(keys, "item")),
    remove: async (paths: unknown, ok?: unknown) => {
      const list = strs(paths, "path");
      for (const p of list) requireAllowed(p, "remove", ok === true); // all, before the first is deleted
      const t = await tx();
      for (const p of list) await t.del(p, true);
    },
    rename: async (a: unknown, b: unknown, ok?: unknown) => {
      const from = str(a, "path"), to = str(b, "path");
      requireAllowed(from, "remove", ok === true);
      requireAllowed(to, "write", ok === true);
      const t = await tx();
      if (from.toLowerCase() !== to.toLowerCase() && (await t.stat(to)).type !== EntryType.Missing) throw new Error(`${to} already exists.`);
      await t.rename(from, to);
    },
    /** Moves files and folders into another folder on the card. All is checked before the first moves. */
    move: async (paths: unknown, folder: unknown, ok?: unknown): Promise<Array<[string, string]>> => {
      const list = strs(paths, "path"), to = str(folder, "folder"), t = await tx();
      const plan = list.map((p): [string, string] => [p, joinSd(to, basenameSd(p))]);
      if (new Set(plan.map(([, b]) => b.toLowerCase())).size !== plan.length) throw new Error("Two of these have the same name.");
      for (const [a, b] of plan) {
        requireAllowed(a, "remove", ok === true);
        requireAllowed(b, "write", ok === true);
        if (`${to}/`.toLowerCase().startsWith(`${a}/`.toLowerCase())) throw new Error(`${a} cannot be moved into itself.`);
      }
      if (to !== "/" && (await t.stat(to)).type !== EntryType.Dir) throw new Error(`${to} is not a folder.`);
      for (const [, b] of plan) if ((await t.stat(b)).type !== EntryType.Missing) throw new Error(`${b} already exists. Nothing was moved.`);
      const done: Array<[string, string]> = [];
      for (const [a, b] of plan) { try { await t.rename(a, b); done.push([a, b]); } catch (e) { throw new Error(`${done.length} of ${plan.length} moved. ${a}: ${(e as Error).message}`); } }
      return done;
    },
    copy: async (a: unknown, b: unknown) => { requireAllowed(str(b, "path"), "write", false); await (await tx()).copy(str(a, "path"), b as string); },
    hash: async (p: unknown): Promise<string> => { const t = await need().forTransfer(); if (t.sha256) return `SHA-256 ${await t.sha256(str(p, "path"))}`; const h: HashResult = await t.hash(str(p, "path")); return `CRC-32 ${h.crc32.toString(16).padStart(8, "0")}, ${h.size} bytes`; },
    readText: async (p: unknown): Promise<string> => {
      const b = await readSmall(await tx(), str(p, "path"), TEXT_MAX);
      if (b.includes(0)) throw new Error("This is not a text file.");
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b); // refuses what saving would damage
    },
    /** What the panel beside a file shows of it: a picture as a data address, or how a text begins. null: nothing to show. */
    filePreview: async (p: unknown): Promise<{ picture: string } | { text: string; more: boolean } | null> => {
      const path = str(p, "path");
      if (isClosed(path) && !/^\/nintendo\/album\//i.test(path)) return null; // keys and passwords of this app
      if (PICTURE_FILE.test(path)) {
        const b = await readSmall(await tx(), path, 16 * 1024 * 1024), png = b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        return png || (b[0] === 0xff && b[1] === 0xd8) ? { picture: `data:image/${png ? "png" : "jpeg"};base64,${b.toString("base64")}` } : null;
      }
      if (!TEXT_FILE.test(path)) return null;
      const t = await tx(), s = await t.stat(path), n = Math.min(s.size, 8192), b = s.type === EntryType.File && n ? await t.readRange(path, 0, n) : Buffer.alloc(0);
      return b.includes(0) ? null : { text: new TextDecoder().decode(b, { stream: s.size > n }), more: s.size > n };
    },
    writeText: async (p: unknown, text: unknown, ok?: unknown) => {
      requireAllowed(str(p, "path"), "write", ok === true);
      const b = Buffer.from(String(text));
      if (b.length > TEXT_MAX) throw new Error("The text is too long.");
      await writeSmall(await tx(), p as string, b);
    },

    // ---- transfers ----
    pick: async (kind: unknown) => shell.pick(kind === "folder" ? "folder" : "files"),
    /** What sending these would change on the card, and the room it takes. */
    preview: async (locals: unknown, dir: unknown): Promise<Preview> => {
      const l = strs(locals, "files");
      if (!l.every(isAbsolute)) throw new Error("bad local path");
      assertSdPath(str(dir, "folder"));
      return queue.preview(need().profile.host, l, dir as string);
    },
    upload: async (locals: unknown, dir: unknown, conflict: Conflict, ok?: unknown) => {
      const l = strs(locals, "files");
      if (!l.every(isAbsolute)) throw new Error("bad local path");
      assertSdPath(str(dir, "folder"));
      return queue.upload(need().profile.host, l, dir as string, conflict, ok === true);
    },
    /** Unpacks archives here and sends what is inside into the folder. */
    sendUnpacked: async (locals: unknown, dir: unknown, conflict: Conflict, ok?: unknown): Promise<number> => {
      const l = strs(locals, "files"), host = need().profile.host, group = `unpacked:${randomUUID()}`, root = join(shell.dataDir, "sent-archives", group.slice(9));
      if (!l.every((x) => isAbsolute(x) && ARCHIVE.test(x))) throw new Error("Choose archives only.");
      assertSdPath(str(dir, "folder"));
      try {
        const tops = await longTask("Unpacking", async (signal, say) => {
          const out: string[] = [];
          for (const [i, a] of l.entries()) { say(basename(a)); const d = join(root, String(i)); await unpack(a, d, signal); const inner = await innerFolder(d, a); for (const n of inner === d ? await readdir(d) : [basename(inner)]) out.push(join(inner === d ? d : join(inner, ".."), n)); }
          return out;
        });
        if (new Set(tops.map((x) => basename(x).toLowerCase())).size !== tops.length) throw new Error("Two of the archives hold the same names. Send them one by one.");
        unpacked.set(group, root);
        return await queue.upload(host, tops, dir as string, conflict, ok === true, group);
      } catch (e) { unpacked.delete(group); if (!queue.jobs.some((j) => j.group === group)) await rm(root, { recursive: true, force: true }); throw e; }
    },
    download: async (remotes: unknown, conflict: Conflict, to?: unknown) => {
      if (to !== undefined && to !== null && !isAbsolute(str(to, "folder"))) throw new Error("Use a full path.");
      return queue.download(need().profile.host, await tx(), strs(remotes, "files"), typeof to === "string" ? to : settings.downloadDir, conflict);
    },
    /** One folder of this computer, for the second pane. Without a path: the last used or the home folder. */
    localList: async (d?: unknown): Promise<{ dir: string; parent: string | null; free: number | null; roots: string[]; items: LocalEntry[] }> => {
      const dir = typeof d === "string" && d ? d : shell.home;
      if (!isAbsolute(dir)) throw new Error("Use a full path.");
      const items = (await Promise.all((await readdir(dir, { withFileTypes: true })).filter((e) => !e.name.startsWith(".") && (e.isDirectory() || e.isFile())).map(async (e): Promise<LocalEntry | null> => {
        const path = join(dir, e.name);
        return e.isDirectory() ? { name: e.name, path, dir: true, size: 0 } : stat(path).then((x) => ({ name: e.name, path, dir: false, size: x.size }), () => null);
      }))).filter((x): x is LocalEntry => x !== null).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
      return { dir, parent: dirname(dir) === dir ? null : dirname(dir), free: await freeIn(dir), roots: [shell.home, shell.downloads, shell.documents, folderOf(settings) ?? settings.downloadDir, parse(dir).root], items };
    },
    /** Hands a copy of these files to the system's drag and drop, or fetches the copy first. */
    dragOut: async (remotes: unknown): Promise<"dragging" | "fetching"> => {
      const list = strs(remotes, "files"), key = JSON.stringify(list), had = drags.get(key);
      if (!shell.startDrag) throw new Error("Not available here.");
      if (had) {
        const jobs = queue.jobs.filter((j) => j.group === had.group);
        if (jobs.some((j) => !["done", "skipped", "failed", "paused"].includes(j.state))) return "fetching";
        if ((await Promise.all(had.files.map((f) => stat(f).then(() => true, () => false)))).every(Boolean) && !jobs.some((j) => j.state !== "done" && j.state !== "skipped")) { drags.delete(key); shell.startDrag(had.files); return "dragging"; }
      }
      const group = `drag:${randomUUID()}`, dir = join(dragRoot, group.slice(5));
      await queue.download(need().profile.host, await tx(), list, dir, "replace", group);
      drags.set(key, { group, files: list.map((p) => join(dir, safeLocalName(basename(p)))) });
      return "fetching";
    },
    queue: async (op: unknown, id?: unknown) => {
      if (op === "pauseAll") queue.pauseAll(); else if (op === "resumeAll") queue.resumeAll(); else if (op === "clear") queue.clearFinished();
      else if (op === "pause") queue.pause(str(id, "id")); else if (op === "resume") queue.resume(str(id, "id")); else if (op === "next") queue.next(str(id, "id")); else if (op === "remove") queue.remove(str(id, "id"));
      else throw new Error("unknown queue command");
    },

    // ---- library ----
    /** Reads the card. fresh: names and icons too. */
    library: async (fresh?: unknown): Promise<LibraryItem[]> => {
      const of = need(), dirs = settings.libraryFolders, folders = dirs.join("\n");
      if (fresh === true) meta.clear();
      if (scanning?.of === of && scanning.folders === folders) return scanning.run;
      const run = (async () => { const items = (await scan(await of.main(), dirs)).filter((i) => i.path.toLowerCase() !== "/switch/nx2upload/nx2-game.nro"); // the loader opens through Play only
        libCache.put(of.profile.host, dirs, items); return items; })();
      const mine = (scanning = { of, folders, run });
      try { return await run; } finally { if (scanning === mine) scanning = null; }
    },
    /** What the card held last time, at once. */
    libraryLast: async (): Promise<{ items: LibraryItem[]; at: number } | null> => libCache.get(need().profile.host, settings.libraryFolders),
    nroLast: async (p: unknown, n: unknown): Promise<NroMeta | null> => libCache.meta(need().profile.host, str(p, "path"), Number(n)),
    nroMeta: async (p: unknown, size: unknown): Promise<NroMeta | null> => {
      const { host } = need().profile, m = await nroMeta(await tx(), str(p, "path"), Number(size));
      libCache.putMeta(host, str(p, "path"), Number(size), m);
      return m;
    },
    /** Through nx2upload Companion, which has to be open there. */
    openApp: async (p: unknown): Promise<Opened> => { const t = await tx(); return openOnConsole(t, str(p, "path")); },

    // ---- homebrew ----
    store: async (force?: unknown): Promise<Storefront> => store.store(force === true),
    /** What changed in an app since the version on the console. */
    storeNotes: async (k: unknown, since: unknown) => store.releaseNotes(str(k, "app"), typeof since === "string" ? since : ""),
    storeIcon: async (k: unknown): Promise<string | null> => store.icon(str(k, "app")),
    storeSources: async (): Promise<SourceState[]> => store.sources(),
    storeSource: async (op: unknown, v: unknown, on?: unknown): Promise<SourceState | void> => {
      if (op === "add") return store.addSource(str(v, "address"));
      if (op === "remove") return store.removeSource(str(v, "source"));
      if (op === "set") return store.setSource(str(v, "source"), on === true);
      throw new Error("unknown source command");
    },
    storeInstall: async (k: unknown, ok?: unknown, unverified?: unknown) => store.install(str(k, "app"), need().profile.host, await tx(), ok === true, unverified === true),
    /** Adds an app's plugins and libraries, which the app's own install leaves out. extrasUndo takes away what the last one added. */
    storeExtras: async (k: unknown, ok?: unknown): Promise<string[]> => {
      if (ok !== true) throw new Error("This needs your confirmation.");
      const host = need().profile.host, files = await store.extras(str(k, "app"), await tx(), (f) => queue.hold(f));
      extrasAdded = { host, files };
      log("files of an app were added", { app: k, files });
      return files;
    },
    storeExtrasUndo: async (): Promise<void> => {
      const x = extrasAdded;
      if (!x || x.host !== need().profile.host) throw new Error("There is nothing to undo.");
      const t = await tx();
      await queue.hold(() => takeAway(t, x.files));
      extrasAdded = null;
    },
    storeCancel: async (k: unknown) => store.cancel(str(k, "app")),
    storeInstalled: async (): Promise<Installed[]> => {
      updatesAt = Date.now();
      const s = need(), t = await tx(), l = await store.installed(t);
      if (queue.idle) await store.linkSure(t, l).catch((e: Error) => log("apps on the card were not noted", errorOf(e)));
      const n = l.filter((a) => a.state === "update" && !a.manual).length;
      const p = consoles.find((c) => c.host === s.profile.host);
      if (p && p.updates !== n) { p.updates = n; consoleStore.save(consoles); changed(); }
      if (queue.idle && s.kind === "nx2d") void store.toCard(s.profile.host, () => { if (session !== s) throw new Error("Not connected"); return s.main(); }).catch((e: Error) => log("the list for Companion's Store was not sent", errorOf(e)));
      return l;
    },
    storeAdopt: async (items: unknown): Promise<number> => { if (!Array.isArray(items) || !items.length) throw new Error("missing apps"); return store.adopt(await tx(), items.map((i: { path?: unknown; key?: unknown }) => ({ path: str(i?.path, "path"), key: str(i?.key, "app") }))); },
    storeUninstall: async (p: unknown, ok?: unknown) => { if (!queue.idle) throw new Error("Wait for the transfers to finish first."); await store.uninstall(await tx(), str(p, "app"), ok === true); },
    openLink: async (v: unknown) => { const u = webUrl(v); if (!u) throw new Error("not a web address"); await shell.openLink(u.href); },

    // ---- games ----
    games: async (): Promise<GamesState> => gamesState(await tx()),
    gamesInspect: async (locals: unknown): Promise<Dump[]> => Promise.all(strs(locals, "files").map((l) => { if (!isAbsolute(l)) throw new Error("bad local path"); return inspect(l); })),
    /** Checks every dump first, so that a damaged one stops the lot before anything is sent. */
    gamesSend: async (locals: unknown): Promise<number> => {
      if (gameAbort) throw new Error("Another check is running.");
      const host = need().profile.host, list = await api.gamesInspect(locals);
      const bad = list.find((d) => d.error);
      if (bad) throw new Error(`${bad.name}: ${bad.error}`);
      if (new Set(list.map((d) => d.name.toLowerCase())).size !== list.length) throw new Error("Two files have the same name.");
      const abort = (gameAbort = new AbortController());
      try {
        let shown = 0;
        for (const d of list) {
          gameCheck = { name: d.name, done: 0, total: d.size };
          changed();
          await verify(d.local, (done, total) => { gameCheck = { name: d.name, done, total }; if (Date.now() - shown > 250) { shown = Date.now(); changed(); } }, abort.signal);
        }
        const t = await tx();
        if (need().profile.host !== host) throw new Error("The console changed during the check.");
        const folder = await dumpFolder(t), free = status?.freeBytes ?? null;
        const there = new Map((await gamesState(t)).dumps.map((x) => [basename(x.path).toLowerCase(), x.size]));
        const bytes = list.reduce((n, d) => n + (there.get(d.name.toLowerCase()) === d.size ? 0 : d.size), 0);
        if (free !== null && bytes > free) throw new Error("The SD card does not have enough free space.");
        return await queue.upload(host, list.map((d) => d.local), folder, "skip-same-size", false, `games:${Date.now()}`);
      } catch (e) { if (abort.signal.aborted) return 0; throw e; } finally { gameAbort = null; gameCheck = null; changed(); }
    },
    gamesCancel: async () => { gameAbort?.abort(); },

    // ---- save data ----
    /** Home: the console's own. Card: what nx2-flow and BreRun keep. Swap: SeedSwap's. null: this connection cannot do it. */
    gameSaves: async (): Promise<{ home: GameSave[]; card: FlowSave[]; swap: SwapSave[] } | null> => {
      if (need().kind !== "nx2d") return null;
      let t: Nx2dClient;
      try { t = await need().installer("saves"); } catch (e) { if (/too old/.test((e as Error).message)) return null; throw e; }
      try {
        const root = savesRoot(settings.backupDir), home = await gameSaves(t, root), card = await flowSaves(t, root), swap = await swapSaves(t, root);
        hide([...home, ...card, ...swap].map((x) => x.user), "<user>");
        return { ...withContent(home, card, seenSaves.load()), swap };
      } finally { await t.close(); }
    },
    saveBackup: async (id: unknown): Promise<string> => withSave(id, async (t, s) => backupSave(t, savesRoot(settings.backupDir), s)),
    saveRestore: async (id: unknown, file: unknown): Promise<void> => {
      const f = str(file, "backup");
      if (!isAbsolute(f) || !/\.zip$/i.test(f)) throw new Error("Choose a ZIP with a save in it.");
      await withSave(id, async (t, s) => { log("save is replaced", { app: s.app, id: s.id, file: f }); await restoreSave(t, s.id, f); });
    },
    /** Deletes a save. The console's own is backed up on this computer first, and the helper keeps a copy too. */
    saveDelete: async (id: unknown): Promise<void> => withSave(id, async (t, s) => {
      if (s.fixed) throw new Error("This save starts kaiHEN and is never deleted.");
      await backupSave(t, savesRoot(settings.backupDir), s);
      log("save is deleted", { app: s.app, id: s.id });
      await t.saveClear(s.id);
    }),
    cardSaveBackup: async (path: unknown): Promise<string> => withCard(path, async (t, s) => backupFlow(t, savesRoot(settings.backupDir), s)),
    cardSaveDelete: async (path: unknown): Promise<void> => withCard(path, async (t, s) => { log("save on the card is deleted", { app: s.app, path: s.path, to: await dropFlow(t, s) }); }),
    /** id: the save on HOME that it replaces. */
    cardSaveHome: async (path: unknown, id: unknown): Promise<void> => withCard(path, async (t, s) => {
      const to = (await t.saves()).find((x) => x.id === str(id, "save"));
      if (!to || to.app.toLowerCase() !== s.app) throw new Error("That save is not of this game.");
      if (to.fixed) throw new Error("This save starts kaiHEN and is never replaced.");
      log("save goes to HOME", { app: s.app, path: s.path, id: to.id });
      await t.saveFrom(to.id, s.path);
    }),
    saveUndo: async (id: unknown): Promise<void> => withSave(id, async (t, s) => { log("save restore is undone", { app: s.app, id: s.id }); await undoRestore(t, s.id); }),
    swapSaveBackup: async (path: unknown): Promise<string> => withSwap(path, async (t, s) => backupSwap(t, savesRoot(settings.backupDir), s)),
    swapSaveRestore: async (path: unknown, file: unknown): Promise<void> => {
      const f = str(file, "backup");
      if (!isAbsolute(f) || !/\.zip$/i.test(f)) throw new Error("Choose a ZIP with a save in it.");
      await withSwap(path, async (t, s) => { log("SeedSwap save is replaced", { app: s.app, path: s.path, file: f }); await restoreSwap(t, s.path, f); });
    },

    // ---- games on the HOME Menu, however they came there ----
    /** null: this connection cannot do it. */
    homeGames: async (): Promise<HomeGame[] | null> => {
      if (need().kind !== "nx2d") return null;
      let t: Nx2dClient;
      try { t = await need().installer("games"); } catch (e) { if (/too old/.test((e as Error).message)) return null; throw e; }
      try { return await homeGames(t); } finally { await t.close(); }
    },
    homeGameDelete: async (id: unknown): Promise<void> => {
      const n = str(id, "title ID");
      if (!/^[0-9a-f]{16}$/.test(n)) throw new Error("bad title ID");
      const t = await need().installer("games");
      try { log("game is deleted", { id: n }); await t.gameDelete(n); } finally { await t.close(); }
    },

    // ---- games on the HOME Menu, installed by the helper ----
    /** null: this connection cannot install games. */
    titles: async (): Promise<OwnTitle[] | null> => {
      if (need().kind !== "nx2d") return null;
      let t: Nx2dClient;
      try { t = await need().installer(); } catch (e) { if (/too old/.test((e as Error).message)) return null; throw e; }
      try { return await t.titles(); } finally { await t.close(); }
    },
    installPlan: async (locals: unknown): Promise<InstallFile[]> => Promise.all(strs(locals, "files").map(async (l) => {
      if (!isAbsolute(l)) throw new Error("bad local path");
      try { const p = await planInstall(l); return { local: l, name: basename(l), bytes: p.bytes, error: null, warning: p.warning }; } catch (e) { return { local: l, name: basename(l), bytes: 0, error: (e as Error).message, warning: null }; }
    })),
    /** One after the other. The first failure stops the rest. sure: asked for, to use the system memory. */
    install: async (locals: unknown, storage: unknown, sure?: unknown): Promise<InstallResult[]> => {
      if (gameAbort) throw new Error("Another check or install is running.");
      if (storage !== STORE.sd && storage !== STORE.user) throw new Error("bad storage");
      if (storage === STORE.user && sure !== true) throw new Error("Installing to the system memory was not confirmed.");
      const s = need(), abort = (gameAbort = new AbortController()), done: InstallResult[] = [];
      let shown = 0;
      const show = (g: NonNullable<AppState["gameCheck"]>, force = false): void => { gameCheck = g; if (force || Date.now() - shown > 250) { shown = Date.now(); changed(); } };
      try {
        const plans = await Promise.all(strs(locals, "files").map(planInstall));
        for (const p of plans) {
          show({ name: p.name, done: 0, total: p.bytes }, true);
          await verify(p.local, (n, total) => show({ name: p.name, done: n, total }), abort.signal);
          if (session !== s) throw new Error("The console changed during the check.");
          const t = await s.installer();
          log("install starts", { name: p.name, bytes: p.bytes, storage, files: p.contents.length, ticket: !!p.tik });
          try {
            const r = await installTitle(t, p, storage, (n) => show({ name: p.name, done: n, total: p.bytes, step: n < p.bytes ? "sending" : "finishing" }, n === p.bytes), abort.signal);
            log("installed", { ...r });
            done.push(r);
          } catch (e) { log("install failed", { name: p.name, error: (e as Error).message }); if (!abort.signal.aborted) throw new Error(`${p.name}: ${(e as Error).message}`); throw e; } finally { await t.close(); }
        }
        return done;
      } catch (e) { if (abort.signal.aborted) return done; throw e; } finally { gameAbort = null; gameCheck = null; helperTick++; changed(); }
    },
    titleRemove: async (id: unknown): Promise<void> => {
      const n = str(id, "title");
      if (!/^[0-9a-f]{16}$/.test(n)) throw new Error("bad title");
      if (gameAbort) throw new Error("Wait for the install to finish first.");
      const t = await need().installer();
      log("title is removed", { id: n });
      try { await t.titleRemove(n); } finally { await t.close(); }
    },

    // ---- dumps made on the console ----
    dumps: async (): Promise<DumpShelf> => shelf(await tx()),
    dumpsCopy: async (path: unknown, replace?: unknown): Promise<number> => {
      const t = await tx(), host = need().profile.host, d = (await shelf(t)).dumps.find((x) => x.paths[0] === str(path, "dump"));
      if (!d) throw new Error("That dump is not on the card any more.");
      if (d.finished === false) throw new Error("This dump is not finished. Wait for the console, or dump the game again.");
      const dir = d.title ? join(dumpDir(), safeLocalName(d.title)) : dumpDir();
      await roomFor(d.paths.map((p) => join(dir, safeLocalName(basename(p)))), d.size ?? 0, replace === true);
      return queue.download(host, t, d.paths, dir, "replace", `dumps:${Date.now()}`, { max: 2000 });
    },
    dumpsUse: async (path: unknown): Promise<string> => { if (!queue.idle) throw new Error("Wait for the transfers to finish first."); return giveToSeedswap(await tx(), str(path, "dump")); },
    /** What KaiDump offers over its own server right now. */
    dumpsLive: async (): Promise<LiveDump | null> => {
      const host = need().profile.host;
      if ((await findKaiDump(host, shell.kaidumpPort)) === null) return null;
      const { t, port } = await connectKaiDump(host, shell.kaidumpPort);
      try { return { port, files: (await t.list("/")).map((e) => ({ path: joinSd("/", e.name), size: e.size, dir: e.type === EntryType.Dir })) }; } finally { await t.close(); }
    },
    dumpsReceive: async (replace?: unknown): Promise<number> => {
      const host = need().profile.host, { t } = await connectKaiDump(host, shell.kaidumpPort);
      try {
        const list = await t.list("/"), one = list.length === 1 && list[0].type === EntryType.File;
        if (!list.length) throw new Error("KaiDump offers no files.");
        const dir = one ? join(dumpDir(), safeLocalName(list[0].name.replace(/\.(nup|tar)$/i, ""))) : join(dumpDir(), `KaiDump ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}`);
        await roomFor(list.map((e) => join(dir, safeLocalName(e.name))), list.reduce((n, e) => n + e.size, 0), replace === true);
        return await queue.download(host, t, list.map((e) => joinSd("/", e.name)), dir, "replace", `dumps:${Date.now()}`, { via: "kaidump", max: 2000 });
      } finally { await t.close(); }
    },

    // ---- plugins ----
    plugins: async () => listPlugins(await tx()),
    /** Read-only: the entry methods (kaiHEN loaders) found on the card, for display only. */
    entryMethods: async (): Promise<EntryInfo[]> => { const t = await tx(); return entryMethods(t, (p, n) => nroMeta(t, p, n)); },
    setPlugin: async (name: unknown, set: { autoStart?: unknown; priority?: unknown }) => setPlugin(await tx(), str(name, "plugin"), { ...(typeof set?.autoStart === "boolean" && { autoStart: set.autoStart }), ...(set?.priority !== undefined && { priority: Number(set.priority) }) }),
    /** A restart of the helper is done when the new one answers. */
    pluginAction: async (name: unknown, action: unknown) => {
      const again = name === "nx2upload" && (action === "restart" || action === "force-restart"), s = need();
      if (!again) return controlPlugin(await tx(), str(name, "plugin"), str(action, "action") as PluginAction);
      helperRestarting = true;
      changed();
      try {
        const t = await tx(), from = Date.now(), r = await controlPlugin(t, "nx2upload", action as PluginAction);
        if (r === "done") await helperReturns(s, from);
        return r;
      } finally { helperRestarting = false; helperTick++; changed(); }
    },
    /** Reads the chosen file. pluginInstall then sends what this found. */
    pluginRead: async (local: unknown): Promise<{ plugins: Array<{ name: string; exists: boolean; files: number }>; skipped: string[] }> => {
      if (!isAbsolute(str(local, "file"))) throw new Error("bad local path");
      await dropIncoming();
      const stage = join(shell.dataDir, "plugin-stage", randomUUID());
      try {
        const r = await readPlugins(await tx(), local as string, stage);
        incoming = { host: need().profile.host, stage, plugins: r.plugins };
        return { plugins: r.plugins.map((p) => ({ name: p.name, exists: p.exists, files: p.files.length })), skipped: r.skipped.slice(0, 50) };
      } catch (e) { await rm(stage, { recursive: true, force: true }); throw e; }
    },
    pluginInstall: async (): Promise<void> => {
      const i = incoming;
      if (!i || i.host !== need().profile.host) throw new Error("Choose the file again.");
      try { const t = await tx(); await queue.hold(() => installPlugins(t, i.plugins)); } finally { await dropIncoming(); }
    },
    pluginDelete: async (name: unknown, looseOnly?: unknown): Promise<string> => { const t = await tx(); return queue.hold(() => deletePlugin(t, str(name, "plugin"), settings.backupDir, looseOnly === true)); },

    // ---- mods and cheats ----
    /** Every game that can have mods: those with some, and all that are on the console. */
    modGames: async (): Promise<ModGame[]> => {
      const l = await mods.games(await tx()), of = new Map(l.map((x) => [x.folder, x]));
      return withFaces(l.map((x) => x.folder), (id) => of.get(id)?.name ?? "", (f) => ({ ...f, mods: of.get(f.id)?.mods ?? 0 }));
    },
    mods: async (folder: unknown): Promise<ModList> => mods.list(await tx(), str(folder, "game")),
    modAct: async (folder: unknown, slug: unknown, action: unknown): Promise<string> => { const t = await tx(); return queue.hold(() => mods.act(t, str(folder, "game"), String(slug ?? ""), str(action, "action") as ModAction, status?.freeBytes ?? null)); },
    modRead: async (local: unknown, folder: unknown, version: unknown): Promise<ModOffer> => { const t = await tx(); return queue.hold(() => mods.read(t, str(local, "file"), str(folder, "game"), String(version ?? "").trim())); },
    modAdd: async (name: unknown, chosen: unknown) => { const t = await tx(); if (!Array.isArray(chosen) || !chosen.some((x) => x === true)) throw new Error("Choose at least one part."); return queue.hold(() => mods.add(t, String(name ?? ""), chosen.map((x) => x === true), status?.freeBytes ?? null)); },
    modCancel: async () => { mods.cancel(); await (mods.job ? undefined : mods.dropOffer()); },
    cheatGames: async (): Promise<Array<CheatGame & Face>> => {
      const t = await tx(), of = new Map<string, CheatGame>();
      const add = async (also: string[]): Promise<string[]> => { for (const g of await cheats.games(t, also)) of.set(g.id.toLowerCase(), g); return [...of.keys()]; };
      return withFaces(add, (id) => of.get(id)?.title ?? "", (f) => ({ ...of.get(f.id)!, ...f }));
    },
    cheats: async (id: unknown): Promise<CheatDetail> => cheats.game(await tx(), str(id, "game")),
    cheatInstall: async (id: unknown, b: unknown) => { const t = await tx(); await queue.hold(() => cheats.install(t, str(id, "game"), str(b, "version"))); },
    cheatModule: async (id: unknown, on: unknown) => { const t = await tx(); await queue.hold(() => (on === true ? cheats.addModule(t, str(id, "game")) : cheats.removeModule(t, str(id, "game")))); },
    cheatFile: async (id: unknown, local: unknown): Promise<string> => { const t = await tx(); return queue.hold(() => cheats.addFile(t, str(id, "game"), str(local, "file"))); },
    cheatRemove: async (id: unknown, b: unknown) => { const t = await tx(); await queue.hold(() => cheats.remove(t, str(id, "game"), str(b, "version"))); },
    cheatToggle: async (id: unknown, name: unknown, on: unknown) => { const t = await tx(); await queue.hold(() => cheats.toggle(t, str(id, "game"), str(name, "cheat"), on === true)); },

    // ---- captures ----
    captures: async (year: unknown) => cardCaptures(await tx(), typeof year === "string" ? year : null),
    capturesConsole: async (): Promise<Capture[]> => { const h = await albumHelper(); return h ? helperCaptures(h) : nxGallery().list(); },
    /** A small picture for the grid, as a data address. The first time it is made from the whole one, then it is kept. Null: a clip that the window has not drawn yet. */
    captureThumb: async (c: Capture): Promise<string | null> => {
      const x = { ...c, name: str(c.name, "name") }, kept = await smallShots.get(x);
      if (kept) return picture(kept);
      if (c.from === "console" && !c.ref) return picture(await nxGallery().thumbnail(Number(c.id))); // small already, but NXGallery numbers them anew at each start
      const whole = await wholeShot(c);
      return whole && picture(await smallShots.put(x, whole));
    },
    /** One frame of a clip, drawn by the window. */
    captureStill: async (c: Capture, src: unknown): Promise<void> => {
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(str(src, "picture"));
      if (!m || m[1].length > 4 << 20 || c.video !== true) throw new Error("This is not a clip.");
      await smallShots.put({ ...c, name: str(c.name, "name") }, Buffer.from(m[1], "base64"));
    },
    /** An address that the window's video player can play from: see clips.ts. */
    clipOpen: async (c: Capture): Promise<string> => {
      const h = await albumHelper();
      if (c.from === "console") {
        if (!h || !c.ref) throw new Error("Playing the console's own clips needs the current nx2upload helper. Update it on the Home page, or download the clip.");
        const id = str(c.ref, "capture"), first = await h.albumRead(id, 0, 0x40000);
        if (first.data.toString("latin1", 4, 8) !== "ftyp") throw new Error("This is not a clip.");
        return clips.add(first.total, async (at, n) => (await h.albumRead(id, at, n)).data);
      }
      const p = str(c.path, "path");
      if (!/^\/Nintendo\/Album\/[\d/]+\/[\w-]+\.mp4$/i.test(p)) throw new Error("This is not a clip.");
      if (!h && need().kind === "s2xfer") throw new Error("s2xfer cannot send parts of a file. Connect through the nx2upload helper to play clips, or download the clip.");
      const t = h ?? (await tx()), { size } = await t.stat(p);
      if (size < 8 || (await t.readRange(p, 0, 12)).toString("latin1", 4, 8) !== "ftyp") throw new Error("This is not a clip.");
      return clips.add(size, (at, n) => t.readRange(p, at, n));
    },
    clipClose: async (url: unknown) => { clips.close(str(url, "address")); },
    captureFull: async (c: Capture): Promise<string> => {
      if (c.video) throw new Error("Copy the clip to this computer to watch it.");
      if (c.from === "console" && !c.ref) return picture(await nxGallery().picture({ ...c, name: str(c.name, "name") }));
      const b = await wholeShot(c);
      if (!b) throw new Error("This is not a screenshot.");
      return picture(b);
    },
    /** One capture, to a place the user picks. Returns the file, or null when the user cancelled. */
    captureSaveAs: async (x: unknown): Promise<string | null> => {
      const g = x as Capture, c = { ...g, name: str(g.name, "name"), game: String(g.game ?? "") }, from = c.from === "card" ? str(c.path, "path") : null;
      if (from !== null && !/^\/Nintendo\/Album\/[\d/]+\/[\w-]+\.(jpg|mp4)$/i.test(from)) throw new Error("This is not a capture.");
      const to = await shell.saveAs(captureName(c));
      if (!to) return null;
      await longTask("Saving a capture", async (signal, say) => {
        if (from !== null) await downloadFile(await tx(), from, to, { signal, onProgress: (n, of) => say(`${Math.round((100 * n) / (of || 1))}%`) });
        else if (c.ref) { const h = await albumHelper(); if (!h) throw new Error("Update the helper on the Home page."); await helperSave(h, c, "", to, signal); }
        else await nxGallery().save(c, "", to);
      });
      return to;
    },
    capturesDelete: async (list: unknown): Promise<{ done: string[]; failed: Array<{ name: string; error: string }> }> => {
      const l = ((Array.isArray(list) ? list : []) as Capture[]).map((c) => ({ ...c, name: str(c.name, "name"), key: str(c.key, "capture"), video: c.video === true })), h = await albumHelper();
      if (!l.length) throw new Error("Nothing is selected.");
      if (!h) throw new Error("Deleting captures needs the current nx2upload helper. Update it on the Home page.");
      log("captures are deleted", { count: l.length, names: l.map((c) => c.name) });
      const r = await longTask("Deleting captures", async (_signal, say) => deleteCaptures(h, l, (n) => say(`${n} of ${l.length}`))), gone = new Set(r.done);
      await smallShots.drop(l.filter((c) => gone.has(c.key)));
      return r;
    },
    capturesSave: async (list: unknown): Promise<number> => {
      const l = (Array.isArray(list) ? list : []) as Capture[], dir = join(settings.downloadDir, "Captures"), card = l.filter((c) => c.from === "card").map((c) => str(c.path, "path")), con = l.filter((c) => c.from === "console");
      let n = card.length ? await queue.download(need().profile.host, await tx(), card, dir, "skip-same-size", "captures") : 0;
      if (con.length) await longTask("Copying captures", async (signal, say) => { for (const [i, c] of con.entries()) { signal.throwIfAborted(); say(`${i + 1} of ${con.length}`); const x = { ...c, name: str(c.name, "name"), game: String(c.game ?? "") }, h = x.ref ? await albumHelper() : null; if (h) await helperSave(h, x, dir, undefined, signal); else await nxGallery().save(x, dir); n++; } });
      return n;
    },

    // ---- home ----
    usage: async (): Promise<Usage> => { const t = await tx(); return longTask("Looking through the card", (signal, say) => usage(t, signal, (n, p) => say(`${n} files, ${p}`))); },
    sameContent: async (paths: unknown): Promise<string[][]> => { const l = strs(paths, "files"), t = await need().forTransfer(); return longTask("Comparing files", () => sameContent(t, l)); },
    taskCancel: async () => { taskAbort?.abort(); },
    savesNow: async (): Promise<AutoSaves | null> => saves(true),
    /** One text file with this app's log and the console's, where the user wants it. null: cancelled. */
    logList: async (): Promise<LogSource[]> => {
      const own = { id: APP_LOG, name: "This computer's app" };
      if (!session) return [own];
      const t = await quiet(), here = t instanceof Nx2dClient ? await gameNamesOf(t) : new Map<string, string>();
      return [...await quietly(() => cardLogs(t, async (id) => here.get(id.toLowerCase()) || cheats.titleOf(id))), own];
    },
    logTail: async (id: unknown, place: unknown): Promise<LogPart> => {
      const p = place as LogPlace | null, last = p && Number.isSafeInteger(p.at) && p.at >= 0 ? { at: p.at, mark: String(p.mark).slice(0, 100) } : null;
      if (id === APP_LOG) return fileTail(join(shell.logDir, "nx2upload.log"), last);
      return quietly(async () => cardTail(await quiet(), str(id, "log"), last));
    },
    exportLogs: async (): Promise<string | null> => {
      const to = await shell.saveAs(`nx2upload logs ${stamp().slice(0, 19).replace(/:/g, ".")}.txt`);
      if (!to) return null;
      const t = session ? await tx().catch(() => null) : null;
      hideConsoles();
      await hideUsers();
      if (t instanceof Nx2dClient) await t.saves().then((l) => hide(l.map((x) => x.user), "<user>"), () => {});
      const parts = [`${stamp()} nx2upload ${shell.version}, exported on the computer\n`, await api.report()];
      for (const f of ["app.old.log", "app.log", "helper.old.log"]) {
        const b = t ? await readSmall(t, `/switch/nx2upload/data/${f}`, 1024 * 1024).then((x) => x.toString("utf8"), () => null) : null;
        parts.push(`== ${f} on the card ==\n${b?.trim() ?? (t ? "none" : "not connected")}\n`);
      }
      parts.push(`== This app's log ==\n${logText()}`);
      await writeFile(to, wipe(parts.join("\n")), { mode: 0o600 });
      return to;
    },
    report: async (): Promise<string> => {
      const read = async (p: string): Promise<string> => { try { return session ? (await readSmall(await tx(), p, TEXT_MAX)).toString("utf8").slice(-20_000) : "not connected"; } catch (e) { return `(${(e as Error).message})`; } };
      const t = session ? await tx().catch(() => null) : null;
      const parts: Array<[string, string]> = [
        ["App", `nx2upload ${shell.version}, ${process.platform} ${process.arch}, Node ${process.versions.node}`],
        ["Connection", status ? JSON.stringify({ kind: status.kind, server: status.server, services: status.services, free: status.freeBytes, note: status.note }, null, 1) : "none"],
        ["kaiHEN", current ? JSON.stringify({ match: current.match, build: current.build?.id ?? null }, null, 1) : "not looked at yet"],
        ["Settings", JSON.stringify({ prefer: settings.prefer, ftpReadBack: settings.ftpReadBack, retries: settings.retries, backupSaves: settings.backupSaves })],
        ["Last transfers", queue.jobs.slice(-30).map((j) => `${j.kind} .${j.remote.split(".").pop()!.slice(0, 8)} ${j.size} ${j.state} ${j.verified ?? ""} ${(j.error ?? "").replaceAll(j.local, "[file]").replaceAll(j.remote, "[file]")}`).join("\n") || "none"],
        ["plugin-status.txt", await read("/kaihen/plugin-status.txt")], ["LayeredFS status.txt", await read("/kaihen/layeredfs/status.txt")],
        ["Helper log", t instanceof Nx2dClient ? await t.log().catch((e: Error) => e.message) : "no helper"],
        ["Helper log on the card", await read("/switch/nx2upload/data/helper.log")],
      ];
      return wipe(redact(parts.map(([h, b]) => `== ${h} ==\n${b.trim()}\n`).join("\n"), [shell.home, basename(shell.home), ...consoles.flatMap((c) => [c.name, c.host, c.token ?? ""])]));
    },
    /** What a new issue starts with. Only versions go into the address: nothing that identifies anyone. */
    issue: async (): Promise<{ url: string; report: string }> => {
      const report = await api.report();
      const body = `**What happened?**\n\n\n**What did you do before that?**\n\n\n**Versions**\n- nx2upload ${shell.version} on ${{ darwin: "macOS", win32: "Windows", linux: "Linux" }[process.platform as string] ?? process.platform} (${process.arch})\n- Connection: ${!status ? "none" : status.cable ? "USB cable" : status.kind}\n- Helper: ${status?.helper?.version ?? "not in use"}\n- kaiHEN: ${current?.build?.id ?? "unknown"}\n\n**Report**\n<!-- It is on your clipboard: paste it between the two lines below. Names, addresses and keys are taken out. Read it before you submit. -->\n\`\`\`\n\n\`\`\`\n`;
      return { url: `https://github.com/nx2upload/nx2upload/issues/new?body=${encodeURIComponent(body)}`, report };
    },

    // ---- kaiHEN itself ----
    kaihen: async (force?: unknown): Promise<KaihenState> => (current = await kaihen.state(await tx(), need().profile.host, force === true)),
    kaihenPlan: async (id: unknown): Promise<Plan> => kaihen.plan(await tx(), str(id, "release"), current?.match === "none" ? null : current?.build ?? null),
    kaihenInstall: async (id: unknown, withMenu: unknown) => { const t = await tx(); await queue.hold(() => kaihen.install(t, str(id, "release"), withMenu === true, nameOf())); },
    kaihenRestore: async (id: unknown) => { const t = await tx(); await queue.hold(() => kaihen.restore(t, str(id, "backup"), nameOf())); },
    kaihenFinish: async () => { const t = await tx(); await queue.hold(() => kaihen.finish(t)); },
    kaihenCancel: async () => { kaihen.cancel(); },
    kaihenFork: async (op: unknown, v: unknown) => { if (op === "add") await kaihen.addFork(str(v, "project")); else if (op === "remove") kaihen.removeFork(str(v, "project")); else throw new Error("unknown command"); },
    installHelper: async (again: unknown) => {
      const p = profile(need().profile.host);
      p.token = await installHelper(await tx(), shell.helperDir, p.token, again === true);
      delete p.noHelperOffer;
      consoleStore.save(consoles);
      await pair(await tx(), p.host);
      lacksHelper = false;
      outdated = null;
      helperTick++;
      changed();
    },
    /** The helper runs for another device already: this one takes the token from the card, which the open connection can read. */
    letIn: async () => {
      const s = need(), t = await tx();
      if (s.kind === "nx2d") return;
      let token = await cardToken(t);
      if (!token && t.kind !== "ftp" && s.services.ftp) { // the helper's own SW2Transfer keeps the token to itself
        const f = new FtpTransport({ host: s.profile.host, port: s.ports.ftp });
        try { await f.connect(); token = await cardToken(f); } finally { await f.close(); }
      }
      if (!token) throw new Error("This connection cannot read the access token. Open an FTP app on the console and try again.");
      const p = profile(s.profile.host);
      p.token = token;
      consoleStore.save(consoles);
      log("took the helper's access token from the card", { over: s.kind });
      helperRefused = null;
      if (!(await toHelper(s).catch((e: Error) => { log("change to the helper", errorOf(e)); return false; }))) {
        const r = await s.check().catch(() => null); // Home says at once what to do now, not at the next regular look
        if (r && session === s) { status = r; changed(); }
        throw new Error("The helper still refuses this device. In nx2upload Companion on the console, choose Restart next to the helper, then try again.");
      }
      changed();
    },
    /** Sends Companion to the NetLoader of a console's homebrew menu. It carries all that the console needs,
     *  and at its end the token by which this computer is known there. */
    netLoader: async (h: unknown): Promise<string> => {
      const typed = typeof h === "string" && h.trim() ? parseAddress(h.trim()).host : null;
      if (typed && /^usb(-|$)/.test(typed)) throw new Error("NetLoader works over the network. Type the console's address.");
      const hosts = typed ? [typed] : await findNetLoaders();
      if (!hosts.length) throw new Error("No NetLoader answers. Open NetLoader in the homebrew menu and keep it open. If it shows an address, type it in the address field and try again.");
      if (hosts.length > 1) throw new Error(`More than one console answers: ${hosts.join(", ")}. Type the address of the right one in the address field and try again.`);
      let { token } = packStore.load();
      if (!/^[0-9a-f]{64}$/.test(token)) packStore.save({ token: (token = randomBytes(32).toString("hex")) });
      const nro = await readFile(join(shell.helperDir, "nx2upload.nro"));
      await sendByNetLoader(hosts[0], "nx2upload.nro", Buffer.concat([nro, Buffer.from(`NX2UPLOAD-TOKEN:${token}`)]));
      return hosts[0];
    },
    /** Sets a console up without any app on it: writes the pack to its SD card in this computer. */
    packCard: async (): Promise<string | null> => {
      const [root] = await shell.pick("folder");
      if (!root) return null;
      const t = watched(new CardTransport(root));
      packStore.save({ token: await packCard(t, shell.helperDir) });
      try { await pairSsh(t, await publicKey()); } catch (e) { log("SSH pairing", errorOf(e)); }
      return root;
    },
    helper: async (): Promise<HelperState> => helperState(await tx(), bundle),
    helperBack: async (): Promise<string> => { const v = await rollBackHelper(await tx()); offered.add(need().profile.host); helperTick++; changed(); return v; },
    /** On: this computer's public key may log in. The private key is not read. */
    helperFast: async (on: unknown) => { await setFast(await tx(), on === true); },
    helperSsh: async (on: unknown) => {
      const p = profile(need().profile.host);
      if (on === true) await allowSsh(await tx(), await publicKey()); else await stopSsh(await tx());
      p.sshPaired = true; // the user decided
      consoleStore.save(consoles);
    },
    removeHelper: async () => { await removeHelper(await tx()); const p = profile(need().profile.host); p.noHelperOffer = true; delete p.sshPaired; consoleStore.save(consoles); helperTick++; changed(); },
    /** The answer to the offer was no: for now, or for good. */
    helperDeclined: async (forGood: unknown) => { const { host } = need().profile; offered.add(host); if (forGood === true) { profile(host).noHelperOffer = true; consoleStore.save(consoles); } changed(); },

    // ---- backups ----
    backupSources: async () => { const have = await backup.availableSources(await tx()); return backup.SOURCES.map((s) => ({ ...s, available: have.includes(s.id) })); },
    backupStart: async (ids: unknown) => backup.startBackup(queue, await tx(), need().profile.host, settings.backupDir, strs(ids, "choice")),
    backups: async () => { await ready; return backup.listBackups(settings.backupDir); },
    backupItems: async () => { await ready; const l = await backup.listItems(settings.backupDir); hide(l.flatMap((i) => (i.user ? [i.user] : [])), "<user>"); return l; },
    /** When the save that a backup would replace was last saved, in seconds. null: nothing that could be lost, or not known. */
    backupItemSaved: async (key: unknown, id: unknown): Promise<number | null> => {
      const { item } = await backup.pickVersion(settings.backupDir, str(key, "item"), str(id, "version"));
      if (item.kind !== "save" || need().kind !== "nx2d") return null;
      const t = await need().installer("saves");
      try { const mine = ofItem(withContent(await gameSaves(t, savesRoot(settings.backupDir)), [], seenSaves.load()).home, item); return mine.length === 1 && !mine[0].empty ? mine[0].saved || null : null; } finally { await t.close(); }
    },
    /** One version of one thing. "sent": its files are in the transfers now. */
    backupItemRestore: async (key: unknown, id: unknown): Promise<"sent" | "done"> => {
      const { item, version } = await backup.pickVersion(settings.backupDir, str(key, "item"), str(id, "version")), host = need().profile.host;
      restoreError = null;
      changed();
      log("a backup is restored", { kind: item.kind, title: item.title, version: version.created });
      if (item.kind === "plugin") { const t = await tx(); await queue.hold(() => restorePlugin(t, item.title, join(settings.backupDir, "Plugins", version.id), settings.backupDir)); return "done"; }
      if (item.kind !== "save") { await backup.restoreItem(queue, await tx(), host, settings.backupDir, item, version.id, (why) => { restoreError = why; log("restore stopped", { why }); changed(); }); return "sent"; }
      const t = await need().installer("saves");
      try {
        const mine = ofItem(await gameSaves(t, savesRoot(settings.backupDir)), item);
        if (!mine.length && /(nx2-flow|brerun)( \d+)?$/i.test(item.user ?? "")) throw new Error("This save comes from the SD card. On the Saves page, open the game and choose Restore next to a save on HOME to put it there.");
        if (!mine.length) throw new Error(`${item.title} has no save${item.user && item.user !== "shared" ? " of this user" : ""} on the console. Start the game once, then try again.`);
        if (mine.length > 1) throw new Error("It is not clear whose save this is. Restore it on the Saves page.");
        if (mine[0].fixed) throw new Error("This save starts kaiHEN, so nx2upload only backs it up.");
        await restoreSave(t, mine[0].id, join(savesRoot(settings.backupDir), version.id));
        return "done";
      } finally { await t.close(); }
    },
    backupRestore: async (id: unknown) => backup.restoreBackup(queue, need().profile.host, settings.backupDir, str(id, "backup")),

    // ---- settings ----
    saveSettings: async (patch: Partial<Settings> & { /** Holds downloads and backups. */ folder?: string }) => {
      await ready;
      const n = { ...settings };
      if (patch.folder !== undefined) { if (!isAbsolute(str(patch.folder, "folder"))) throw new Error("Use a full path."); Object.assign(n, inFolder(patch.folder)); }
      for (const k of ["downloadDir", "backupDir", "sshKeyPath"] as const) if (patch[k] !== undefined) { if (!isAbsolute(str(patch[k], k))) throw new Error("Use a full path."); n[k] = patch[k]!; }
      if (patch.prefer && ["auto", "nx2d", "s2xfer", "sw2", "ftp"].includes(patch.prefer)) n.prefer = patch.prefer;
      if (patch.theme && ["system", "light", "dark"].includes(patch.theme)) n.theme = patch.theme;
      if (typeof patch.ftpReadBack === "boolean") n.ftpReadBack = patch.ftpReadBack;
      if (typeof patch.stayAwake === "boolean") n.stayAwake = patch.stayAwake;
      if (typeof patch.autoUpdate === "boolean") n.autoUpdate = patch.autoUpdate;
      if (typeof patch.updateIgnored === "string" && /^[\d.]{0,20}$/.test(patch.updateIgnored)) n.updateIgnored = patch.updateIgnored;
      if (typeof patch.backupSaves === "boolean") { if (patch.backupSaves && !settings.backupSaves) { savesAt = 0; setImmediate(() => void saves(false).catch(() => {})); } n.backupSaves = patch.backupSaves; }
      if (typeof patch.showTemp === "boolean") n.showTemp = patch.showTemp;
      if (patch.retries !== undefined) n.retries = Math.max(0, Math.min(10, Math.trunc(Number(patch.retries)) || 0));
      if (patch.libraryFolders) { for (const f of patch.libraryFolders) assertSdPath(f); n.libraryFolders = patch.libraryFolders; }
      const door = typeof patch.agent === "boolean" && patch.agent !== settings.agent ? (n.agent = patch.agent) : null;
      settings = n;
      settingsStore.save(n);
      if (door !== null) await agentSwitch(door);
      changed();
    },
    open: async (what: unknown) => { if (what !== "logs") await ready; return shell.openPath(what === "logs" ? shell.logDir : what === "backups" ? settings.backupDir : what === "saves" ? await mkdir(savesRoot(settings.backupDir), { recursive: true }).then(() => savesRoot(settings.backupDir)) : what === "dumps" ? dumpDir() : settings.downloadDir); },
    joinPath: async (d: unknown, n: unknown) => { const p = joinSd(str(d, "folder"), str(n, "name")); assertSdPath(p); if (String(n).includes("/")) throw new Error("A name cannot contain /."); return p; },
  };
  const busy = (): boolean => !queue.idle || !!kaihen.job || !!mods.job || !!task;
  return { api, refresh, moveFolders, startUsb: () => { if (shell.cable) usb = new UsbTunnel(shell.cable(), usbChanged); }, watchUpdates: () => updater.start(() => settings.autoUpdate), clip: (url: string, range: string | null) => clips.answer(url, range), replacing: () => !!kaihen.job || !!mods.job, poll: () => void saves(false).catch(() => {}), busy, canPoll: () => !!session && (queue.idle || status?.kind !== "s2xfer"), async shutdown() { updater.end(); usb?.close(); quit.abort(); await agent.stop(); await rm(dragRoot, { recursive: true, force: true }).catch(() => {}); await live?.t.close(); if (!queue.idle) queue.pauseAll(); await drop(); } };
}
export type Api = ReturnType<typeof createApi>["api"];
