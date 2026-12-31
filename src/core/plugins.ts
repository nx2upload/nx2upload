// kaiHEN plugins on the SD card, by the folder rules in kaiHEN's PLUGINS.md. Changes on the card
// apply when kaiHEN next starts. Through the helper, plugins also start and stop at once.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import { Nx2dClient } from "../transport/frame.js";
import { EntryType, joinSd, Transport } from "../transport/types.js";
import { FAST_FILE, FAST_MARK } from "../transport/fast.js";
import { downloadFile, isTemp, readSmall, safeLocalName, uploadFile, writeSmall } from "./files.js";
import { unzip } from "./unzip.js";

const ROOT = "/kaihen/plugins";
export const HELPER = "nx2upload";
const TOKEN = "/switch/nx2upload/data/token";
const DISABLE = "/switch/nx2upload/data/disable";
export interface PluginInfo {
  name: string; size: number; autoStart: boolean; priority: number; status: string | null; loose: boolean;
  /** A file of another size lies beside its folder. kaiHEN moves it in at the next start. */ replaced?: boolean;
  /** null: this connection cannot tell. */ running: boolean | null; closing: boolean;
}
export interface PluginList { plugins: PluginInfo[]; statusText: string; /** Why plugins cannot be started and stopped now, or null when they can. */ noControl: string | null }

type Toolbox = Record<string, unknown>;
/** Whether kaiHEN reads flags/manual.flag. Up to the builds of December 2026, whose versions are dates, the plugin's
 *  toolbox.json said if it starts with kaiHEN ("auto_start"). From 1.0.0 on this file does, and auto_start is ignored. */
async function flagRule(t: Transport): Promise<boolean> {
  const p = "/kaihen/system.json";
  if ((await t.stat(p)).type !== EntryType.File) return false; // older builds have no such file
  try { const v = String((JSON.parse((await readSmall(t, p, 65536)).toString("utf8")) as { version?: unknown }).version ?? "0"), d = /^\d{8}(?!\d)/.exec(v); return v !== "0" && (!d || Number(d[0]) >= 20261229); } catch { return false; }
}
const flagOf = (name: string): string => `${ROOT}/${name}/flags/manual.flag`;
const hasFlag = async (t: Transport, name: string): Promise<boolean> => (await t.stat(flagOf(name))).type === EntryType.File;
/** Both marks are written, so that the choice survives a change of kaiHEN in either direction. */
async function setFlag(t: Transport, name: string, start: boolean): Promise<void> {
  if ((await hasFlag(t, name)) !== start) return;
  if (start) await t.del(flagOf(name)); else await writeSmall(t, flagOf(name), Buffer.from("This plugin starts only by hand.\n"));
}
/** Before kaiHEN is replaced: what starts now is noted in the way of the other builds too. Returns the plugins that could not be noted. */
export async function carryStarts(t: Transport): Promise<string[]> {
  const bad: string[] = [];
  for (const p of (await listPlugins(t)).plugins) {
    if (p.loose) continue;
    try {
      if (((await readToolbox(t, p.name)).auto_start !== false) !== p.autoStart || (await hasFlag(t, p.name)) === p.autoStart) await setPlugin(t, p.name, { autoStart: p.autoStart });
    } catch (e) { if (!t.alive) throw e; bad.push(p.name); }
  }
  return bad;
}
async function readToolbox(t: Transport, name: string): Promise<Toolbox> {
  const p = `${ROOT}/${name}/toolbox.json`;
  if ((await t.stat(p)).type !== EntryType.File) return {};
  try { const j: unknown = JSON.parse((await readSmall(t, p, 1024)).toString("utf8")); return j && typeof j === "object" && !Array.isArray(j) ? (j as Toolbox) : {}; } catch { return {}; } // kaiHEN uses the defaults too
}

export async function listPlugins(t: Transport): Promise<PluginList> {
  let live: Map<string, boolean> | null = null, noControl: string | null = "helper";
  if (t instanceof Nx2dClient) try { live = new Map((await t.plugins()).map((p) => [p.name.toLowerCase(), p.closing])); noControl = null; } catch (e) { if (!t.alive) throw e; noControl = (e as Error).message; }
  if ((await t.stat(ROOT)).type !== EntryType.Dir) return { plugins: [], statusText: "", noControl };
  const now = (n: string): Pick<PluginInfo, "running" | "closing"> => ({ running: live && live.has(n.toLowerCase()), closing: live?.get(n.toLowerCase()) ?? false });
  const statusText = await readSmall(t, "/kaihen/plugin-status.txt", 65536).then((b) => b.toString("utf8"), () => "");
  const lines = statusText.split(/\r?\n/);
  const statusOf = (n: string): string | null => lines.find((l) => l.toLowerCase().startsWith(n.toLowerCase() + ":"))?.slice(n.length + 1).trim() ?? null;
  const plugins: PluginInfo[] = [], flags = await flagRule(t);
  for (const e of await t.list(ROOT)) {
    if (e.name.startsWith(".") || e.name === "__MACOSX") continue;
    if (e.type === EntryType.File) {
      if (/\.nso$/i.test(e.name)) plugins.push({ name: e.name.slice(0, -4), size: e.size, autoStart: true, priority: 50, status: null, loose: true, ...now(e.name.slice(0, -4)) });
      continue;
    }
    const nso = (await t.list(joinSd(ROOT, e.name))).find((f) => f.name.toLowerCase() === `${e.name}.nso`.toLowerCase());
    if (!nso) continue;
    const tb = await readToolbox(t, e.name);
    plugins.push({ name: e.name, size: nso.size, autoStart: flags ? !(await hasFlag(t, e.name)) : tb.auto_start !== false, priority: typeof tb.load_priority === "number" ? tb.load_priority : 50, status: statusOf(e.name), loose: false, ...now(e.name) });
  }
  // Some apps, SeedSwap for one, put a fresh copy beside the folder every time. That is the same plugin, not a second one.
  const one = plugins.filter((p) => {
    const own = p.loose ? plugins.find((q) => !q.loose && q.name.toLowerCase() === p.name.toLowerCase()) : undefined;
    if (own && own.size !== p.size) own.replaced = true;
    return !own;
  });
  one.sort((a, b) => a.name.localeCompare(b.name));
  return { plugins: one, statusText, noControl };
}

/** The names that kaiHEN accepts, less the ones that only cause trouble. */
function checkName(name: string): void {
  if (!/^[^/\\:*?"<>|\x00-\x1f.][^/\\:*?"<>|\x00-\x1f]*$/.test(name) || Buffer.byteLength(name) > 63 || name === "__MACOSX") throw new Error("bad plugin name"); // eslint-disable-line no-control-regex
  if (name.toLowerCase() === "layeredfs") throw new Error("layeredfs is part of kaiHEN and cannot be a plugin.");
}

const ACTIONS = { start: 1, stop: 2, restart: 3, "force-stop": 4, "force-restart": 5 } as const;
export type PluginAction = keyof typeof ACTIONS;
/** From kaiHEN's protocol.h */
const RESULTS: Record<number, string> = {
  0x55c: "kaiHEN found no complete plugin file. A plugin that was running still runs.",
  0x75c: "the plugin ended as soon as it started. It may not fit this version of kaiHEN.",
  0x95c: "kaiHEN is busy with another plugin or a game start. Try again.",
  0xb5c: "kaiHEN cannot tell which process is this plugin until the console restarts.",
};
/** Returns "closing" when the plugin was asked to stop and needs more time or force. */
export async function controlPlugin(t: Transport, name: string, action: PluginAction): Promise<"done" | "closing"> {
  if (!(t instanceof Nx2dClient)) throw new Error("Starting and stopping plugins needs a connection through the helper.");
  checkName(name);
  if (!Object.hasOwn(ACTIONS, action)) throw new Error("unknown action");
  const r = await t.plugin(name, ACTIONS[action]);
  if (!r.result) return "done";
  if (r.result === 0xd5c) return "closing";
  throw new Error(`${name}: ${RESULTS[r.result] ?? `kaiHEN reported 0x${r.result.toString(16)} at step ${r.stage}`}`);
}

export async function setPlugin(t: Transport, name: string, set: { autoStart?: boolean; priority?: number }): Promise<void> {
  checkName(name);
  if (set.priority !== undefined && (!Number.isInteger(set.priority) || set.priority < 0 || set.priority > 1000)) throw new Error("The priority is a whole number from 0 to 1000.");
  const dir = joinSd(ROOT, name);
  if ((await t.stat(joinSd(dir, `${name}.nso`))).type !== EntryType.File) throw new Error(`plugin not found: ${name}`);
  const json = JSON.stringify({ ...(await readToolbox(t, name)), ...(set.autoStart !== undefined && { auto_start: set.autoStart }), ...(set.priority !== undefined && { load_priority: set.priority }) }, null, 4) + "\n";
  if (Buffer.byteLength(json) > 1024) throw new Error("toolbox.json would exceed kaiHEN's 1 KiB limit");
  await writeSmall(t, joinSd(dir, "toolbox.json"), Buffer.from(json));
  if (set.autoStart !== undefined) await setFlag(t, name, set.autoStart);
}

/** The check that kaiHEN makes before it starts a plugin. */
export function assertCompleteNso(b: Buffer): void {
  if (b.length < 0x100 || b.toString("latin1", 0, 4) !== "NSO0") throw new Error("not an NSO file");
  for (let i = 0; i < 3; i++) if (b.readUInt32LE(0x10 + i * 0x10) + b.readUInt32LE(0x60 + i * 4) > b.length) throw new Error("the NSO file is incomplete");
}

export interface NewPlugin { name: string; files: Array<{ rel: string; local: string; size: number }>; exists: boolean }
/** Looks at an .nso file, or at an archive that holds plugins, before anything is sent. */
export async function readPlugins(t: Transport, local: string, stage: string): Promise<{ plugins: NewPlugin[]; skipped: string[] }> {
  const found = new Map<string, NewPlugin>(), skipped: string[] = [];
  const add = (name: string, rel: string, path: string, size: number): void => {
    checkName(name);
    const k = name.toLowerCase();
    if (!found.has(k)) found.set(k, { name, files: [], exists: false });
    found.get(k)!.files.push({ rel, local: path, size });
  };
  if (/\.nso$/i.test(local)) add(basename(local).slice(0, -4), `${basename(local).slice(0, -4)}.nso`, local, (await stat(local)).size);
  else if (/\.zip$/i.test(local)) {
    const files = await unzip(local, stage, (n) => (/(^|\/)(__MACOSX|\._[^/]*|\.DS_Store)(\/|$)/.test(n) ? null : n));
    for (const f of files) {
      const m = /^(?:.*\/)?kaihen\/plugins\/(?:([^/]+)\/(.+)|([^/]+)\.nso)$/i.exec(f.rel) ?? /^(?:.*\/)?([^/]+)\/(\1\.nso|toolbox\.json)$/i.exec(f.rel) ?? /^()()([^/]+)\.nso$/i.exec(f.rel);
      if (m?.[3]) add(m[3], `${m[3]}.nso`, f.local, f.size);
      else if (m?.[1]) add(m[1], m[2], f.local, f.size);
      else skipped.push(f.rel);
    }
  } else throw new Error("Choose an .nso file or a .zip archive with a plugin.");
  for (const [k, p] of found) {
    const nso = p.files.find((f) => f.rel.toLowerCase() === `${k}.nso`);
    if (!nso) { skipped.push(...p.files.map((f) => `${p.name}/${f.rel}`)); found.delete(k); continue; }
    if (nso.size > 64e6) throw new Error(`${p.name}: the file is too large for a plugin`);
    try { assertCompleteNso(await readFile(nso.local)); } catch (e) { throw new Error(`${p.name}: ${(e as Error).message}`); }
    p.files = [...p.files.filter((f) => f !== nso && !/\.nsp$/i.test(f.rel)), nso]; // last: kaiHEN starts nothing without it. It writes the .nsp itself.
    p.exists = (await t.stat(`${ROOT}/${p.name}/${p.name}.nso`)).type === EntryType.File;
  }
  if (!found.size) throw new Error("There is no kaiHEN plugin in this file.");
  return { plugins: [...found.values()], skipped };
}
export async function installPlugins(t: Transport, list: NewPlugin[]): Promise<void> {
  for (const p of list) for (const f of p.files) {
    const to = `${ROOT}/${p.name}/${f.rel}`;
    // An update keeps the user's settings.
    if (p.exists && /\.(json|ini|cfg|conf|txt)$/i.test(f.rel) && (await t.stat(to)).type === EntryType.File) continue;
    await uploadFile(t, f.local, to);
    const loose = `${ROOT}/${p.name}.nso`; // kaiHEN would move an old one over the new file
    if (f === p.files[p.files.length - 1] && (await t.stat(loose)).type === EntryType.File) await t.del(loose);
  }
}

/** Deletes a plugin and keeps a copy of its files on this computer. Returns the copy's folder.
 *  looseOnly: only the file that waits beside the plugin's folder. */
export async function deletePlugin(t: Transport, name: string, backupDir: string, looseOnly = false): Promise<string> {
  checkName(name);
  if (name.toLowerCase() === HELPER) throw new Error("Remove the helper in its own section.");
  const c = await copyPlugin(t, name, backupDir, looseOnly);
  if (!c) throw new Error(`plugin not found: ${name}`);
  if (c.folder) await t.del(`${ROOT}/${name}`, true);
  if (c.file) await t.del(`${ROOT}/${name}.nso`);
  return c.to;
}
/** Keeps a dated copy of a plugin's files on this computer. null: it is not on the card. */
async function copyPlugin(t: Transport, name: string, backupDir: string, looseOnly = false): Promise<{ to: string; folder: boolean; file: boolean } | null> {
  const dir = `${ROOT}/${name}`, loose = `${dir}.nso`;
  const files: Array<{ path: string; size: number }> = [];
  const walk = async (d: string, depth: number): Promise<void> => {
    if (depth > 8) throw new Error("the plugin's folders are nested too deeply");
    for (const e of await t.list(d)) if (e.type === EntryType.Dir) await walk(joinSd(d, e.name), depth + 1); else if (!isTemp(e.name) && !/\.nsp$/i.test(e.name)) files.push({ path: joinSd(d, e.name), size: e.size });
  };
  const folder = !looseOnly && (await t.stat(dir)).type === EntryType.Dir, file = (await t.stat(loose)).type === EntryType.File;
  if (!folder && !file) return null;
  if (folder) await walk(dir, 0);
  if (file) files.push({ path: loose, size: 0 });
  if (files.length > 500 || files.reduce((n, f) => n + f.size, 0) > 256e6) throw new Error("This plugin's folder is too large to keep a copy of. Use the Files page for it.");
  const to = join(backupDir, "Plugins", `${safeLocalName(name)} ${new Date().toISOString().replace(/[T:.]/g, "-")}`);
  await mkdir(to, { recursive: true });
  try { for (const f of files) await downloadFile(t, f.path, join(to, ...f.path.slice(ROOT.length + 1).split("/").map(safeLocalName))); } catch (e) { await rm(to, { recursive: true, force: true }); throw e; }
  return { to, folder, file };
}
/** Puts back one copy of a plugin, with its settings. What is there now is copied first. */
export async function restorePlugin(t: Transport, name: string, from: string, backupDir: string): Promise<void> {
  checkName(name);
  if (name.toLowerCase() === HELPER) throw new Error("The helper is updated on the Home page.");
  const files: NewPlugin["files"] = [];
  for (const e of await readdir(from, { withFileTypes: true, recursive: true })) {
    if (!e.isFile() || e.name === ".DS_Store" || /\.nsp$/i.test(e.name)) continue;
    const local = join(e.parentPath, e.name), rel = relative(from, local).split(sep).join("/"), low = rel.toLowerCase(), own = `${name}/`.toLowerCase();
    if (low.startsWith(own)) files.push({ rel: rel.slice(own.length), local, size: (await stat(local)).size });
    else if (low === `${name}.nso`.toLowerCase()) files.push({ rel: `${name}.nso`, local, size: (await stat(local)).size });
  }
  // Both a folder and a file beside it: kaiHEN would have used the file.
  const nso = files.filter((f) => f.rel.toLowerCase() === `${name}.nso`.toLowerCase()).sort((a, b) => a.local.length - b.local.length)[0];
  if (!nso) throw new Error("This copy does not hold the plugin's program.");
  assertCompleteNso(await readFile(nso.local));
  await copyPlugin(t, name, backupDir);
  await installPlugins(t, [{ name, exists: false, files: [...files.filter((f) => f.rel.toLowerCase() !== nso.rel.toLowerCase()), nso] }]);
}

/** Whether the helper could be added: kaiHEN is on the card and the helper is not. */
export async function helperMissing(t: Transport): Promise<boolean> {
  if (t.kind === "nx2d" || (await t.stat("/kaihen")).type !== EntryType.Dir) return false;
  if ((await t.stat(ROOT)).type !== EntryType.Dir) return true;
  for (const p of [`${ROOT}/${HELPER}.nso`, `${ROOT}/${HELPER}/${HELPER}.nso`]) if ((await t.stat(p)).type === EntryType.File) return false;
  return true;
}
const CONFIG = "/switch/nx2upload/data", STAMP = `${CONFIG}/helper.json`, OLD = `${CONFIG}/helper-previous.nso`, OLD_STAMP = `${CONFIG}/helper-previous.json`;
const KEYS = `${CONFIG}/authorized_keys`, TARGET = `${ROOT}/${HELPER}/${HELPER}.nso`, NSO_MAX = 16 << 20;
const APP = "/switch/nx2upload/nx2upload.nro"; // the app that opens on the console
const LOADER = "/switch/nx2upload/nx2-game.nro"; // nx2-flow's game loader, unchanged (docs/PLAY.md)
interface Stamp { version: string; /** Its files are in CONFIG. Without this it is from before 0.1.3, and would not find the token there. */ home?: string; sha256: string; size: number; /** The app: its checksum and size. */ app?: string; appSize?: number; /** The game loader, the same. */ loader?: string; loaderSize?: number }
export interface HelperBundle { version: string; sha256: string; size: number; app: string; appSize: number; loader?: string; loaderSize?: number }
/** installed null: not there. version null: there, but from before versions were recorded. */
export interface HelperState { installed: { version: string | null } | null; bundled: string | null; change: "install" | "update" | "none" | "newer"; previous: string | null; ssh: boolean; /** Fast transfers are turned on, with this password. */ fast: string | null }

const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");
/** 1.2.3 against 1.2.10, by number. */
export function compareVersions(a: string, b: string): number {
  const p = (v: string): number[] => v.split(".").map((x) => Number.parseInt(x, 10) || 0), x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
/** A build without the loader works, but its console app cannot play dumps. */
async function loaderOf(dir: string): Promise<Buffer | null> {
  const b = await readFile(`${dir}/nx2-game.nro`).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
  if (b && (b.length < 0x100 || b.toString("latin1", 0x10, 0x14) !== "NRO0" || b.readUInt32LE(0x18) > b.length)) throw new Error("the game loader in this copy is damaged");
  return b;
}
export async function readBundle(dir: string): Promise<HelperBundle> {
  const nso = await readFile(`${dir}/${HELPER}.nso`), version = (await readFile(`${dir}/VERSION`, "utf8")).trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("bad helper version");
  assertCompleteNso(nso);
  const nro = await readFile(`${dir}/${HELPER}.nro`);
  if (nro.length < 0x100 || nro.toString("latin1", 0x10, 0x14) !== "NRO0" || nro.readUInt32LE(0x18) > nro.length) throw new Error("the console app in this copy is damaged");
  const loader = await loaderOf(dir);
  return { version, sha256: sha(nso), size: nso.length, app: sha(nro), appSize: nro.length, ...(loader ? { loader: sha(loader), loaderSize: loader.length } : {}) };
}
async function stamp(t: Transport, path: string, nso: string): Promise<Stamp | null> {
  try {
    const f = await t.stat(nso);
    if (f.type !== EntryType.File || (await t.stat(path)).type !== EntryType.File) return null;
    const j = JSON.parse((await readSmall(t, path, 4096).catch(() => readSmall(t, path, 4096))).toString("utf8")) as Partial<Stamp>; // once more: a short interruption is not a missing record
    return typeof j.version === "string" && /^\d+\.\d+\.\d+$/.test(j.version) && typeof j.sha256 === "string" && j.size === f.size ? j as Stamp : null; // another size: replaced by hand
  } catch (e) { if (!t.alive) throw e; return null; }
}
export async function helperState(t: Transport, bundle: HelperBundle | null): Promise<HelperState> {
  const there = (await t.stat(TARGET)).type === EntryType.File || (await t.stat(`${ROOT}/${HELPER}.nso`)).type === EntryType.File;
  const now = there ? await stamp(t, STAMP, TARGET) : null, old = await earlier(t), ssh = (await t.stat(KEYS)).type === EntryType.File;
  const order = now && bundle ? compareVersions(bundle.version, now.version) : 1;
  const a = bundle && now?.app === bundle.app ? await t.stat(APP) : null, l = bundle?.loader && now?.loader === bundle.loader ? await t.stat(LOADER) : null;
  const app = !!a && a.type === EntryType.File && a.size === bundle!.appSize && (!bundle!.loader || (!!l && l.type === EntryType.File && l.size === bundle!.loaderSize));
  const change = !there ? "install" : !bundle ? "none" : order < 0 ? "newer" : order === 0 && now?.sha256 === bundle.sha256 && app ? "none" : "update";
  return { installed: there ? { version: now?.version ?? null } : null, bundled: bundle?.version ?? null, change, previous: old?.version ?? null, ssh, fast: await fastPassword(t) };
}
/** The helper from before the last update, if it can be used. */
async function earlier(t: Transport): Promise<Stamp | null> { const s = await stamp(t, OLD_STAMP, OLD); return s?.home === CONFIG ? s : null; }
async function put(t: Transport, nso: Buffer, s: Stamp): Promise<void> {
  // The record goes first: with the old file still in place its size does not fit, which reads as "update".
  await writeSmall(t, STAMP, Buffer.from(JSON.stringify(s)));
  await writeSmall(t, TARGET, nso);
}
/** The helper's token on this card, or "". Not through the helper itself, which does not serve it. */
export async function cardToken(t: Transport): Promise<string> {
  if ((await t.stat(TOKEN)).type !== EntryType.File) return "";
  const have = (await readSmall(t, TOKEN, 100)).toString("latin1").trim();
  return /^[0-9a-f]{64}$/.test(have) ? have : "";
}
/** Installs or updates our helper. Returns the access token. A card that has one keeps it, so that the
 *  other devices that know it can still connect. The .nso goes last, so
 *  that an interrupted install leaves nothing that kaiHEN would start. The helper that was there
 *  is kept, to go back to. again: every file is sent, also those that seem to be there. */
export async function installHelper(t: Transport, dir: string, currentToken: string | null, again = false): Promise<string> {
  const nso = await readFile(`${dir}/${HELPER}.nso`), nro = await readFile(`${dir}/${HELPER}.nro`), loader = await loaderOf(dir), b = await readBundle(dir);
  if (sha(nso) !== b.sha256 || sha(nro) !== b.app || (loader ? sha(loader) : undefined) !== b.loader) throw new Error("the helper changed while it was read");
  let token = currentToken;
  if (t.kind !== "nx2d") {
    token = await cardToken(t);
    if (!token) await writeSmall(t, TOKEN, Buffer.from(token = randomBytes(32).toString("hex")));
  }
  if (!token) throw new Error("no access token");
  const now = await stamp(t, STAMP, TARGET);
  if (now && now.sha256 !== b.sha256) {
    const old = await readSmall(t, TARGET, NSO_MAX);
    if (sha(old) === now.sha256) { await writeSmall(t, OLD, old); await writeSmall(t, OLD_STAMP, Buffer.from(JSON.stringify(now))); }
  }
  // The user may have changed when it starts, so only a missing file is written.
  if ((await t.stat(`${ROOT}/${HELPER}/toolbox.json`)).type !== EntryType.File) await writeSmall(t, `${ROOT}/${HELPER}/toolbox.json`, await readFile(`${dir}/toolbox.json`));
  if (loader && !(!again && now?.loader === b.loader && (await t.stat(LOADER)).size === loader.length)) await writeSmall(t, LOADER, loader);
  await writeSmall(t, APP, nro); // it works without the helper, so it goes first
  await put(t, nso, { ...b, home: CONFIG });
  if ((await t.stat(DISABLE)).type === EntryType.File) await t.del(DISABLE);
  return token;
}
/** Puts the console pack on an SD card in this computer. */
export async function packCard(t: Transport, dir: string): Promise<string> {
  if ((await t.stat("/kaihen/bin")).type !== EntryType.Dir) throw new Error("This is not the SD card of a console with kaiHEN: it has no folder kaihen/bin. Choose the card itself, not a folder on it.");
  return installHelper(t, dir, null);
}
/** Puts the previous helper back. */
export async function rollBackHelper(t: Transport): Promise<string> {
  const s = await earlier(t);
  if (!s) throw new Error("No earlier helper is on the SD card.");
  const nso = await readSmall(t, OLD, NSO_MAX);
  assertCompleteNso(nso);
  if (sha(nso) !== s.sha256) throw new Error("The earlier helper on the SD card is damaged.");
  await put(t, nso, s);
  return s.version;
}
/** Lets this public key in over SSH, next to those that are there. Its comment, often a name or
 *  an e-mail address, stays on this computer. */
export async function allowSsh(t: Transport, publicKey: string): Promise<void> {
  // It was turned off. Older versions of Companion kept the keys in that file: they come back, with this one.
  if ((await t.stat(KEYS)).type === EntryType.Missing && (await t.stat(`${KEYS}.off`)).type === EntryType.File) await t.rename(`${KEYS}.off`, KEYS);
  const m = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256) ([A-Za-z0-9+/]{40,4000}={0,2})(\s|$)/.exec(publicKey.trim());
  if (!m) throw new Error("This is not a public key that the helper can use (Ed25519, ECDSA P-256 or RSA).");
  const have = (await t.stat(KEYS)).type === EntryType.File ? (await readSmall(t, KEYS, 16_384)).toString("utf8") : "";
  if (have.includes(m[2])) return;
  const all = `${have.trimEnd()}${have.trim() ? "\n" : ""}${m[1]} ${m[2]}\n`;
  if (all.length > 16_384) throw new Error("There are too many keys in /switch/nx2upload/data/authorized_keys.");
  await writeSmall(t, KEYS, Buffer.from(all));
}
/** The same without being asked. SSH that was turned off stays off: then false. */
export async function pairSsh(t: Transport, publicKey: string): Promise<boolean> {
  if ((await t.stat(KEYS)).type === EntryType.Missing && (await t.stat(`${KEYS}.off`)).type === EntryType.File) return false;
  await allowSsh(t, publicKey);
  return true;
}
/** Removes every key. The empty file says that this was wanted: no computer pairs by itself again, whichever way it connects. */
export async function stopSsh(t: Transport): Promise<void> {
  await writeSmall(t, `${KEYS}.off`, Buffer.alloc(0));
  if ((await t.stat(KEYS)).type === EntryType.File) await t.del(KEYS);
}
/** Turns SW2Transfer's server in the helper on, with a new password unless there is one, or off. The helper reads this when it starts. */
export async function setFast(t: Transport, on: boolean): Promise<void> {
  const is = (await t.stat(FAST_FILE)).type === EntryType.File, off = `${FAST_FILE}.off`, kept = (await t.stat(off)).type === EntryType.File;
  if ((await t.stat(FAST_MARK)).type === EntryType.File) await t.del(FAST_MARK); // it may try again
  if (!on && !is && !kept) { await writeSmall(t, off, Buffer.from(newPassword())); return; } // or the helper turns it on at its next start
  if (on === is) return;
  if (!on) { if (kept) await t.del(off); await t.rename(FAST_FILE, off); return; } // the password stays for the next time
  if (kept) { await t.rename(off, FAST_FILE); return; }
  await writeSmall(t, FAST_FILE, Buffer.from(newPassword()));
}
/** Easy to type: without letters and digits that look alike. */
export function newPassword(): string { const c = "abcdefghjkmnpqrstuvwxyz23456789"; return Array.from({ length: 12 }, () => c[randomInt(c.length)]).join(""); }
async function fastPassword(t: Transport): Promise<string | null> { return (await t.stat(FAST_FILE)).type === EntryType.File ? (await readSmall(t, FAST_FILE, 200)).toString("latin1").trim() : null; }
export async function removeHelper(t: Transport): Promise<void> {
  if ((await t.stat(`${ROOT}/${HELPER}`)).type === EntryType.Dir) await t.del(`${ROOT}/${HELPER}`, true);
  for (const p of [KEYS, `${KEYS}.off`]) if ((await t.stat(p)).type === EntryType.File) await t.del(p); // a new installation pairs again
  for (const p of [FAST_FILE, `${FAST_FILE}.off`, FAST_MARK, STAMP, OLD, OLD_STAMP, APP, LOADER]) if ((await t.stat(p)).type === EntryType.File) await t.del(p);
  if ((await t.stat("/switch/nx2upload")).type === EntryType.Dir && !(await t.list("/switch/nx2upload")).length) await t.del("/switch/nx2upload").catch(() => {}); // an empty folder may stay
  if (t.kind !== "nx2d" && (await t.stat(TOKEN)).type === EntryType.File) await t.del(TOKEN);
}
