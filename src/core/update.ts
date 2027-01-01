// Updates of this app from its releases on GitHub: look, tell, download, check, replace, reopen.
// The console programs come with the app, so the usual offer to update the console follows by itself.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, createWriteStream, existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { join as joinBlocks, plan, readBlocks } from "./blocks.js";
import { errorOf, log } from "./log.js";
import { compareVersions } from "./plugins.js";
import { afterwards, readSmall, smallMac, smallName, smallWindows } from "./small.js";

const REPO = "nx2upload/nx2upload", BUNDLE = "org.nx2upload.app", EVERY = 6 * 3_600_000, WORK = ".nx2upload-update-";
const run = promisify(execFile);

export interface UpdateState {
  phase: "idle" | "checking" | "current" | "available" | "downloading" | "installing" | "failed";
  /** The newer version, while there is one. */ version: string | null; notes: string; page: string;
  done: number; total: number; error: string;
  /** Null: this copy can replace itself. Otherwise why it cannot, and the user downloads it. */ byHand: string | null;
}
/** What this copy of the app is and how it is replaced. */
export type Copy = { kind: "mac"; app: string } | { kind: "setup"; exe: string } | { kind: "portable"; exe: string } | { kind: "appimage"; exe: string } | /** Android. dir: where the download goes. */ { kind: "apk"; dir: string } | { kind: "other"; why: string };
interface Asset { name: string; url: string; size: number; sha256: string }
interface Host { version: string; /** A build for testing: the release with the same number is newer. */ test?: boolean; arch: string; copy: Copy; /** Its Electron and packaging (small.ts); null: not known, so every update is a whole one. */ shell: string | null; fetcher: typeof fetch; changed(): void; /** Transfers or changes on the card are running. */ busy(): boolean; quit(): void; /** Hands an APK to Android's installer, which asks the user. False: the user said no. */ installApk?(file: string): Promise<boolean>; /** Tests: the new version is put in place at once and not opened. */ stay?: boolean }

export function thisCopy(packaged: boolean, platform: NodeJS.Platform, exe: string, env: NodeJS.ProcessEnv): Copy {
  if (!packaged) return { kind: "other", why: "This copy runs from its source code." };
  if (platform === "darwin") return { kind: "mac", app: dirname(dirname(dirname(exe))) };
  if (platform === "win32") {
    if (env.PORTABLE_EXECUTABLE_FILE) return { kind: "portable", exe: env.PORTABLE_EXECUTABLE_FILE };
    if (existsSync(join(dirname(exe), `Uninstall ${basename(exe)}`))) return { kind: "setup", exe };
  }
  if (platform === "linux" && env.APPIMAGE) return { kind: "appimage", exe: env.APPIMAGE };
  return { kind: "other", why: "This kind of installation cannot replace itself. Download the new version instead." };
}
/** The end of the file name that belongs to this copy. The names come from electron-builder.yml. */
export function wanted(copy: Copy, arch: string): string | null {
  switch (copy.kind) {
    case "mac": return `-mac-${arch}.zip`;
    case "setup": return `-win-${arch}-setup.exe`;
    case "portable": return `-win-${arch}-portable.exe`;
    case "appimage": return `-linux-${arch === "x64" ? "x86_64" : arch}.AppImage`;
    case "apk": return `-android-${arch}.apk`;
    default: return null;
  }
}
const forMe = (exe: string): boolean => !!process.env.LOCALAPPDATA && exe.toLowerCase().startsWith(process.env.LOCALAPPDATA.toLowerCase());
/** The end of the name of the small update that fits this copy. An installation for all users of Windows needs its installer. */
export function wantedSmall(copy: Copy, shell: string | null, arch: string): string | null {
  if (copy.kind === "portable" || copy.kind === "appimage") return `${wanted(copy, arch)}.blocks`; // blocks.ts
  return !shell ? null : copy.kind === "mac" ? smallName("mac", shell) : copy.kind === "setup" && forMe(copy.exe) ? smallName("win", shell) : null;
}
/** Why the folder of this copy cannot be changed, or null. */
function blocked(copy: Copy): string | null {
  if (copy.kind === "other") return copy.why;
  if (copy.kind === "setup" || copy.kind === "apk") return null; // the installer asks for what it needs
  const p = copy.kind === "mac" ? copy.app : copy.exe;
  if (p.includes("/AppTranslocation/") || p.startsWith("/Volumes/")) return "Move nx2upload to the Applications folder and open it from there. Then it can update itself.";
  try { accessSync(dirname(p), constants.W_OK); return null; } catch { return `This app may not change the folder ${dirname(p)}. Download the new version instead.`; }
}

export class Updater {
  state: UpdateState = { phase: "idle", version: null, notes: "", page: `https://github.com/${REPO}/releases`, done: 0, total: 0, error: "", byHand: null };
  private asset: Asset | null = null;
  private small: Asset | null = null;
  private whole = false; // a small update did not work here
  private timer: NodeJS.Timeout | null = null;
  private looked = 0;
  private stop: AbortController | null = null;
  constructor(private readonly host: Host) {}

  private set(p: Partial<UpdateState>): void { this.state = { ...this.state, ...p }; this.host.changed(); }
  private get working(): boolean { return ["checking", "downloading", "installing"].includes(this.state.phase); }

  /** Looks now and every six hours, as long as the setting allows it. By the clock: a timer stands still while a phone or laptop sleeps. */
  start(allowed: () => boolean, every = 60_000): void {
    const look = (): void => { if (allowed() && !this.working && Math.abs(Date.now() - this.looked) >= EVERY) { this.looked = Date.now(); void this.check(true); } };
    void this.tidy();
    look();
    this.timer = setInterval(look, every);
    this.timer.unref();
  }
  end(): void { if (this.timer) clearInterval(this.timer); this.stop?.abort(); }

  async check(quiet = false): Promise<void> {
    if (this.working) return;
    const before = this.state;
    if (!quiet) this.set({ phase: "checking", error: "" });
    try {
      const r = await this.host.fetcher(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { "user-agent": "nx2upload", accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000) });
      if (r.status === 403 || r.status === 429) throw new Error("GitHub's request limit is reached. Try again later.");
      if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
      const list = ((await r.json()) as Array<Record<string, unknown>>).filter((x) => x.draft === false && x.prerelease === false && /^v?\d+\.\d+\.\d+$/.test(String(x.tag_name)))
        .map((x) => ({ x, v: String(x.tag_name).replace(/^v/, "") })).filter((x) => compareVersions(x.v, this.host.version) > (this.host.test ? -1 : 0)).sort((a, b) => compareVersions(b.v, a.v));
      if (this.working && this.state.phase !== "checking") return; // an update began meanwhile
      if (!list.length) { this.asset = this.small = null; this.set({ phase: "current", version: null, notes: "", error: "" }); return; }
      const top = list[0], end = wanted(this.host.copy, this.host.arch), prefix = `https://github.com/${REPO}/releases/download/`;
      const pick = (end: string | null): Asset | null => {
        const a = end === null ? undefined : (Array.isArray(top.x.assets) ? (top.x.assets as Array<Record<string, unknown>>) : []).find((f) => String(f.name).endsWith(end));
        const sha = /^sha256:([0-9a-f]{64})$/.exec(String(a?.digest))?.[1], url = String(a?.browser_download_url);
        return a && sha && url.startsWith(prefix) ? { name: basename(String(a.name)), url, size: Number(a.size) || 0, sha256: sha } : null;
      };
      this.asset = pick(end);
      this.small = pick(wantedSmall(this.host.copy, this.host.shell, this.host.arch));
      const notes = list.map(({ x, v }) => `${list.length > 1 ? `# ${v}\n\n` : ""}${String(x.body ?? "").slice(0, 20_000).trim()}`).join("\n\n");
      this.set({ phase: "available", version: top.v, notes, page: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(String(top.x.tag_name))}`, error: "",
        byHand: blocked(this.host.copy) ?? (this.asset ? null : "This release has no file for this computer yet.") });
    } catch (e) {
      log("the check for a new version failed", errorOf(e));
      if (quiet) { this.state = before; return; }
      this.set({ phase: "failed", version: before.version, error: `Could not check for a new version. ${(e as Error).name === "Error" ? (e as Error).message : "Is this computer online?"}` });
    }
  }

  /** Downloads, checks and replaces this copy, then closes it. The new one opens by itself. */
  async install(): Promise<void> {
    const a = this.asset, copy = this.host.copy, version = this.state.version;
    if (this.working) return;
    if (!a || !version || this.state.byHand || copy.kind === "other") throw new Error(this.state.byHand ?? "Check for a new version first.");
    const wait = (): void => { if (this.host.busy()) throw new Error("Wait until the transfers and changes on the card have ended, then update."); };
    wait();
    if (copy.kind === "apk") return this.installApk(a, copy.dir, version, wait);
    const target = copy.kind === "mac" ? copy.app : copy.exe;
    let dir = "";
    this.stop = new AbortController();
    if (this.small && !this.whole) {
      try { await this.installSmall(this.small, copy, version, wait); this.host.quit(); return; }
      catch (e) {
        log("the small update did not work", errorOf(e));
        if (this.stop.signal.aborted || this.host.busy()) { this.set({ phase: "failed", error: `${this.stop.signal.aborted ? "The update was cancelled." : `The update failed. ${(e as Error).message}`} This copy was not changed.` }); return; }
        this.whole = true;
      }
    }
    this.set({ phase: "downloading", done: 0, total: a.size, error: "" });
    try {
      // Next to the app, so that putting it in place is a rename. The Windows installer runs from the temporary folder.
      dir = await mkdtemp(join(copy.kind === "setup" ? tmpdir() : dirname(target), WORK));
      const file = join(dir, a.name), got = await this.download(a, file);
      if (got !== a.sha256) throw new Error("The download does not match its checksum.");
      wait();
      this.set({ phase: "installing" });
      log("update: downloaded and checked", { version, file: a.name });
      if (copy.kind === "setup") {
        // An installation for this user only needs no questions. One for all users shows the installer, because Windows asks for an administrator.
        const mine = forMe(target);
        await started(spawn(file, mine ? ["--updated", "/S", "--force-run"] : ["--updated"], { detached: true, stdio: "ignore" }));
      } else {
        const fresh = copy.kind === "mac" ? await unpackMac(file, dir, version) : file;
        if (copy.kind === "appimage") await chmod(fresh, 0o755);
        await swap(target, fresh, join(dir, "old"));
        await reopen(copy.kind, target, dir).catch((e) => log("update: the new version is in place, but could not be opened", errorOf(e)));
      }
      this.host.quit();
    } catch (e) {
      log("update failed", errorOf(e));
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
      this.set({ phase: "failed", error: `${this.stop.signal.aborted ? "The update was cancelled." : `The update failed. ${(e as Error).message}`} This copy was not changed.` });
    }
  }
  /** Android closes the app when it replaces it. It takes only an APK with the same signature as this one. */
  private async installApk(a: Asset, dir: string, version: string, wait: () => void): Promise<void> {
    this.stop = new AbortController();
    this.set({ phase: "downloading", done: 0, total: a.size, error: "" });
    try {
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      const file = join(dir, a.name);
      if ((await this.download(a, file)) !== a.sha256) throw new Error("The download does not match its checksum.");
      wait();
      this.set({ phase: "installing" });
      log("update: downloaded and checked", { version, file: a.name });
      if (!(await this.host.installApk!(file))) this.set({ phase: "available" });
    } catch (e) {
      log("update failed", errorOf(e));
      this.set({ phase: "failed", error: `${this.stop.signal.aborted ? "The update was cancelled." : `The update failed. ${(e as Error).message}`} This copy was not changed.` });
    } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }
  /** Only this app's own files. When anything is not as expected, this copy stays as it is and the whole download follows. */
  private async installSmall(a: Asset, copy: Copy, version: string, wait: () => void): Promise<void> {
    if (copy.kind === "other" || copy.kind === "apk") throw new Error("This kind of copy has no small updates.");
    const target = copy.kind === "mac" ? copy.app : copy.exe;
    this.set({ phase: "downloading", done: 0, total: a.size, error: "" });
    const dir = await mkdtemp(join(dirname(target), WORK));
    try {
      const file = join(dir, a.name);
      if ((await this.download(a, file)) !== a.sha256) throw new Error("The download does not match its checksum.");
      if (copy.kind === "portable" || copy.kind === "appimage") {
        const whole = this.asset!, fresh = join(dir, whole.name);
        await this.fromBlocks(whole, await readFile(file), target, fresh);
        if (copy.kind === "appimage") await chmod(fresh, 0o755);
        wait();
        this.set({ phase: "installing" });
        await swap(target, fresh, join(dir, "old"));
        if (this.host.stay) { await rm(dir, { recursive: true, force: true }); return; }
        await reopen(copy.kind, target, dir).catch((e) => log("update: the new version is in place, but could not be opened", errorOf(e)));
        return;
      }
      wait();
      this.set({ phase: "installing" });
      const s = await readSmall(await readFile(file), version, this.host.shell!);
      log("small update: downloaded and checked", { version, file: a.name, bytes: a.size });
      if (copy.kind === "setup") { await (this.host.stay ? smallWindows(target, s, dir, 0, false) : smallWindows(target, s, dir)); return; }
      const fresh = await smallMac(target, s, dir);
      wait();
      await swap(target, fresh, join(dir, "old"));
      if (this.host.stay) { await rm(dir, { recursive: true, force: true }); return; }
      await reopen("mac", target, dir).catch((e) => log("update: the new version is in place, but could not be opened", errorOf(e)));
    } catch (e) { await rm(dir, { recursive: true, force: true }).catch(() => {}); throw e; }
  }
  /** The released file, from what this copy has and the parts that are new. */
  private async fromBlocks(whole: Asset, list: Buffer, target: string, to: string): Promise<void> {
    const l = await readBlocks(list, whole.size, whole.sha256), old = await readFile(target), p = await plan(old, l);
    log("small update: parts of the file", { load: p.bytes, of: l.size, parts: p.load.length });
    if (p.bytes > l.size * 0.7 || p.load.length > 400) throw new Error("Too much of the file is new.");
    let done = 0, told = 0;
    this.set({ done: 0, total: p.bytes });
    await joinBlocks(old, l, p, to, async (at, size) => {
      const r = await this.host.fetcher(whole.url, { headers: { "user-agent": "nx2upload", range: `bytes=${at}-${at + size - 1}` }, signal: AbortSignal.any([this.stop!.signal, AbortSignal.timeout(120_000)]) });
      if (r.status !== 206) { await r.body?.cancel(); throw new Error(`GitHub answered ${r.status}.`); }
      const b = Buffer.from(await r.arrayBuffer());
      done += b.length;
      if (Date.now() - told > 250) { told = Date.now(); this.set({ done }); }
      return b;
    });
    this.set({ done });
  }
  cancel(): void { if (this.state.phase === "downloading") this.stop?.abort(); }

  private async download(a: Asset, to: string): Promise<string> {
    const h = createHash("sha256");
    let done = 0, told = 0;
    let quiet = setTimeout(() => {}, 0);
    const alive = (): void => { clearTimeout(quiet); quiet = setTimeout(() => this.stop?.abort(), 60_000); };
    alive();
    try {
      const r = await this.host.fetcher(a.url, { headers: { "user-agent": "nx2upload" }, signal: this.stop!.signal });
      if (!r.ok || !r.body) throw new Error(`GitHub answered ${r.status}.`);
      const count = new Transform({ transform: (c: Buffer, _e, next) => {
        h.update(c); done += c.length; alive();
        if (a.size && done > a.size) { next(new Error("The download is larger than it should be.")); return; }
        if (Date.now() - told > 250) { told = Date.now(); this.set({ done }); }
        next(null, c);
      } });
      await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), count, createWriteStream(to, { flags: "wx" }), { signal: this.stop!.signal });
      this.set({ done });
      return h.digest("hex");
    } finally { clearTimeout(quiet); }
  }
  /** Removes what an earlier update left next to the app. On Windows the old program cannot be deleted while it runs. */
  private async tidy(): Promise<void> {
    const c = this.host.copy;
    if (c.kind === "other") return;
    if (c.kind === "apk") { await rm(c.dir, { recursive: true, force: true }).catch(() => {}); return; }
    const own = dirname(c.kind === "mac" ? c.app : c.exe);
    for (const at of c.kind === "setup" ? [own, tmpdir()] : [own]) for (const n of await readdir(at).catch(() => [] as string[])) {
      if (!n.startsWith(WORK)) continue;
      const why = await readFile(join(at, n, "failed"), "utf8").catch(() => null); // small.ts, on Windows
      if (why !== null) { this.whole = true; log("the last small update was put back", { why: why.slice(0, 300) }); }
      await rm(join(at, n), { recursive: true, force: true }).catch(() => {});
    }
  }
}

const started = (p: ReturnType<typeof spawn>): Promise<void> => new Promise((ok, bad) => { p.once("error", bad); p.once("spawn", () => { p.unref(); ok(); }); });

async function unpackMac(zip: string, dir: string, version: string): Promise<string> {
  const out = join(dir, "new");
  await run("/usr/bin/ditto", ["-xk", zip, out]);
  const name = (await readdir(out)).find((n) => n.endsWith(".app"));
  if (!name) throw new Error("There is no app in the download.");
  const app = join(out, name), info = async (k: string): Promise<string> => (await run("/usr/bin/plutil", ["-extract", k, "raw", join(app, "Contents", "Info.plist")])).stdout.trim();
  if ((await info("CFBundleIdentifier")) !== BUNDLE) throw new Error("The download is a different app.");
  if ((await info("CFBundleShortVersionString")) !== version) throw new Error("The download is a different version.");
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]).catch(() => { throw new Error("The downloaded app is damaged."); });
  return app;
}
/** The new one takes the old one's place. If that fails, the old one goes back. */
async function swap(target: string, fresh: string, old: string): Promise<void> {
  await rename(target, old);
  try { await rename(fresh, target); } catch (e) { await rename(old, target); throw e; }
}
/** Opens the new copy after this one has ended, because only one may run. */
async function reopen(kind: "mac" | "portable" | "appimage", target: string, dir: string): Promise<void> {
  const pid = String(process.pid);
  if (kind === "portable") {
    await afterwards("Wait-Process -Id $env:NX2_PID -ErrorAction SilentlyContinue; Start-Process -FilePath $env:NX2_EXE", { NX2_PID: pid, NX2_EXE: target }, dirname(target));
    return;
  }
  const open = kind === "mac" ? '/usr/bin/open "$1"' : '"$1"';
  const { APPIMAGE: _a, APPDIR: _d, ...env } = process.env;
  await started(spawn("/bin/sh", ["-c", `while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; rm -rf "$2"; ${open}`, pid, target, dir], { detached: true, stdio: "ignore", cwd: "/", env }));
}
