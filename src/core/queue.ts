// The transfer queue. One file moves at a time: the console's SD card is the bottleneck and
// each server handles one transfer at once. The queue survives a restart of the app.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { AbortedError, basenameSd, dirnameSd, EntryType, IntegrityError, joinSd, RemoteError, Transport } from "../transport/types.js";
import { downloadFile, isPrivate, isTemp, safeLocalName, uploadFile, Verification } from "./files.js";
import { explain } from "./explain.js";
import { requireAllowed } from "./guard.js";
import type { JsonStore } from "./store.js";

export type Conflict = "replace" | "skip" | "skip-same-size";
export type JobState = "waiting" | "active" | "verifying" | "paused" | "done" | "skipped" | "failed";
export interface Job {
  id: string; host: string; kind: "upload" | "download"; local: string; remote: string; size: number; done: number;
  state: JobState; conflict: Conflict; attempts: number; error: string | null; verified: Verification | null;
  rate: number; group: string | null; /** From KaiDump's server, not the SD card. */ via?: "kaidump"; started: boolean; mtime: number | null; finishedAt: number | null; addedAt?: number; /** When its first run began. */ startedAt?: number;
  /** Milliseconds of work so far, without pauses. */ spent?: number; /** When the last bytes moved. */ movedAt?: number; /** Start of the present run. */ since?: number | null;
}
/** What sending these files would change on the card. */
export interface Preview { files: number; bytes: number; fresh: number; changed: number; same: number; /** Names of the files that differ. */ names: string[]; /** Room it takes, by what happens to existing files. */ need: Record<Conflict, number>; free: number | null }
interface Local { local: string; remote: string; size: number; mtime: number }
export interface QueueDeps {
  transport: (host: string, via?: Job["via"]) => Promise<Transport>;
  settings: () => { retries: number; ftpReadBack: boolean };
  retryDelayMs?: number;
  /** Free bytes on the card, or null where the connection cannot tell. */ cardFree?: (host: string) => Promise<number | null>;
  /** Free bytes in a folder of this computer. */ localFree?: (dir: string) => Promise<number | null>;
}
const FINAL: JobState[] = ["done", "skipped", "failed"];
const gb = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.ceil(n / 1e6)} MB`);

export class TransferQueue extends EventEmitter<{ change: []; finished: [Job] }> {
  jobs: Job[];
  paused = false;
  /** Set while kaiHEN's own files are being replaced: nothing else may use the card then. */
  private held = false;
  private running: { job: Job; abort: AbortController } | null = null;
  private lastEmit = 0;

  constructor(private readonly deps: QueueDeps, private readonly store?: JsonStore<Job[]>) {
    super();
    // Versions before 0.0.12 queued the helper's own secrets with a backup. They can only fail.
    this.jobs = (store?.load() ?? []).filter((j) => !(j.kind === "download" && isPrivate(j.remote)));
    for (const j of this.jobs) if (!FINAL.includes(j.state)) { j.state = "paused"; j.rate = 0; } // never start on its own
  }
  private changed(save = true): void {
    if (save) this.store?.save(this.jobs);
    this.lastEmit = Date.now();
    this.emit("change");
  }
  private add(j: Pick<Job, "host" | "kind" | "local" | "remote" | "size" | "conflict" | "group" | "mtime" | "via">): void {
    const same = this.jobs.find((x) => !FINAL.includes(x.state) && x.host === j.host && x.kind === j.kind && (j.kind === "upload" ? x.remote.toLowerCase() === j.remote.toLowerCase() : x.local === j.local));
    if (same && same.local === j.local) { // already queued: adding it again resumes it
      if (same.state === "paused") Object.assign(same, { state: "waiting", attempts: 0, error: null, conflict: j.conflict, group: j.group });
      return;
    }
    if (same) throw new Error(`another file is already on its way to ${j.remote}`);
    this.jobs.push({ ...j, id: randomUUID(), done: 0, state: "waiting", attempts: 0, error: null, verified: null, rate: 0, started: false, finishedAt: null, addedAt: Date.now() });
  }

  private async collect(locals: string[], remoteDir: string, confirmed: boolean | null): Promise<Local[]> {
    const found: Local[] = [];
    const walk = async (local: string, remote: string): Promise<void> => {
      const s = await stat(local);
      if (s.isDirectory()) {
        for (const e of await readdir(local, { withFileTypes: true }))
          if (!e.isSymbolicLink() && !isPrivate(joinSd(remote, e.name)) && !/^(\._.*|\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(e.name)) await walk(join(local, e.name), joinSd(remote, e.name));
      } else if (s.isFile()) {
        if (confirmed !== null) requireAllowed(remote, "write", confirmed); // also checks the name; one bad file refuses the lot
        found.push({ local, remote, size: s.size, mtime: s.mtimeMs });
      }
    };
    for (const l of locals) await walk(l, joinSd(remoteDir, basename(l)));
    return found;
  }
  /** Bytes that transfers in the list still have to write. */
  private pending(host: string, kind: Job["kind"], without: Set<string>): number {
    return this.jobs.filter((j) => !FINAL.includes(j.state) && j.host === host && j.kind === kind && !without.has((kind === "upload" ? j.remote : j.local).toLowerCase())).reduce((n, j) => n + Math.max(0, j.size - j.done), 0);
  }
  /** Compares files here with the card by name and size, without reading them. */
  private async compare(t: Transport, found: Local[]): Promise<Omit<Preview, "free">> {
    const dirs = new Map<string, Map<string, number>>();
    const inside = async (dir: string): Promise<Map<string, number>> => {
      const k = dir.toLowerCase(), had = dirs.get(k);
      if (had) return had;
      // A folder whose parent does not have it is not there: no need to ask for each one.
      const up = dir === "/" ? null : await inside(dirnameSd(dir)), there = !up || up.has(basenameSd(dir).toLowerCase());
      const m = new Map((there ? await t.list(dir) : []).map((e) => [e.name.toLowerCase(), e.type === EntryType.File ? e.size : -1]));
      dirs.set(k, m);
      return m;
    };
    const p: Omit<Preview, "free"> = { files: found.length, bytes: 0, fresh: 0, changed: 0, same: 0, names: [], need: { replace: 0, skip: 0, "skip-same-size": 0 } };
    let spareAll = 0, spareChanged = 0; // the new copy is complete before the old file goes
    for (const f of found) {
      const had = (await inside(dirnameSd(f.remote))).get(basenameSd(f.remote).toLowerCase());
      p.bytes += f.size;
      if (had === undefined || had < 0) { p.fresh++; p.need.replace += f.size; p.need.skip += f.size; p.need["skip-same-size"] += f.size; continue; }
      const small = Math.min(had, f.size);
      p.need.replace += f.size - had;
      spareAll = Math.max(spareAll, small);
      if (had === f.size) { p.same++; continue; }
      p.changed++;
      p.need["skip-same-size"] += f.size - had;
      spareChanged = Math.max(spareChanged, small);
      if (p.names.length < 200) p.names.push(f.remote);
    }
    p.need.replace += spareAll;
    p.need["skip-same-size"] += spareChanged;
    return p;
  }
  async preview(host: string, locals: string[], remoteDir: string): Promise<Preview> {
    const found = await this.collect(locals, remoteDir, null);
    const p = await this.compare(await this.deps.transport(host), found), free = (await this.deps.cardFree?.(host)) ?? null;
    return { ...p, free: free === null ? null : Math.max(0, free - this.pending(host, "upload", new Set(found.map((f) => f.remote.toLowerCase())))) };
  }
  private async fits(host: string, found: Local[], conflict: Conflict): Promise<void> {
    const free = await this.deps.cardFree?.(host);
    if (free === null || free === undefined) return;
    const names = new Set(found.map((f) => f.remote.toLowerCase())), part = new Map(this.jobs.filter((j) => !FINAL.includes(j.state) && j.host === host && j.kind === "upload" && j.started).map((j) => [j.remote.toLowerCase(), j.done]));
    const room = free - this.pending(host, "upload", names);
    if (found.reduce((n, f) => n + f.size, 0) <= room) return;
    const need = (await this.compare(await this.deps.transport(host), found)).need[conflict] - found.reduce((n, f) => n + (part.get(f.remote.toLowerCase()) ?? 0), 0);
    if (need > room) throw new Error(`This does not fit on the SD card. It needs ${gb(need)}, and ${gb(Math.max(0, room))} is free${room < free ? " after the transfers in the list" : ""}. Nothing was sent.`);
  }
  private async fitsHere(host: string, files: Array<{ local: string; size: number }>): Promise<void> {
    if (!files.length) return;
    const free = await this.deps.localFree?.(dirname(files[0].local));
    if (free === null || free === undefined) return;
    let need = 0;
    for (const f of files) need += Math.max(0, f.size - (await stat(f.local).then((s) => (s.size === f.size ? s.size : 0), () => 0)));
    const room = free - this.pending(host, "download", new Set(files.map((f) => f.local.toLowerCase())));
    if (need > room) throw new Error(`This computer does not have enough free space. It needs ${gb(need)}, and ${gb(Math.max(0, room))} is free. Nothing was copied.`);
  }

  /** Adds files and folders. confirmed = the user accepted writing to guarded folders. */
  async upload(host: string, locals: string[], remoteDir: string, conflict: Conflict, confirmed = false, group: string | null = null): Promise<number> {
    const found = await this.collect(locals, remoteDir, confirmed);
    await this.fits(host, found, conflict);
    for (const f of found) this.add({ ...f, host, kind: "upload", conflict, group });
    this.changed();
    void this.pump();
    return found.length;
  }

  /** Adds chosen files with their exact targets, in this order. */
  uploadFiles(host: string, files: Array<{ local: string; remote: string; size: number; mtime: number; conflict: Conflict }>, confirmed: boolean, group: string): void {
    for (const f of files) requireAllowed(f.remote, "write", confirmed);
    for (const f of files) this.add({ ...f, host, kind: "upload", group });
    this.changed();
    void this.pump();
  }

  async download(host: string, t: Transport, remotes: string[], localDir: string, conflict: Conflict, group: string | null = null, extra: { via?: Job["via"]; max?: number } = {}): Promise<number> {
    const found: Array<{ remote: string; local: string; size: number }> = [];
    const walk = async (remote: string, local: string, type: EntryType, size: number, depth: number): Promise<void> => {
      if (depth > 32) throw new Error(`folders nested too deeply: ${remote}`);
      if (type === EntryType.Dir) {
        for (const e of await t.list(remote)) if (!isTemp(e.name) && !isPrivate(joinSd(remote, e.name))) await walk(joinSd(remote, e.name), join(local, safeLocalName(e.name)), e.type, e.size, depth + 1);
      } else if (type === EntryType.File) {
        found.push({ remote, local, size });
        if (extra.max && found.length > extra.max) throw new Error(`This dump has more than ${extra.max} files. Dump it as NUP or TAR, which is one file.`);
      }
    };
    for (const r of remotes) { const s = await t.stat(r); if (s.type === EntryType.Missing) throw new Error(`not found: ${r}`); await walk(r, join(localDir, safeLocalName(basenameSd(r))), s.type, s.size, 0); }
    await this.fitsHere(host, found);
    for (const f of found) this.add({ ...f, host, kind: "download", conflict, group, mtime: null, via: extra.via });
    this.changed();
    void this.pump();
    return found.length;
  }

  downloadFiles(host: string, files: Array<{ local: string; remote: string; size: number }>, group: string): void {
    for (const f of files) this.add({ ...f, host, kind: "download", conflict: "skip-same-size", group, mtime: null });
    this.changed();
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.running || this.paused || this.held) return;
    const job = this.jobs.find((j) => j.state === "waiting");
    if (!job) return;
    const abort = new AbortController();
    this.running = { job, abort };
    job.state = "active";
    job.error = null;
    const began = Date.now(), before = job.spent ?? 0;
    job.startedAt ??= began;
    job.movedAt = job.since = began;
    this.changed();
    try { await this.run(job, abort.signal); } catch (e) { await this.failed(job, e as Error, abort.signal); }
    job.rate = 0;
    job.spent = before + Date.now() - began;
    job.since = null;
    if (FINAL.includes(job.state)) { job.finishedAt = Date.now(); this.emit("finished", job); }
    this.running = null;
    this.changed();
    void this.pump();
  }

  private async run(job: Job, signal: AbortSignal): Promise<void> {
    const t = await this.deps.transport(job.host, job.via);
    if (job.conflict !== "replace") {
      const there = job.kind === "upload"
        ? await t.stat(job.remote).then((s) => (s.type === EntryType.File ? s.size : null))
        : await stat(job.local).then((s) => s.size, () => null);
      if (there !== null && (job.conflict === "skip" || there === job.size)) { job.state = "skipped"; job.done = job.size; return; }
    }
    if (job.kind === "upload") { // resume only while the local file is the one that was started
      const s = await stat(job.local);
      if (s.mtimeMs !== job.mtime || s.size !== job.size) { job.started = false; job.mtime = s.mtimeMs; job.size = s.size; }
    }
    const resume = job.started;
    job.started = true;
    let mark = { t: Date.now(), n: -1 };
    const opts = {
      signal, resume, readBack: this.deps.settings().ftpReadBack,
      onPhase: (p: "transfer" | "verify"): void => { job.state = p === "verify" ? "verifying" : "active"; job.rate = 0; job.movedAt = Date.now(); this.changed(false); },
      onProgress: (done: number, total: number): void => {
        const now = Date.now();
        if (done !== job.done) job.movedAt = now;
        job.done = done;
        job.size = total;
        if (mark.n < 0) mark = { t: now, n: done };
        if (now - mark.t >= 1000) { const r = ((done - mark.n) * 1000) / (now - mark.t); job.rate = job.rate ? job.rate * 0.6 + r * 0.4 : r; mark = { t: now, n: done }; }
        if (now - this.lastEmit > 200) this.changed(false);
      },
    };
    job.verified = await (job.kind === "upload" ? uploadFile(t, job.local, job.remote, opts) : downloadFile(t, job.remote, job.local, opts));
    job.done = job.size;
    job.state = "done";
  }

  private async failed(job: Job, e: Error, signal: AbortSignal): Promise<void> {
    if (e instanceof AbortedError || signal.aborted) { if (job.state !== "waiting") job.state = "paused"; return; }
    job.error = explain(e);
    if (e instanceof IntegrityError) job.started = false; // from the start again
    const code = (e as NodeJS.ErrnoException).code;
    const local = code === "ENOENT" || code === "EACCES" || code === "EPERM" || code === "ENOSPC";
    const retry = !(e instanceof RemoteError) && !local && job.attempts < this.deps.settings().retries;
    if (!retry) { job.state = "failed"; return; }
    job.attempts++;
    job.state = "active";
    this.changed();
    const base = this.deps.retryDelayMs ?? 1500;
    await new Promise<void>((r) => { const h = setTimeout(r, Math.min(base * 2 ** (job.attempts - 1), 30_000)); signal.addEventListener("abort", () => { clearTimeout(h); r(); }, { once: true }); });
    job.state = signal.aborted ? "paused" : "waiting";
  }

  // ---- controls ----
  async hold<T>(f: () => Promise<T>): Promise<T> {
    if (!this.idle || this.held) throw new Error("Wait for the transfers to finish first.");
    this.held = true;
    try { return await f(); } finally { this.held = false; void this.pump(); }
  }
  pauseAll(): void {
    this.paused = true;
    for (const j of this.jobs) if (j.state === "waiting") j.state = "paused";
    this.running?.abort.abort();
    this.changed();
  }
  resumeAll(): void {
    this.paused = false;
    for (const j of this.jobs) if (j.state === "paused") { j.state = "waiting"; j.attempts = 0; }
    this.changed();
    void this.pump();
  }
  pause(id: string): void { const j = this.find(id); if (this.running?.job === j) this.running.abort.abort(); else if (j.state === "waiting") j.state = "paused"; this.changed(); }
  resume(id: string): void {
    const j = this.find(id);
    if (j.state === "paused" || j.state === "failed") { j.state = "waiting"; j.attempts = 0; j.error = null; j.finishedAt = null; }
    this.paused = false;
    this.changed();
    void this.pump();
  }
  /** Puts a file before the others that wait. The one on its way is not interrupted. */
  next(id: string): void {
    const j = this.find(id);
    if (j.state === "active" || j.state === "verifying" || j.state === "done" || j.state === "skipped") return;
    this.jobs = this.jobs.filter((x) => x !== j);
    const at = this.jobs.findIndex((x) => x.state === "waiting");
    this.jobs.splice(at < 0 ? this.jobs.length : at, 0, j);
    if (j.state === "waiting") { this.changed(); void this.pump(); } else this.resume(id);
  }
  /** Removes a job from the list. A partial file stays, for a later resume or cleanup. */
  /** The files on this computer have moved. */
  relocate(to: (local: string) => string): void { for (const j of this.jobs) j.local = to(j.local); this.changed(); }
  remove(id: string): void { const j = this.find(id); if (this.running?.job === j) this.running.abort.abort(); this.jobs = this.jobs.filter((x) => x !== j); this.changed(); }
  clearFinished(): void { this.jobs = this.jobs.filter((j) => j.state !== "done" && j.state !== "skipped"); this.changed(); }
  private find(id: string): Job { const j = this.jobs.find((x) => x.id === id); if (!j) throw new Error("no such transfer"); return j; }
  get idle(): boolean { return !this.running && !this.jobs.some((j) => j.state === "waiting"); }
}
