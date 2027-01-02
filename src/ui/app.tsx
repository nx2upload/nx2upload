import { DragEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AppState } from "../desktop/api.js";
import type { BackupInfo, BackupItem, ItemKind, ItemVersion } from "../core/backup.js";
import type { StorePackage } from "../core/catalog.js";
import type { CardDump, DumpShelf, LiveDump } from "../core/dumps.js";
import { MoveDialog, Newer, SavesPage } from "./saves.js";
import { HomeGames } from "./homegames.js";
import { Head, Item, Shelf, ShelfBar, sorted, SortHead, useOrder } from "./shelf.js";
import type { InstallFile } from "../desktop/api.js";
import type { OwnTitle } from "../transport/frame.js";
import type { ReleaseNotes } from "../core/github.js";
import type { Installed, Listed, SourceState, Storefront } from "../core/homebrew.js";
import type { LibraryItem, NroMeta } from "../core/library.js";
import type { Build, Fork, KaihenState } from "../core/kaihen.js";
import { ENTRY_METHODS, type EntryInfo } from "../core/entry.js";
import type { HelperState, PluginAction, PluginInfo, PluginList } from "../core/plugins.js";
import type { Conflict, Job } from "../core/queue.js";
import type { Reach } from "../core/reach.js";
import type { Settings } from "../core/store.js";
import type { Found } from "../transport/discovery.js";
import type { DirEntry } from "../transport/types.js";
import { canFormat, canRead, formatJson, readable } from "./format.js";
import { fileIcon, Icon, IconName } from "./icons.js";
import { Markdown } from "./markdown.js";
import { LogPage } from "./logs.js";
import { UpdateLine, UpdateSection } from "./update.js";
import { AskDialog, base, Busy, call, clearance, DIR, Drop, Empty, FROM_CARD, IconBtn, join, LINK, MOD, Modal, Refresh, Search, size, Tabs, time, ToolInstall, useKept, keep, takeKept, when, type Ask, type Ui, useView } from "./kit.js";
import { Cell, Column, Columns, FileCard } from "./columns.js";
import { english, LANG, LanguageChoice, onState } from "./i18n.js";
import { Checklist, Command, DRAG, dragged, Dragged, Fence, LocalPane, Menu, MenuAt, MenuItem, Palette, Shortcuts, spent, stalled, TrashDialog, useClock, usePlaces } from "./extra.js";
import { Captures, Credits, enterSw2Password, Home } from "./more.js";
import { StoragePage } from "./storage.js";
import { CheatsPage, ModsPage } from "./mods.js";

// ---- connect ----
/** Set once a console was chosen: from then on, and so after a disconnect, the app does not connect by itself. */
let started = !!window.nx2end;
// Marks the page while it is used with the keyboard: see :focus-visible in style.css.
if (!window.nx2end) {
  window.addEventListener("keydown", (e) => { if (e.key === "Tab" || (e.key.startsWith("Arrow") && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement))) document.documentElement.dataset.keys = ""; }, true);
  window.addEventListener("pointerdown", () => { delete document.documentElement.dataset.keys; }, true);
}
const HELPER_NOTE = <><p>This writes the app /switch/nx2upload, the helper /kaihen/plugins/nx2upload and an access token in /switch/nx2upload/data. Open the app on the console to start the helper. Later it starts with kaiHEN.</p><p>It also puts this computer's public SSH key there, so that ssh and SFTP programs on this computer can reach the SD card. You can turn that off on the kaiHEN page.</p><p className="dim">The helper is new. If kaiHEN has trouble starting afterwards, delete the folder /kaihen/plugins/nx2upload from the SD card on a computer.</p></>;
const HELPER_DONE = "Installed. Now open nx2upload Companion on the console.";
function Connect({ s, ui }: { s: AppState; ui: Ui }) {
  const [host, setHost] = useState("");
  const typed = useRef(false);
  const [found, setFound] = useState<Found[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [nets, setNets] = useState<string[]>([]);
  const searching = useRef(false);
  /** quiet: a repeated search, which must not make the page flicker or show errors. */
  const look = useCallback(async (quiet = false): Promise<Found[]> => {
    if (searching.current) return [];
    searching.current = true;
    if (!quiet) setLooking(true);
    const r = quiet ? await call("discover").catch(() => null) : await ui.run(() => call("discover"));
    searching.current = false;
    if (r) { setFound(r.found); setNets(r.networks); }
    if (!quiet) setLooking(false);
    return r?.found ?? [];
  }, [ui]);
  const [way, setWay] = useState<Reach | null>(null);
  const [checking, setChecking] = useState(false);
  const asked = useRef("");
  const check = async (h: string): Promise<void> => { asked.current = h; setChecking(true); await call("reach", h).then(setWay, () => {}); setChecking(false); };
  const paired = s.consoles.filter((c) => c.paired), only = paired.length === 1 ? paired[0] : null;
  /** One console is paired: enter it as soon as it answers, without asking. */
  const [auto, setAuto] = useState(!started && !!only);
  const choose = (): void => { started = true; setAuto(false); };
  const go = (h: string): void => { started = true; void ui.run(async () => {
    setWay(null);
    try { await call("connect", h); } catch (e) { if (/SW2Transfer.*password/i.test((e as Error).message)) { if (!(await enterSw2Password(ui, h))) { setAuto(false); throw e; } } else { setAuto(false); if (!/^usb(-|$)/.test(h)) void check(h.trim()); throw e; } }
  }); };
  const cable = s.usb.phase === "ready";
  // Looks again every few seconds, so that a console shows up when it wakes. On the very first
  // use, with one console in sight, there is nothing to choose: connect.
  const now = useRef({ s, go, only });
  now.current = { s, go, only };
  useEffect(() => {
    let gone = false, t: ReturnType<typeof setTimeout> | undefined;
    const round = async (quiet: boolean): Promise<void> => {
      const one = now.current.only;
      if (!started && one && !one.host.startsWith("usb-") && !now.current.s.connecting) {
        const way = await call("reach", one.host).catch(() => null);
        if (gone) return;
        if (!started && way && Object.values(way.services).some(Boolean)) { now.current.go(one.host); return again(); }
      }
      const l = document.hidden && quiet ? [] : now.current.s.connecting ? [] : await look(quiet);
      if (gone) return;
      const hosts = [...new Set(l.map((f) => f.host))];
      if (!started && !now.current.s.consoles.length && !now.current.s.connecting && hosts.length === 1 && !typed.current) now.current.go(hosts[0]);
      // Something else answers and the paired one does not: its address may have changed.
      if (!started && one && !one.host.startsWith("usb-") && hosts.length && !hosts.includes(one.host)) setAuto(false);
      again();
    };
    const again = (): void => { t = setTimeout(() => void round(true), 6000); };
    void round(false);
    return () => { gone = true; clearTimeout(t); };
  }, [look]);
  const fresh = [...new Set((found ?? []).map((f) => f.host))].filter((h) => !s.consoles.some((c) => c.host === h));
  // A console that is known by its cable only is the line "USB cable" itself.
  const wired = s.consoles.filter((c) => c.host.startsWith("usb-")), own = wired.length === 1 ? wired[0] : null;
  const forget = (c: AppState["consoles"][number]): ReactNode => <button className="btn quiet" onClick={async () => { if (await ui.ask({ title: `Forget ${c.name}?`, body: c.paired ? "This also deletes the helper's access token from this computer. You would need to install the helper again." : undefined, actions: [{ label: "Forget", value: "y", style: "danger" }] })) void ui.run(() => call("forget", c.host)); }}>Forget</button>;
  const busy = !!s.connecting, first = !s.consoles.some((c) => c.paired), [more, setMore] = useState(false), [sending, setSending] = useState(false);
  if (auto && only) return <div className="body"><div className="welcome"><div className="hello"><img src="icon.png" alt="" width={64} height={64} />
    <h1 role="status">{busy ? `Connecting to ${only.name}…` : `Looking for ${only.name}…`}</h1><p className="dim">{busy || !found ? <span className="spin" style={{ display: "inline-block" }} /> : only.host.startsWith("usb-") ? "Open nx2upload Companion on the console and connect the USB cable at its bottom." : PHONE ? "It does not answer yet. It must be awake, with airplane mode off, and on the same network as this phone. This app connects as soon as it answers." : "It does not answer yet. For the network, it must be awake, with airplane mode off, and on the same network as this computer. This app connects as soon as it answers. Or connect a USB cable and open nx2upload Companion."}</p>
    {!busy && <button className="btn" onClick={choose}>Choose another console</button>}</div></div></div>;
  return <div className="body"><div className="welcome">
    <div className="hello"><img src="icon.png" alt="" width={64} height={64} /><h1>Connect to your Switch 2</h1><p className="dim">{PHONE ? "The console needs kaiHEN and the same Wi-Fi as this phone." : "The console needs kaiHEN. Use a USB cable or the network."}</p></div>
    {way ? <Checklist r={way} busy={checking} again={() => void check(asked.current)} /> : checking && <p className="dim" role="status"><span className="spin" style={{ display: "inline-block", verticalAlign: "-4px" }} /> Checking the way to the console…</p>}
    <div className="rows">{!PHONE && <div className="row"><span className={`mark ${cable ? "on" : ""}`}><Icon n="plugins" /></span><div className="grow"><b>USB cable</b><p className="dim small">{first && s.usb.phase === "none" ? "Works once nx2upload Companion is on the console. For the first time, set it up below. After that, the cable is enough." : USB_SAYS[s.usb.phase]}</p></div>{own && forget(own)}{cable && <button className="btn main-action" disabled={busy} onClick={() => go("usb")}>Connect</button>}</div>}
      {fresh.map((h) => <div className="row" key={h}><span className="mark on"><Icon n="connect" /></span><div className="grow"><b>{h}</b><p className="dim small">Network{found?.filter((f) => f.host === h).map((f) => `, ${LINK[f.service]}`).join("")}</p></div><button className="btn" disabled={busy} onClick={() => go(h)}>Connect</button></div>)}
      {s.consoles.filter((c) => c !== own).sort((a, b) => b.lastSeen - a.lastSeen).map((c) => <div className="row" key={c.host}><span className={`mark ${found?.some((f) => f.host === c.host) ? "on" : ""}`}><Icon n="games" /></span><div className="grow"><b className="cut">{c.name}</b><p className="dim small">{c.host.startsWith("usb-") ? "USB cable, " : c.name !== c.host && `${c.host}, `}{found?.some((f) => f.host === c.host) ? "online" : `last used ${new Date(c.lastSeen).toLocaleDateString(LANG)}`}{c.paired && ", helper paired"}</p></div>
        {forget(c)}
        <button className="btn" disabled={busy} onClick={() => go(c.host)}>Connect</button></div>)}
    </div>
    <form className="inline" onSubmit={(e) => { e.preventDefault(); go(host); }} style={{ flexWrap: "wrap" }}><label htmlFor="address" className="dim small" style={{ flexBasis: "100%" }}>Not in the list? Type the address that the console shows. A port is optional.</label>
      <input id="address" type="text" style={{ flex: 1 }} placeholder="192.168.1.20 or 192.168.1.20:5000" aria-label="Console address" value={host} onChange={(e) => { typed.current = true; setHost(e.target.value); }} spellCheck={false} />
      <button className="btn main-action" disabled={busy || !host.trim()}>{busy ? "Connecting…" : "Connect"}</button>
    </form>
    <div className="inline"><button className="btn" onClick={() => void look()} disabled={looking}>{looking ? <span className="spin" /> : <Icon n="search" />}{looking ? "Searching…" : "Search again"}</button>{found && !found.length && !looking && <span className="dim small">Still looking{nets.length > 0 && ` on ${nets.join(", ")}`}…</span>}</div>
    {found && !found.length && !looking && <div className="dim small"><p>No Switch 2 answers{nets.length ? ` on ${nets.join(", ")}, the network of this computer` : ". This computer's network is not one that can be searched, so type the address"}. It appears here by itself when:</p><ul style={{ margin: "6px 0 0", paddingLeft: 18 }}><li>it is awake, with airplane mode off</li><li>it is on the same Wi-Fi as this computer. A guest network or a VPN can keep them apart</li><li>the nx2upload helper runs. For the first time, see below</li></ul></div>}
    {first || more ? <section><h2>First time on a console</h2><p className="dim small">{PHONE ? "You do this once, and kaiHEN is all it needs. Choose one way:" : "You do this once, and kaiHEN is all it needs. A cable alone cannot do it, because the console listens to the cable only while nx2upload Companion is open. Choose one way:"}</p><div className="rows" style={{ marginTop: 8 }}>
      <div className="row"><span className="mark"><Icon n="upload" /></span><div className="grow"><b>With NetLoader</b><p className="dim small">On the console, open NetLoader in the homebrew menu and keep it open. This sends nx2upload Companion there and opens it. Then choose Install on the console, and it appears here.</p></div><button className="btn" disabled={busy || sending} onClick={async () => { setSending(true); const p = await ui.run(() => call("netLoader", host)); setSending(false); if (p) ui.say("Sent. On the console, choose Install."); }}>{sending ? "Sending…" : "Send"}</button></div>
      <div className="row"><span className="mark"><Icon n="connect" /></span><div className="grow"><b>Over Wi-Fi</b><p className="dim small">On the console, open OunceShell from the homebrew menu. It comes with kaiHEN. Press the − button: it shows an address, and the console appears here. Connect, and choose Install.</p></div></div>
      <div className="row"><span className="mark"><Icon n="card" /></span><div className="grow"><b>With the SD card, without Wi-Fi</b><p className="dim small">Turn the console off, put its SD card in this computer, and choose the card. This computer's public SSH key goes with it.</p></div><button className="btn" disabled={busy} onClick={async () => { const p = await ui.run(() => call("packCard")); if (p) ui.say("Done. Eject the card, put it in the console, start kaiHEN and open nx2upload."); }}>Choose the card</button></div>
      <div className="row"><span className="mark"><Icon n="play" /></span><div className="grow"><b>Then, on the console</b><p className="dim small">{PHONE ? "Open nx2upload Companion from the homebrew menu. That starts it. From then on it starts with kaiHEN." : "Open nx2upload Companion from the homebrew menu. That starts it. From then on it starts with kaiHEN, and you can use the network or a USB cable."}</p></div></div></div></section>
      : <div className="inline"><button className="btn quiet" onClick={() => setMore(true)}><Icon n="plus" />Set up another console</button></div>}
  </div></div>;
}

const PHONE = window.nx2.platform === "android", LINUX = (window as unknown as { nx2: { platform: string } }).nx2.platform === "linux", WINDOWS = (window as unknown as { nx2: { platform: string } }).nx2.platform === "win32";
const USB_SAYS: Record<AppState["usb"]["phase"], string> = {
  none: "Undock the console, connect the cable at its bottom, and open nx2upload Companion.",
  trying: "A console is connected. Waiting for nx2upload Companion…",
  ready: "Connected and ready.",
  blocked: `A console is connected, but ${WINDOWS ? "Windows needs a driver for it" : LINUX ? "Linux does not let this app use it" : "this computer does not let this app use it. Close other programs that use it, such as Android File Transfer"}.${WINDOWS || LINUX ? " It needs a setup, once: see docs/USB.md at github.com/nx2upload/nx2upload." : ""}`,
};

// ---- files ----
/** The folder that holds it. */
const above = (p: string): string => p.slice(0, p.lastIndexOf("/")) || "/";
const ARCHIVES = /\.(zip|7z|rar|tar|tgz|tar\.(gz|xz|bz2|zst))$/i;
function Files({ s, ui, dir, setDir, find, found, sent }: { s: AppState; ui: Ui; dir: string; setDir(d: string): void; /** Dropped files are in the transfers now. */ sent(): void; /** A file to select and show, until found() is called. */ find: string | null; found(): void }) {
  const [listed, setListed] = useState<string | null>(null);
  const [items, setItems] = useState<DirEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<{ by: "name" | "size"; up: boolean }>({ by: "name", up: true });
  const [filter, setFilter] = useState("");
  const [edit, setEdit] = useState<TextAt | null>(null);
  const last = useRef<string | null>(null);
  const turn = useRef(0);
  const [view, setView] = useState<"columns" | "list">("columns"), columns = view === "columns";
  // What the folders held when they were last read: a column shows it at once, and then what is there now.
  const [lists, setLists] = useState<Record<string, DirEntry[] | string>>({}), [tick, setTick] = useState(0), known = useRef(lists);
  known.current = lists;
  // Always the folder that is open now: what called this may have begun in another one, such as a move that has just ended.
  const here = useRef(dir);
  here.current = dir;
  const load = useCallback(async () => {
    const mine = ++turn.current, d = here.current, mineStill = (): boolean => mine === turn.current && d === here.current;
    setTick(mine);
    try { const l = await call("list", d); if (mineStill()) { setItems(l); setLists((x) => ({ ...x, [d]: l })); setListed(d); setError(null); } } catch (e) { if (mineStill()) setError((e as Error).message); }
  }, []);
  /** What is selected once this folder is open. */
  const then = useRef<string[]>([]);
  const go = useCallback((d: string, names: string[] = []): void => { if (d === dir) setPicked(new Set(names)); else { then.current = names; setDir(d); } last.current = names[0] ?? null; }, [dir, setDir]);
  useEffect(() => { const l = known.current[dir]; setItems(Array.isArray(l) ? l : null); setError(null); setPicked(new Set(then.current)); then.current = []; setFilter(""); void load(); }, [load, dir]);
  useEffect(() => {
    if (!find || !items || listed !== dir) return;
    const e = items.find((x) => join(dir, x.name).toLowerCase() === find.toLowerCase());
    found();
    if (!e) return ui.say(`${base(find)} is not on the card any more. Refresh the library.`, true);
    setPicked(new Set([e.name]));
    last.current = e.name;
    requestAnimationFrame(() => document.querySelector(`[data-name="${CSS.escape(e.name)}"]`)?.scrollIntoView({ block: "center" }));
  }, [find, found, items, listed, dir, ui]);
  const fetched = s.jobs.filter((j) => j.kind === "download" && j.state === "done").length;
  const arrived = s.jobs.filter((j) => j.kind === "upload" && j.state === "done").length;
  useEffect(() => { if (arrived) void load(); }, [arrived, load]);

  const order = useCallback((l: DirEntry[], q = ""): DirEntry[] => l.filter((e) => (s.settings.showTemp || !/\.(nx2up|nx2old|s2xpart)$/i.test(e.name)) && e.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.type - a.type || (sort.by === "size" && !columns ? a.size - b.size : a.name.localeCompare(b.name, undefined, { numeric: true })) * (sort.up || columns ? 1 : -1)), [sort, columns, s.settings.showTemp]);
  const shown = useMemo(() => order(items ?? [], filter), [items, filter, order]);
  const paths = shown.filter((e) => picked.has(e.name)).map((e) => join(dir, e.name));
  const one = paths.length === 1 ? shown.find((e) => picked.has(e.name))! : null;
  // The folders from the card's root to the open one, and then the selected folder.
  const side = columns && one?.type === DIR ? paths[0] : null, chain = useMemo(() => { const p = dir.split("/").filter(Boolean); return ["/", ...p.map((_, i) => "/" + p.slice(0, i + 1).join("/")), ...(side ? [side] : [])]; }, [dir, side]);
  const read = useRef(new Map<string, number>());
  useEffect(() => {
    if (!columns) return;
    let live = true;
    void (async () => { for (const d of chain) { // one at a time: the console answers other things meanwhile
      if (!live) return;
      if (d === dir || (read.current.get(d) === tick && known.current[d])) continue;
      const l = await call("list", d).catch((e: Error) => e.message);
      if (live) { read.current.set(d, tick); setLists((x) => ({ ...x, [d]: l })); }
    } })();
    return () => { live = false; };
  }, [chain, columns, dir, tick]);
  const cells = (d: string, l: DirEntry[]): Cell[] => l.map((e) => ({ name: e.name, path: join(d, e.name), dir: e.type === DIR, size: e.size }));
  const cols: Column[] = chain.map((d, i) => { const l = lists[d]; return { dir: d, next: chain[i + 1], ...(d === dir ? { cells: items && cells(d, shown), error: error ?? undefined } : typeof l === "string" ? { cells: null, error: l } : { cells: l ? cells(d, order(l)) : null }) }; });

  const toggle = (name: string, range: boolean): void => {
    const n = new Set(picked);
    if (range && last.current) { const a = shown.findIndex((e) => e.name === last.current), b = shown.findIndex((e) => e.name === name); if (a >= 0) shown.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((e) => n.add(e.name)); } else if (!n.delete(name)) n.add(name);
    last.current = name;
    setPicked(n);
  };
  const upload = async (locals: string[], to = dir): Promise<boolean> => {
    if (!locals.length) return false;
    const ok = await clearance(ui, locals.map((l) => join(to, base(l))), "write");
    if (ok === null) return false;
    const p = await ui.run(() => call("preview", locals, to));
    if (!p) return false;
    const there = p.changed + p.same, fit = (m: Conflict): boolean => p.free === null || p.need[m] <= p.free, count = (n: number, one: string, many: string): ReactNode => n > 0 && <li>{n} {n === 1 ? one : many}</li>;
    let mode: Conflict = "replace";
    if (there || !fit("replace")) {
      const actions: Ask["actions"] = [];
      if (fit("replace")) actions.push({ label: there ? "Replace all" : "Send", value: "replace" });
      if (there && p.fresh && fit("skip")) actions.push({ label: "Send only new files", value: "skip" });
      if (p.same && p.changed && fit("skip-same-size")) actions.push({ label: "Send new and changed", value: "skip-same-size" });
      if (actions.length) actions[actions.length - 1].style = "main-action"; // Enter takes the last one
      const r = await ui.ask({ title: !actions.length ? "This does not fit" : p.files === 1 ? `${base(locals[0])} already exists` : `${there} of ${p.files} files already exist`, actions, body: <div className="gap">
        {there > 0 && <ul className="steps">{count(p.fresh, "new file", "new files")}{count(p.changed, "file with another size", "files with another size")}{count(p.same, "file of the same size, perhaps identical", "files of the same size, perhaps identical")}</ul>}
        {p.names.length > 0 && <details><summary>Files with another size</summary><div className="small dim tall">{p.names.map((n) => <div key={n}>{n}</div>)}{p.changed > p.names.length && <div>and {p.changed - p.names.length} more</div>}</div></details>}
        <p className="dim small">{size(p.bytes)} in all.{p.free !== null && ` ${size(p.free)} is free on the card${there && !fit("replace") ? `, and replacing everything needs ${size(p.need.replace)}` : ""}.`}{there > 0 && actions.length > 0 && " An existing file is replaced only after its new copy has been checked."}{!actions.length && " Make room first. Emptying the trash also frees space."}</p></div> });
      if (!r) return false;
      mode = r.value as Conflict;
    }
    let open = false;
    if (locals.every((l) => ARCHIVES.test(l))) {
      const r = await ui.ask({ title: locals.length === 1 ? `Unpack ${base(locals[0])}?` : `Unpack ${locals.length} archives?`, body: "The archive is unpacked on this computer. Files with the same name on the card are replaced, each only after its new copy has been checked.", actions: [{ label: "Send as it is", value: "no" }, { label: "Send what is inside", value: "yes", style: "main-action" }] });
      if (!r) return false;
      open = r.value === "yes";
    }
    return !!(await ui.run(async () => { const n = await call(open ? "sendUnpacked" : "upload", locals, to, open ? "replace" : mode, ok); ui.say(n ? `${n} ${n === 1 ? "file" : "files"} added to transfers` : "Nothing to send: the folder is empty", !n); return n > 0; }));
  };
  const drop = async (locals: string[], to?: string): Promise<void> => { if (await upload(locals, to)) sent(); };
  const named = async (title: string, input: string, label: string, where = dir): Promise<string | null> => { const r = await ui.ask({ title, input, actions: [{ label, value: "y", style: "main-action" }] }); return r ? ((await ui.run(() => call("joinPath", where, r.text.trim()))) ?? null) : null; };
  const makeFolder = async (): Promise<void> => { const p = await named("New folder", "", "Create", side ?? dir); if (!p) return; const ok = await clearance(ui, [p], "write"); if (ok !== null) { await ui.run(() => call("mkdir", p, ok)); void load(); } };
  const rename = async (): Promise<void> => { const p = await named("Rename", one!.name, "Rename"); if (!p || p === paths[0]) return; const ok = await clearance(ui, [paths[0]], "remove"); if (ok !== null) { await ui.run(() => call("rename", paths[0], p, ok)); setPicked(new Set()); void load(); } };
  const [moving, setMoving] = useState<string[] | null>(null);
  const move = async (list: string[], to: string): Promise<void> => {
    let ok = await clearance(ui, list, "remove");
    if (ok === null) return;
    const w = await clearance(ui, list.map((p) => join(to, base(p))), "write");
    if (w === null) return;
    ok = ok || w;
    await ui.run(async () => {
      const done = await call("move", list, to, ok);
      ui.say(`${done.length === 1 ? base(done[0][0]) : `${done.length} items`} moved to ${to === "/" ? "the SD card's root" : to}`, false, { label: "Undo", run: () => void ui.run(async () => { await call("move", done.map(([, b]) => b), above(done[0][0]), ok); void load(); }, "Moved back") });
    });
    setPicked((p) => new Set([...p].filter((n) => !list.includes(join(dir, n))))); // an open folder that did not move stays open
    void load();
  };
  // Dropping on a folder: files from this computer are sent into it, and those from the card move there.
  const held = useRef<string[]>([]), [target, setTarget] = useState<string | null>(null), seen = useRef(new WeakSet<Event>());
  // A column takes what its folders do not, so each event is looked at once.
  const once = (e: DragEvent): boolean => { if (seen.current.has(e.nativeEvent)) return false; seen.current.add(e.nativeEvent); return true; };
  // A folder that is held over for a moment opens in the next column.
  const spring = useRef<{ to: string; t: ReturnType<typeof setTimeout> } | null>(null);
  const relax = (): void => { if (spring.current) clearTimeout(spring.current.t); spring.current = null; };
  const duplicate = async (list: string[], to: string): Promise<void> => {
    const ok = await clearance(ui, list.map((p) => join(to, base(p))), "write");
    if (ok === null) return;
    await ui.run(async () => { for (const p of list) await call("copy", p, join(to, base(p)), ok); }, "Copied");
    void load();
  };
  const into = (to: string): Record<string, unknown> => ({
    "data-into": target === to ? "on" : "",
    onDragOver: (e: DragEvent) => {
      if (!once(e)) return;
      if (columns && to !== side && spring.current?.to !== to) { relax(); if (to !== dir && !chain.includes(to) && !held.current.includes(to)) spring.current = { to, t: setTimeout(() => go(above(to), [base(to)]), 800) }; }
      const own = e.dataTransfer.types.includes(FROM_CARD);
      if (own && held.current.some((p) => above(p) === to || p === to || to.startsWith(p + "/"))) { if (target) setTarget(null); return; }
      e.preventDefault();
      e.dataTransfer.dropEffect = own && !(e.altKey && s.status?.kind === "nx2d") ? "move" : "copy";
      if (target !== to) setTarget(to);
    },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { setTarget(null); if (spring.current?.to === to) relax(); } },
    onDrop: (e: DragEvent) => {
      if (!once(e)) return;
      e.preventDefault();
      relax();
      setTarget(null);
      const d = dragged(e);
      held.current = [];
      if (d?.from === "card" && e.altKey && s.status?.kind === "nx2d") void duplicate(d.paths, to);
      else if (d?.from === "card") void move(d.paths, to);
      else void drop(d ? d.paths : [...e.dataTransfer.files].map((x) => window.nx2.pathOf(x)).filter(Boolean), to);
    },
  });
  const copy = async (): Promise<void> => { const p = await named("Copy on the console", one!.name.replace(/(\.[^.]*)?$/, " copy$1"), "Copy"); if (p) { await ui.run(() => call("copy", paths[0], p), "Copied"); void load(); } };
  const remove = async (forGood = false): Promise<void> => {
    const ok = await clearance(ui, paths, "remove");
    if (ok === null) return;
    const what = one ? one.name : `${paths.length} items`;
    if (forGood) {
      const folders = shown.some((e) => picked.has(e.name) && e.type === DIR);
      if (!(await ui.ask({ title: `Delete ${what} for good?`, body: `${folders ? "Everything inside the folders is deleted too. " : ""}This does not go to the trash and cannot be undone.`, actions: [{ label: "Delete for good", value: "y", style: "danger" }] }))) return;
      await ui.run(() => call("remove", paths, ok), "Deleted for good");
    } else await ui.run(async () => { const d = await call("trash", paths, ok); ui.say(`${what} moved to the trash`, false, { label: "Undo", run: () => void ui.run(async () => { await call("trashUndo", d.id, ok); void load(); }, "Put back") }); });
    setPicked(new Set());
    void load();
  };
  const download = async (to?: string, which = paths): Promise<void> => {
    const r = await ui.ask({ title: which.length === 1 ? `Download ${base(which[0])}` : `Download ${which.length} items`, body: <>To {to ?? s.settings.downloadDir}</>, actions: [{ label: "Skip existing files", value: "skip" }, { label: "Replace existing files", value: "replace", style: "main-action" }] });
    if (r) await ui.run(async () => { const n = await call("download", which, r.value, to); ui.say(`${n} ${n === 1 ? "file" : "files"} added to transfers`); });
  };
  // Dragging out: the system can only take files that are on this computer. The first drag fetches
  // them, and the next one carries them.
  const drag = async (list: string[]): Promise<void> => { await ui.run(async () => { if ((await call("dragOut", list)) === "fetching") { setWaiting(list); ui.say("Getting a copy ready. Drag it again when this app says so."); } }); };
  const [waiting, setWaiting] = useState<string[] | null>(null), [ready, setReady] = useState<string>("");
  const dragJobs = s.jobs.filter((j) => j.group?.startsWith("drag:") && !["done", "skipped"].includes(j.state)), dragBusy = dragJobs.some((j) => j.state !== "failed" && j.state !== "paused");
  useEffect(() => { if (!waiting || dragBusy) return; if (dragJobs.length) { setWaiting(null); ui.say("The copy for dragging could not be made. Transfers shows why.", true); return; } setReady(JSON.stringify(waiting)); setWaiting(null); ui.say("Ready. Drag it to a folder or the desktop now."); }, [waiting, dragBusy, dragJobs.length, ui]);
  const [menu, setMenu] = useState<MenuAt | null>(null), [trash, setTrash] = useState(false), [two, setTwo] = useKept("files.two", localStorage.getItem("files.two") === "1");
  const closeMenu = useCallback(() => setMenu(null), []);
  const places = usePlaces(s.status?.host ?? "", dir);
  const below = (e: { currentTarget: HTMLElement }, items: MenuItem[]): void => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom + 4, items }); };
  // The star is for the selected folder, or else for the open one.
  const starred = one?.type === DIR ? paths[0] : dir;
  const dragProps = (list: () => string[]) => ({
    draggable: true,
    onDragStart: (ev: DragEvent) => { const l = list(); if (ready === JSON.stringify(l)) { ev.preventDefault(); setReady(""); void drag(l); return; } held.current = l; ev.dataTransfer.setData(DRAG, JSON.stringify({ from: "card", paths: l } satisfies Dragged)); ev.dataTransfer.setData(FROM_CARD, "1"); ev.dataTransfer.effectAllowed = "copyMove"; },
    onDragEnd: (ev: DragEvent) => { const l = held.current; held.current = []; relax(); setTarget(null); if (l.length && ev.dataTransfer.dropEffect === "none" && (ev.clientX <= 0 || ev.clientY <= 0 || ev.clientX >= innerWidth || ev.clientY >= innerHeight)) void drag(l); },
  });
  const checksum = async (): Promise<void> => { ui.say("Reading the file…"); const h = await ui.run(() => call("hash", paths[0])); if (h) ui.say(h); };
  const TEXT = /\.(txt|ini|json|cfg|conf|log|md|xml|toml|ya?ml|markdown)$|^(readme|license|changelog)$/i;
  const itemMenu = (): MenuItem[] => [
    ...(one?.type === DIR ? [{ label: "Open", n: "files" as const, run: () => setDir(paths[0]) }] : one && TEXT.test(one.name) ? [...(canRead(one.name) ? [{ label: "Read", n: "text" as const, run: () => void openText(paths[0]) }] : []), { label: "Edit", n: "edit" as const, run: () => void openText(paths[0], "edit") }] : []),
    { label: "Download", n: "download", run: () => void download() },
    { label: "Copy the SD path", n: "copy", run: () => void ui.run(() => navigator.clipboard.writeText(paths.join("\n")), "Copied") },
    ...(one ? [{ label: "Rename", n: "edit" as const, run: () => void rename() }] : []),
    { label: "Move to…", n: "move", run: () => setMoving(paths) },
    ...(one && one.type !== DIR && s.status?.kind === "nx2d" ? [{ label: "Copy on the console", n: "copy" as const, run: () => void copy() }] : []),
    ...(one && one.type !== DIR && s.status?.kind !== "ftp" ? [{ label: "Checksum", n: "hash" as const, run: () => void checksum() }] : []),
    ...(one?.type === DIR ? [{ label: places.pins.includes(paths[0]) ? "Unpin" : "Pin", n: "star" as const, run: () => places.toggle(paths[0]) }] : []),
    "line", { label: "Move to the trash", n: "trash", run: () => void remove(), hint: "Del" }, { label: "Delete for good", n: "trash", danger: true, run: () => void remove(true) },
  ];
  const openText = async (p: string, how: "read" | "edit" = "read"): Promise<void> => { const t = await ui.run(() => call("readText", p)); if (t !== undefined) setEdit({ path: p, text: t, how }); };
  const parts = dir.split("/").filter(Boolean);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (document.querySelector(".dialog,.pop") || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== "checkbox") return;
    const mod = e.metaKey || e.ctrlKey;
    const step = columns && !mod && !e.altKey ? e.key : "", spot = shown.findIndex((x) => x.name === last.current && picked.has(x.name));
    if ((step === "ArrowDown" || step === "ArrowUp") && shown.length) { const n = spot < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, spot + (step === "ArrowDown" ? 1 : -1))); if (e.shiftKey) { last.current = shown[n].name; setPicked(new Set([...picked, shown[n].name])); } else go(dir, [shown[n].name]); }
    else if (step === "ArrowRight" && side) { const l = lists[side]; go(side, Array.isArray(l) && l.length ? [order(l)[0]?.name].filter(Boolean) : []); }
    else if (step === "ArrowLeft" && parts.length) go(above(dir), [base(dir)]);
    else if ((e.key === "ArrowUp" && (mod || e.altKey)) || (e.key === "Backspace" && !mod)) { if (parts.length) setDir("/" + parts.slice(0, -1).join("/")); }
    else if (mod && e.key.toLowerCase() === "a") setPicked(new Set(shown.map((x) => x.name)));
    else if (e.key === "Escape") setPicked(new Set());
    else if ((e.key === "Delete" || (mod && e.key === "Backspace")) && paths.length) void remove();
    else return;
    e.preventDefault();
  };
  useEffect(() => { const f = (e: KeyboardEvent): void => keys.current(e); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);
  // The menu is built after the selection has changed.
  const [asked, setAsked] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { if (asked) { setMenu({ ...asked, items: itemMenu() }); setAsked(null); } });
  const total = shown.filter((e) => picked.has(e.name)).reduce((n, e) => n + (e.type === DIR ? 0 : e.size), 0);
  const head = (by: "name" | "size", t: string): ReactNode => <button onClick={() => setSort({ by, up: sort.by === by ? !sort.up : by === "name" })}>{t}{sort.by === by && (sort.up ? " ↑" : " ↓")}</button>;

  return <>
    <div className="head"><IconBtn n="up" label={`Parent folder (${MOD}↑)`} disabled={!parts.length} onClick={() => setDir("/" + parts.slice(0, -1).join("/"))} /><nav className="crumbs" aria-label="Folder" title={dir}><button aria-label="SD card" {...into("/")} onClick={() => setDir("/")}><Icon n="card" />{parts.length < 3 && " SD card"}</button>{parts.length > 2 && <span className="mid"><i>/</i><button aria-label="Folders between" onClick={(e) => below(e, parts.slice(0, -1).map((p, i) => ({ label: p, n: "files" as const, run: () => setDir("/" + parts.slice(0, i + 1).join("/")) })))}>…</button></span>}{parts.map((p, i) => i >= parts.length - (parts.length > 2 ? 1 : 2) && <span key={i}><i>/</i><button {...into("/" + parts.slice(0, i + 1).join("/"))} onClick={() => setDir("/" + parts.slice(0, i + 1).join("/"))}>{p}</button></span>)}</nav>
      {s.status && s.status.freeBytes !== null && <div className="space"><span className="small num"><Icon n="card" size={14} /> {size(s.status.freeBytes)} free{s.status.totalBytes && <span className="dim"> of {size(s.status.totalBytes)}</span>}</span>{s.status.totalBytes && <div className={`bar ${s.status.freeBytes / s.status.totalBytes < 0.05 ? "full" : ""}`}><i style={{ width: `${(1 - s.status.freeBytes / s.status.totalBytes) * 100}%` }} /></div>}</div>}
      <Search label="Filter" value={filter} set={setFilter} width={130} />
      <div className="tabs" role="group" aria-label="View">{(["columns", "list"] as const).map((v) => <button key={v} title={v === "columns" ? "Column view" : "List view"} aria-label={v === "columns" ? "Column view" : "List view"} aria-pressed={view === v} onClick={() => setView(v)}><Icon n={v} /></button>)}</div>
      <button className="btn main-action" onClick={async () => void upload((await ui.run(() => call("pick", "files"))) ?? [], side ?? dir)}><Icon n="upload" />Send files</button>
    </div>
    <div className="tools" role="toolbar" aria-label="Files">
      <IconBtn n="download" label="Download" disabled={!paths.length} onClick={() => void download()} />
      <IconBtn n="text" label="Open the text" disabled={!one || one.type === DIR || !TEXT.test(one.name)} onClick={() => void openText(paths[0])} />
      <IconBtn n="edit" label="Rename" disabled={!one} onClick={() => void rename()} />
      <IconBtn n="move" label="Move to another folder" disabled={!paths.length} onClick={() => setMoving(paths)} />
      <IconBtn n="copy" label="Copy on the console" disabled={!one || one.type === DIR || s.status?.kind !== "nx2d"} onClick={() => void copy()} />
      <IconBtn n="clip" label="Copy the SD path" disabled={!paths.length} onClick={() => void ui.run(() => navigator.clipboard.writeText(paths.join("\n")), "Copied")} />
      <IconBtn n="hash" label="Checksum" disabled={!one || one.type === DIR || s.status?.kind === "ftp"} onClick={() => void checksum()} />
      <IconBtn n="trash" label="Move to the trash (Del)" danger disabled={!paths.length} onClick={() => void remove()} />
      <IconBtn n="shred" label="Delete for good" danger disabled={!paths.length} onClick={() => void remove(true)} />
      <hr />
      <IconBtn n="star" label={places.pins.includes(starred) ? "Unpin this folder" : "Pin this folder"} disabled={starred === "/"} keep={{ "aria-pressed": places.pins.includes(starred) }} onClick={() => places.toggle(starred)} />
      <IconBtn n="folderAdd" label="New folder" onClick={() => void makeFolder()} />
      <IconBtn n="folderUp" label="Send a folder" onClick={() => void (async () => upload((await ui.run(() => call("pick", "folder"))) ?? [], side ?? dir))()} />
      <IconBtn n="history" label="Deleted files" onClick={() => setTrash(true)} />
      <hr />
      <IconBtn n="panes" label="Show this computer beside the card" keep={{ "aria-pressed": two }} onClick={() => { localStorage.setItem("files.two", two ? "" : "1"); setTwo(!two); }} />
      <Refresh onClick={() => void load()} />
      <span className="dim small num count">{paths.length > 0 && <>{paths.length} selected{total > 0 && `, ${size(total)}`}</>}</span>
    </div>
    <div className={`folders ${two ? "panes" : "one"}`}>{two && <LocalPane ui={ui} send={upload} receive={(l, d) => void download(d, l)} tick={fetched} />}
    <Drop hint={`Send to ${dir === "/" ? "the SD card" : dir}`} onFiles={(l) => void drop(l)} bare={columns}>
      {columns ? <div className="finder">{places.pins.length > 0 && <nav className="pins" aria-label="Pinned folders"><b className="dim small">Pinned</b>{places.pins.map((d) => <button key={d} title={d} className={`cell ${d === dir ? "trail" : ""}`} {...into(d)} onClick={() => go(d)} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: [{ label: "Unpin this folder", n: "star", run: () => places.toggle(d) }] }); }}><span className="kind dir"><Icon n="files" size={16} /></span><span className="cut">{base(d)}</span></button>)}</nav>}
        <Columns label="SD card" cols={cols} at={dir} picked={new Set(paths)} into={into} open={(c) => { if (c.dir) go(c.path); else if (TEXT.test(c.name)) void openText(c.path); }}
          pick={(col, c, how) => { if (how === "one" || col.dir !== dir) go(col.dir, [c.name]); else toggle(c.name, how === "range"); }}
          drag={(c) => dragProps(() => (above(c.path) === dir && picked.has(c.name) ? paths : [c.path]))}
          menu={(col, c, e) => { e.preventDefault(); const at = { x: e.clientX, y: e.clientY }; if (col.dir !== dir || !picked.has(c.name)) go(col.dir, [c.name]); setAsked(at); }}
          end={one && one.type !== DIR && <FileCard c={{ name: one.name, path: paths[0], dir: false, size: one.size }}>{TEXT.test(one.name) && <button className="btn" onClick={() => void openText(paths[0])}><Icon n="text" />Open</button>}<button className="btn" onClick={() => void download()}><Icon n="download" />Download</button></FileCard>} /></div>
      : error ? <Empty icon="warn"><p>{error}</p><button className="btn" onClick={() => void load()}>Try again</button></Empty> : !items ? <Busy>Loading…</Busy> : !shown.length ? <Empty icon={filter ? "search" : "files"}><p>{filter ? "No name matches the filter." : "This folder is empty. Drop files here to send them."}</p></Empty> :
        <table><thead><tr><th className="c"><input type="checkbox" aria-label="Select all" checked={picked.size > 0 && picked.size === shown.length} onChange={(e) => setPicked(new Set(e.target.checked ? shown.map((x) => x.name) : []))} /></th><th aria-sort={sort.by !== "name" ? undefined : sort.up ? "ascending" : "descending"}>{head("name", "Name")}</th><th className="r" style={{ width: 120 }} aria-sort={sort.by !== "size" ? undefined : sort.up ? "ascending" : "descending"}>{head("size", "Size")}</th></tr></thead>
          <tbody>{shown.map((e) => <tr key={e.name} data-name={e.name} {...(e.type === DIR ? into(join(dir, e.name)) : {})} className={picked.has(e.name) ? "pick" : ""} onClick={(ev) => toggle(e.name, ev.shiftKey)} onDoubleClick={() => { if (e.type === DIR) setDir(join(dir, e.name)); }}
            onContextMenu={(ev) => { ev.preventDefault(); const at = { x: ev.clientX, y: ev.clientY }; if (!picked.has(e.name)) setPicked(new Set([e.name])); setAsked(at); }}
            {...dragProps(() => (picked.has(e.name) ? paths : [join(dir, e.name)]))}>
            <td className="c"><input type="checkbox" aria-label={`Select ${e.name}`} checked={picked.has(e.name)} onClick={(ev) => { ev.stopPropagation(); toggle(e.name, ev.shiftKey); }} readOnly /></td>
            <td title={e.name}><span className={`kind ${e.type === DIR ? "dir" : ""}`}><Icon n={e.type === DIR ? "files" : fileIcon(e.name)} size={17} /></span>{e.type === DIR ? <button className="link folder" onClick={(ev) => { ev.stopPropagation(); setDir(join(dir, e.name)); }}>{e.name}</button> : TEXT.test(e.name) ? <button className="link" onClick={(ev) => { ev.stopPropagation(); void openText(join(dir, e.name)); }}>{e.name}</button> : e.name}</td>
            <td className="r num dim">{e.type === DIR ? "" : size(e.size)}</td></tr>)}</tbody></table>}
    </Drop></div>
    {moving && <MoveDialog ui={ui} from={dir} count={moving.length === 1 ? base(moving[0]) : `${moving.length} items`} end={(to) => { const l = moving; setMoving(null); if (to) void move(l, to); }} />}{menu && <Menu at={menu} close={closeMenu} />}{trash && <TrashDialog ui={ui} close={() => setTrash(false)} changed={() => void load()} />}
    {edit && <TextDialog key={edit.path} at={edit} ui={ui} close={() => setEdit(null)} saved={() => { setEdit(null); void load(); }} />}
  </>;
}

// ---- transfers ----
const CHECKED = { crc: "checked by CRC", sha256: "checked by SHA-256", readback: "checked by reading back", size: "size checked only" };
const JOB_ORDER = { active: 0, verifying: 0, failed: 1, paused: 2, waiting: 3, done: 4, skipped: 4 };
const JOB_HEADS: Head[] = [{ label: "Status", by: "status" }, { label: "Size", by: "size", down: true, num: true }, { label: "Speed", by: "speed", down: true, num: true, wide: true }, { label: "Duration", by: "duration", down: true, num: true }, { label: "Started", by: "started", down: true }, { label: "Finished", by: "finished", down: true }];
const folder = (p: string): string => p.slice(0, p.lastIndexOf("/")) || "/";
/** 0:07, 12:30, 1:02:05 */
const clock = (s: number): string => { const p = (n: number): string => String(n).padStart(2, "0"), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };
/** Bytes a second: now, or over the whole transfer once it is done. */
const speed = (j: Job, now: number): number | null => { const t = spent(j, now); return j.state === "active" ? j.rate || null : j.state === "done" && t > 2 ? Math.round(j.size / t) : null; };
const Stamp = ({ ms }: { ms: number }): ReactNode => <time className="small num" dateTime={new Date(ms).toISOString()} title={new Date(ms).toLocaleString(LANG, { dateStyle: "full", timeStyle: "medium" })}>{when(ms)}</time>;
function JobRow({ j, ui, now, first }: { j: Job; ui: Ui; now: number; first: boolean }) {
  const q = (op: string) => () => void ui.run(() => call("queue", op, j.id));
  const still = stalled(j, now), took = spent(j, now), rate = speed(j, now), pct = j.size ? Math.floor((j.done / j.size) * 100) : 0;
  const open = ["active", "verifying", "paused"].includes(j.state);
  const status = { waiting: "Waiting", active: j.error ? "Trying again" : still ? `Stalled, ${pct}%` : `${j.kind === "upload" ? "Sending" : "Fetching"}, ${pct}%`, verifying: "Checking", paused: `Paused, ${pct}%`, done: "Done", skipped: "Skipped", failed: "Failed" }[j.state];
  const more = { waiting: "", active: j.error ?? (still ? `Nothing has moved for ${time(still)}. Is the console awake?` : `${size(j.done)} of ${size(j.size)}${j.rate > 0 ? `, ${time((j.size - j.done) / j.rate)} left` : ""}`), verifying: "Comparing the copy with the original", paused: `${size(j.done)} of ${size(j.size)}`, done: "", skipped: "Already there", failed: j.error ?? "" }[j.state];
  const tone = j.state === "failed" ? "var(--bad)" : still || (j.state === "active" && j.error) ? "var(--warn)" : undefined;
  return <Item title={base(j.remote)} sub={<span title={`${j.local}\n${j.remote}`}>{j.kind === "upload" ? `To ${folder(j.remote)}` : j.via ? "From KaiDump" : `From ${folder(j.remote)}`}</span>}
    art={<span className={`mark ${j.state === "failed" ? "bad" : j.state === "done" ? "good" : ["active", "verifying"].includes(j.state) ? "on" : ""}`}><Icon n={j.state === "failed" ? "warn" : j.state === "done" || j.state === "skipped" ? "check" : j.state === "paused" ? "pause" : j.kind === "upload" ? "upload" : "download"} /></span>}
    notes={<>{open && <div className="bar" style={{ marginTop: 6 }} role="progressbar" aria-valuenow={pct} aria-label={base(j.remote)}><i style={{ width: `${j.size ? (j.done / j.size) * 100 : 100}%` }} /></div>}{more && <p className="small num sel" style={{ color: tone ?? "var(--dim)" }}>{more}</p>}</>}
    cells={[<span style={{ color: tone }} title={j.state === "done" ? CHECKED[j.verified ?? "size"] : undefined}>{status}</span>, size(j.size), rate && `${size(Math.round(rate))}/s`, j.since || j.spent !== undefined ? <span title="Time spent working on it, without pauses">{clock(Math.max(1, took))}</span> : null,
      j.startedAt ? <Stamp ms={j.startedAt} /> : j.addedAt && j.state === "waiting" && <span className="dim">Added <Stamp ms={j.addedAt} /></span>, j.finishedAt && <Stamp ms={j.finishedAt} />]} facts={[]}
    actions={<>{!first && (j.state === "waiting" || j.state === "paused") && <button className="btn" title="Goes before the others that wait. The file on its way is not interrupted." onClick={q("next")}>Send next</button>}
      {(j.state === "active" || j.state === "waiting") && <IconBtn n="pause" label="Pause" onClick={q("pause")} />}
      {j.state === "paused" && <IconBtn n="play" label="Resume" onClick={q("resume")} />}{j.state === "failed" && <button className="btn" onClick={q("resume")}><Icon n="refresh" />Retry</button>}
      <IconBtn n="close" label="Remove from the list" onClick={q("remove")} /></>} />;
}
function Transfers({ s, ui }: { s: AppState; ui: Ui }) {
  const some = (...st: Job["state"][]): boolean => s.jobs.some((j) => st.includes(j.state));
  const pend = s.jobs.filter((j) => ["active", "verifying", "waiting", "paused"].includes(j.state));
  const now = useClock(some("active", "verifying")), first = s.jobs.find((j) => j.state === "waiting"); // the one that goes next, however the list is sorted
  const [order, setOrder] = useOrder("transfers", "status");
  const jobs = sorted(s.jobs, order, (j, by) => (by === "status" ? JOB_ORDER[j.state] : by === "size" ? j.size : by === "speed" ? speed(j, now) : by === "duration" ? (j.since || j.spent !== undefined ? spent(j, now) : null) : by === "started" ? j.startedAt : by === "finished" ? j.finishedAt : base(j.remote)), (a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  return <><div className="head"><h1>Transfers</h1>{pend.length > 0 && <span className="dim small num">{pend.length} to go, {size(pend.reduce((a, j) => a + j.size - j.done, 0))}</span>}
    <button className="btn" onClick={() => void ui.run(() => call("open", "downloads"))}><Icon n="external" />Open downloads</button>
    {some("done", "skipped") && <button className="btn" onClick={() => void ui.run(() => call("queue", "clear"))}>Clear finished</button>}
    {some("active", "waiting") ? <button className="btn" onClick={() => void ui.run(() => call("queue", "pauseAll"))}><Icon n="pause" />Pause all</button> : some("paused") && <button className="btn main-action" disabled={!s.status} onClick={() => void ui.run(() => call("queue", "resumeAll"))}><Icon n="play" />Resume all</button>}</div>
    <div className="body">{jobs.length ? <Shelf view="list" first="File" heads={JOB_HEADS} order={order} setOrder={setOrder}>{jobs.slice(0, 300).map((j) => <JobRow key={j.id} j={j} ui={ui} now={now} first={j === first || jobs.length === 1} />)}</Shelf> : <Empty icon="transfers"><p>No transfers. Send files from the Files page, or drop them there.</p></Empty>}{jobs.length > 300 && <p className="dim small">and {jobs.length - 300} more</p>}</div></>;
}

// ---- library ----
/** Through nx2upload Companion, which has to be open on the console. */
async function launchApp(ui: Ui, path: string, title: string, switch1 = false): Promise<void> {
  if (switch1 && !(await ui.ask({ title: `Launch ${title}?`, body: "It was built for Switch 1 and can crash a Switch 2.", actions: [{ label: "Launch", value: "y", style: "main-action" }] }))) return;
  for (;;) {
    ui.say(`Opening ${title} on the console…`);
    const o = await ui.run(() => call("openApp", path));
    if (!o) return;
    if (o.state === "opened") return ui.say(`${title} opens on the console`);
    if (!(await ui.ask({ title: o.state === "closed" ? "Open nx2upload Companion first" : `${title} did not open`, body: o.state === "closed" ? `Open nx2upload Companion from the homebrew menu and leave it on the screen. Then ${title} can start from here.` : o.why, actions: [{ label: "Try again", value: "y", style: "main-action" }] }))) return;
  }
}
const APP_HEADS: Head[] = [{ label: "Version", by: "version" }, { label: "Status", by: "status" }, { label: "Made for", by: "for", down: true, wide: true }, { label: "Size", by: "size", down: true, num: true, wide: "most" }];
const metaKey = (i: LibraryItem): string => `${i.path}\n${i.size}`;
const COMPANION = "/switch/nx2upload/nx2upload.nro";
interface EntryActions { busy: boolean; launch(it: LibraryItem, title: string, switch1: boolean): void; reveal(p: string): void; remove(it: LibraryItem, title: string): void }
/** What the Store knows about a file on the card. */
/** What the console opens for homebrew. It is often a copy of an app in /switch, such as sphaira. */
const MENU = "/hbmenu.nro";
interface Known { m: Installed; version: ReactNode; status: ReactNode; tag?: ReactNode; notes?: ReactNode; buttons?: ReactNode; open?(): void }
function Entry({ it, known, act, shop, menu }: { it: LibraryItem; known?: NroMeta; /** The homebrew menu is this file, or a copy of it. */ menu: boolean; act: EntryActions; shop?: Known }) {
  const [read, setM] = useState<NroMeta | null>(null), m = read ?? known ?? null;
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (it.format !== "nro") return;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); let read = false; call("nroLast", it.path, it.size).then((x) => { if (x && !read) setM(x); }, () => {}); call("nroMeta", it.path, it.size).then((x) => { read = true; setM(x); }, () => {}); } });
    o.observe(ref.current!);
    return () => o.disconnect();
  }, [it]);
  const title = m?.title || it.name;
  const art = m?.icon ? <img src={m.icon} alt="" /> : <Icon n={fileIcon(`x.${it.format}`)} size={24} />;
  const buttons = <>{shop?.buttons}{it.format === "nro" && it.path.toLowerCase() !== COMPANION && <button className="btn tint" title={`Launch ${title}`} disabled={act.busy} onClick={() => act.launch(it, title, !!m && !m.switch2)}><Icon n="play" /><span className="wide-only">Launch</span></button>}<IconBtn n="files" label={`View files of ${title}`} onClick={() => act.reveal(it.path)} />{it.path.toLowerCase() !== MENU ? <IconBtn n="trash" label={`Delete ${title}`} danger disabled={act.busy} onClick={() => act.remove(it, title)} /> : <span className="btn-gap" aria-hidden="true" />}</>;
  const type = m && (m.switch2 ? "Switch 2" : <span style={{ color: "var(--warn)" }} title="Built for Switch 1. It can crash a Switch 2.">Switch 1</span>);
  return <Item el={(e) => { ref.current = e; }} art={<div className="icon" aria-hidden="true">{art}</div>} title={title} open={shop?.open} tag={menu ? <>{shop?.tag}<span className="tag" title="The console opens this app for homebrew">Homebrew menu</span></> : shop?.tag} notes={shop?.notes} sub={<span title={it.path}>{m?.author && m.author !== title ? m.author : "Homebrew"}</span>} actions={buttons}
    cells={[shop?.version || m?.version, shop?.status, type, size(it.size)]} facts={[<>{shop?.version || m?.version}{(shop?.version || m?.version) && ", "}{size(it.size)}</>, shop?.status, type && <>Made for {type}</>, <span title={it.path}>{it.path}</span>]} />;
}
/** The Store's filters Installed and Updates Pending: everything on the card, with what the Store knows about it. */
function Library({ s, ui, reveal, mine, shop, fits, updates, q, setQ, choices, note, again, changed }: { s: AppState; ui: Ui; reveal(p: string): void; mine: Installed[] | null; shop(m: Installed): Known; /** The category. */ fits(m?: Installed): boolean; updates: boolean; q: string; setQ(q: string): void; choices: ReactNode; note: ReactNode; /** Goes up when the card is to be read anew. */ again: number; /** Something was deleted. */ changed(): void }) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [metas, setMetas] = useState<Map<string, NroMeta>>(new Map()); // for sorting by what is inside the files
  const [order, setOrder] = useOrder("apps", "name");
  const [view, setView] = useView();
  const [opening, setOpening] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const host = s.status?.host, turn = useRef(0);
  const load = useCallback(async (fresh = false) => {
    const mine = ++turn.current;
    setReading(true);
    if (!fresh) { const last = await call("libraryLast").catch(() => null); if (mine !== turn.current) return; if (last) setItems(last.items); }
    const now = await ui.run(() => call("library", fresh));
    if (mine !== turn.current) return;
    setReading(false);
    setItems((old) => (!now ? old ?? [] : old && !fresh && JSON.stringify(old) === JSON.stringify(now) ? old : now));
  }, [ui]);
  useEffect(() => { setItems(null); void load(); return () => { turn.current++; }; }, [load, host]);
  useEffect(() => { if (again) void load(true); }, [again, load]);
  const has = useRef<LibraryItem[] | null>(null);
  has.current = items;
  useEffect(() => { // an app that was just installed or updated
    if (mine && has.current && mine.some((m) => !m.plugin && !has.current!.some((i) => i.path.toLowerCase() === m.path.toLowerCase() && i.size === m.size))) void load(true);
  }, [mine, load]);
  // Games and disc images are not apps. They stay in `items`, because a folder that holds one must not go as a whole (own).
  // The homebrew menu has a row of its own only when it is not a copy of an app that is in the list.
  const [apps, menu] = useMemo(() => {
    const l = (items ?? []).filter((i) => i.kind === "homebrew"), m = l.find((i) => i.path.toLowerCase() === MENU), twin = m && l.find((i) => i !== m && i.size === m.size && i.path.toLowerCase().startsWith("/switch/"));
    return [twin ? l.filter((i) => i !== m) : l, (twin ?? m)?.path];
  }, [items]);
  const inside = order.by === "version" || order.by === "for";
  useEffect(() => {
    let live = true;
    void (async () => {
      const got = new Map<string, NroMeta>(), put = (): void => { if (live && got.size) { const now = new Map(got); setMetas((m) => new Map([...m, ...now])); } };
      await Promise.all(apps.map(async (i) => { const m = await call("nroLast", i.path, i.size).catch(() => null); if (m) got.set(metaKey(i), m); }));
      put();
      if (inside) for (const i of apps) { if (!live) return; if (!got.has(metaKey(i))) { const m = await call("nroMeta", i.path, i.size).catch(() => null); if (m) got.set(metaKey(i), m); } }
      if (inside) put();
    })();
    return () => { live = false; };
  }, [apps, inside]);
  const nameOf = (i: LibraryItem): string => metas.get(metaKey(i))?.title || i.name;
  const byPath = useMemo(() => new Map((mine ?? []).map((m) => [m.path.toLowerCase(), m])), [mine]);
  interface Row { path: string; size: number; it?: LibraryItem; m?: Installed }
  const files = new Set(apps.map((i) => i.path.toLowerCase()));
  const rows: Row[] = [...apps.map((it): Row => ({ path: it.path, size: it.size, it, m: byPath.get(it.path.toLowerCase()) })), ...(mine ?? []).filter((m) => m.plugin && !files.has(m.path.toLowerCase())).map((m): Row => ({ path: m.path, size: m.size, m }))];
  const titleOf = (r: Row): string => (r.it ? nameOf(r.it) : r.m!.title), words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = sorted(rows.filter((r) => (!updates || r.m?.state === "update") && fits(r.m) && words.every((w) => `${titleOf(r)} ${r.path} ${r.m?.title ?? ""} ${r.m?.store ?? ""} ${(r.it && metas.get(metaKey(r.it))?.author) ?? ""}`.toLowerCase().includes(w))), order, (r, by) => { const m = r.it && metas.get(metaKey(r.it)); return by === "size" ? r.size : by === "version" ? m?.version || r.m?.version : by === "status" ? r.m && `${r.m.state === "update" ? 0 : 1}${r.m.state}` : by === "for" ? (m ? (m.switch2 ? 2 : 1) : r.m?.plugin ? 2 : undefined) : titleOf(r); }, (a, b) => titleOf(a).localeCompare(titleOf(b)) || a.path.localeCompare(b.path));
  // A folder of its own can go as a whole, but not one that is shared or that holds something else.
  const own = (it: LibraryItem): string | null => {
    const d = it.path.slice(0, it.path.lastIndexOf("/")), l = d.toLowerCase();
    if (d.split("/").length < 3 || s.settings.libraryFolders.some((f) => `${f.toLowerCase()}/`.startsWith(`${l}/`))) return null;
    return (items ?? []).some((o) => o !== it && o.path.toLowerCase().startsWith(`${l}/`)) ? null : d;
  };
  const remove = async (it: LibraryItem, title: string): Promise<void> => {
    const d = own(it);
    let forever = false;
    const r = await ui.ask({ title: `Delete ${title}?`, body: <><p>{d ? <>It has a folder of its own, <b>{d}</b>, which can hold its settings and saves.</> : <>This deletes <b>{it.path}</b>.</>}</p><p className="dim small">It goes to the trash on the SD card. The trash button at the top of Apps brings it back, or empties the trash to free the space.</p><label className="inline"><input type="checkbox" onChange={(e) => { forever = e.target.checked; }} />Delete for good now. This cannot be undone.</label></>, actions: d ? [{ label: "Only the file", value: "file" }, { label: "The whole folder", value: "folder", style: "danger" }] : [{ label: "Delete", value: "file", style: "danger" }] });
    if (!r) return;
    const path = r.value === "folder" ? d! : it.path, ok = await clearance(ui, [path], "remove");
    if (ok === null) return;
    setBusy(true);
    if (forever) await ui.run(async () => { await call("remove", [path], ok); setItems((l) => (l ?? []).filter((x) => x !== it)); }, `${title} is deleted for good`);
    else await ui.run(async () => { const t = await call("trash", [path], ok); setItems((l) => (l ?? []).filter((x) => x !== it)); ui.say(`${title} moved to the trash`, false, { label: "Undo", run: () => void ui.run(async () => { await call("trashUndo", t.id, ok); void load(); }, "Put back") }); });
    setBusy(false);
    void load();
    changed();
  };
  const act: EntryActions = { busy: busy || opening, launch: (it, title, old) => { setOpening(true); void launchApp(ui, it.path, title, old).finally(() => setOpening(false)); }, reveal, remove: (it, title) => void remove(it, title) };
  return <>
    <ShelfBar what="Search apps" q={q} setQ={setQ} view={view} setView={setView} sorts={[{ label: "Name", by: "name" }, ...APP_HEADS]} order={order} setOrder={setOrder} note={<>{note}{items && <p className="dim small sum"><span className="inline" style={{ gap: 10 }}><span>{shown.length} {shown.length === 1 ? "app" : "apps"}, {size(shown.reduce((n, r) => n + r.size, 0))}</span>{(reading || !mine) && <span className="inline" role="status" style={{ gap: 6 }}><span className="spin mini" />Checking the card</span>}</span></p>}</>}>{choices}</ShelfBar>
    {!items || (updates && !mine) ? <Busy>Scanning the SD card…</Busy> : shown.length ? <Shelf key={view} view={view} first="App" heads={APP_HEADS} order={order} setOrder={setOrder}>{shown.map((r) => {
      const k = r.m && shop(r.m);
      if (r.it) return <Entry key={r.path} it={r.it} known={metas.get(metaKey(r.it))} act={act} shop={k} menu={r.path === menu} />;
      return <Item key={r.path} art={<div className="icon" aria-hidden="true"><Icon n="plugins" size={24} /></div>} title={r.m!.title} open={k!.open} tag={k!.tag} notes={k!.notes} sub={<span title={r.path}>kaiHEN plugin</span>} cells={[k!.version, k!.status, "Switch 2", size(r.size)]} facts={[<>{k!.version} {size(r.size)}</>, k!.status, <span title={r.path}>{r.path}</span>]} actions={<>{k!.buttons}<IconBtn n="files" label={`View files of ${r.m!.title}`} onClick={() => reveal(r.path)} /><span className="btn-gap" aria-hidden="true" /></>} />; })}</Shelf>
      : <Empty icon={updates && !q ? "check" : "library"}><p>{updates && !(mine ?? []).some((m) => m.state === "update") ? "Everything is up to date." : q || rows.length ? "Nothing matches." : `No homebrew found in ${s.settings.libraryFolders.join(", ")}. You can add folders in Settings.`}</p></Empty>}</>;
}

// ---- games ----
const KAIDUMP = "github.com/blafking/kaidump";
/** Runs a copy, and asks first when it would replace one that is on this computer. */
async function copyDump(ui: Ui, f: (replace: boolean) => Promise<number>): Promise<void> {
  const go = async (replace: boolean): Promise<number | "exists"> => { try { return await f(replace); } catch (e) { if (!replace && (e as Error).message.startsWith("EXISTS ")) return "exists"; throw e; } };
  let n = await ui.run(() => go(false));
  if (n === "exists") {
    if (!(await ui.ask({ title: "Replace the copy on this computer?", body: "A dump with this name is in your Game dumps folder already. The new copy takes its place.", actions: [{ label: "Replace", value: "y", style: "danger" }] }))) return;
    n = await ui.run(() => go(true));
  }
  if (n) ui.say(`${n} ${n === 1 ? "file" : "files"} added to transfers`);
}
const CHECK = { checking: "Checking", good: "Complete. Every checksum matches.", whole: "Complete. This format has no checksums for all of its contents.", bad: "Damaged" };
function Dumping({ s, ui, tabs }: { s: AppState; ui: Ui; tabs: ReactNode }) {
  const [d, setD] = useState<DumpShelf | null>(null);
  const [live, setLive] = useState<LiveDump | null | "looking" | "none">(null);
  const moving = s.jobs.some((j) => ["active", "verifying", "waiting"].includes(j.state)), coming = s.jobs.some((j) => j.via && ["active", "verifying", "waiting"].includes(j.state));
  const ready = s.jobs.filter((j) => j.group?.startsWith("dumps:") && j.state === "done").length;
  const load = useCallback(async () => { const x = await ui.run(() => call("dumps")); if (x) setD(x); }, [ui]);
  const installing = Object.keys(s.installs).length;
  useEffect(() => { void load(); }, [load, ready, installing]);
  const look = async (): Promise<void> => { setLive("looking"); setLive((await ui.run(() => call("dumpsLive"))) ?? "none"); };
  const kai = d?.tools.find((t) => t.id === "kaidump"), others = d?.tools.filter((t) => t.id !== "kaidump" && t.path) ?? [];
  const tool = (t: { name: string; path: string | null }, about: string) => <div className="row" key={t.name}><div className="grow"><b>{t.name}</b><p className="dim small">{about}</p></div>{t.path && <button className="btn" disabled={moving} onClick={() => void launchApp(ui, t.path!, t.name)}><Icon n="play" />Launch</button>}</div>;
  const row = (x: CardDump) => <div className="row" key={x.paths[0]}><div className="grow"><b className="cut" style={{ display: "block" }}>{x.name}</b><p className="dim small">{[x.titleId, x.format === "folder" ? "Unpacked files" : x.format.toUpperCase(), x.size !== null && size(x.size), x.tool].filter(Boolean).join(", ")}</p>{x.finished === false && <p className="small" style={{ color: "var(--warn)" }}>Not finished. The console is still writing it, or the dump was stopped.</p>}</div>
    {(x.format === "nup" || x.format === "xci") && <button className="btn" disabled={moving || x.finished === false} title="Moves the file to SeedSwap's folder on the card" onClick={async () => { if (await ui.ask({ title: `Move ${x.name} to SeedSwap?`, body: `The file moves on the SD card, so nothing is sent. It leaves ${x.tool}'s folder and shows under Install.${x.format === "xci" ? " SeedSwap needs prod.keys for an XCI." : ""} Copy it to this computer first if you want a checked backup.`, actions: [{ label: "Move", value: "y", style: "main-action" }] })) { if (await ui.run(() => call("dumpsUse", x.paths[0]))) ui.say("Moved. It is under Install now."); void load(); } }}>Use in SeedSwap</button>}
    <button className="btn main-action" disabled={x.finished === false} onClick={() => void copyDump(ui, (r) => call("dumpsCopy", x.paths[0], r))}><Icon n="download" />Copy here</button>
    <IconBtn n="trash" label="Delete" danger disabled={moving} onClick={() => void (async () => { if (await ui.ask({ title: `Delete the dump of ${x.name}?`, body: "This deletes the dump from the SD card and cannot be undone. The installed game and the game card are not touched.", actions: [{ label: "Delete", value: "y", style: "danger" }] })) { await ui.run(() => call("remove", x.paths, false)); void load(); } })()} /></div>;
  return <><div className="head"><h1>Games</h1>{tabs}<Refresh onClick={() => void load()} /><button className="btn" onClick={() => void ui.run(() => call("open", "dumps"))}><Icon n="external" />Open folder</button></div><div className="body"><div className="stack">
    <section><p className="dim">Back up games that you own, from the console or from the game card in its slot. KaiDump reads the game on the console. nx2upload brings the dump here and checks it. Nothing is written to the game, the card or system memory.</p></section>
    {!d ? <Busy>Looking at the SD card…</Busy> : <>
      <section><h2>1. Make the dump on the console</h2><div className="rows">
        {kai?.path ? tool(kai, "Dumps installed games and the inserted game card.") : <div className="row"><div className="grow"><b>KaiDump</b><p className="dim small">Not found in /switch. It dumps installed games and the inserted game card.</p></div><ToolInstall s={s} ui={ui} k={KAIDUMP} name="KaiDump" /></div>}
        {others.map((t) => tool(t, t.id === "nx2flow" ? "Backs up the inserted game card as an XCI: Settings, Library, Back up a game card." : "Dumps the inserted game card and installed games."))}</div>
        <ol className="steps"><li>For a game card, put it in the slot first and leave it there.</li><li>Open KaiDump and pick the game, then its DLC.</li><li>Choose NUP. It is one file with checksums, and SeedSwap can use it without prod.keys.</li><li>Choose SD card, or FTP to send it straight here without using space on the card.</li></ol>
        <p className="note">An update of a Switch 2 game is only included when kaiHEN was started through that game. Updates of Switch 1 games cannot be dumped. KaiDump says so before it starts.</p></section>
      <section><h2>2. Bring it here</h2><div className="rows"><div className="row"><div className="grow"><b>Straight from KaiDump</b><p className="dim small">{live === "looking" ? "Looking for KaiDump…" : live === "none" ? "KaiDump is not sending. Choose FTP as its destination, start the export and look again." : live ? `${live.files.map((f) => (f.dir ? `${f.path.slice(1)} (folder)` : `${f.path.slice(1)}, ${size(f.size)}`)).join("; ")}` : "When KaiDump shows its FTP address, look for it here."}</p></div>
          {live && typeof live === "object" && <button className="btn main-action" disabled={coming} onClick={() => void copyDump(ui, (r) => call("dumpsReceive", r))}><Icon n="download" />Receive</button>}<button className="btn" disabled={live === "looking"} onClick={() => void look()}>{live === "looking" ? <span className="spin" /> : <Icon n="search" />}Look</button></div></div>
        <h3>On the card</h3>{d.dumps.length ? <div className="rows">{d.dumps.map(row)}</div> : <Empty icon="card"><p>No dumps on the card yet.</p></Empty>}</section>
      {!!s.dumpChecks.length && <section><h2>3. Checked on this computer</h2><div className="rows">{s.dumpChecks.map((c) => <div className="row" key={c.local}><span className={`mark ${c.state === "bad" ? "bad" : c.state === "checking" ? "on" : "good"}`}>{c.state === "checking" ? <span className="spin" /> : <Icon n={c.state === "bad" ? "warn" : "check"} />}</span><div className="grow"><b className="cut" style={{ display: "block" }}>{c.name}</b><p className="small" style={{ color: c.state === "good" ? "var(--good)" : c.state === "bad" ? "var(--bad)" : "var(--dim)" }}>{c.state === "bad" ? c.error : CHECK[c.state]}</p>{c.state === "checking" && <div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${c.total ? (c.done / c.total) * 100 : 0}%` }} /></div>}</div></div>)}</div></section>}</>}
  </div></div></>;
}
function Games({ s, ui }: { s: AppState; ui: Ui }) {
  const [tab, setTab] = useKept<"home" | "install" | "dump">("games.tab", "home");
  const tabs = <Tabs<"home" | "install" | "dump"> tab={tab} set={setTab} list={[["home", "HOME Menu"], ["install", "Install"], ["dump", "Dump"]]} />;
  return tab === "home" ? <HomeGames s={s} ui={ui} tabs={tabs} /> : tab === "dump" ? <Dumping s={s} ui={ui} tabs={tabs} /> : <Sending s={s} ui={ui} tabs={tabs} />;
}
const TITLE_KIND: Record<number, string> = { 0x80: "Game", 0x81: "Update", 0x82: "DLC", 0x84: "DLC update" };
function Sending({ s, ui, tabs }: { s: AppState; ui: Ui; tabs: ReactNode }) {
  const [list, setList] = useState<OwnTitle[] | null | undefined>(undefined);
  const [picked, setPicked] = useState<InstallFile[] | null>(null);
  const [storage, setStorage] = useState<number>(5);
  const c = s.gameCheck, busy = !!c;
  const load = useCallback(async () => { const x = await ui.run(() => call("titles")); setList(x === undefined ? (o) => o ?? null : x); }, [ui]);
  useEffect(() => { if (!busy && !s.helperRestarting) void load(); }, [load, busy, s.helperRestarting, s.helperTick]);
  const look = async (l: string[]): Promise<void> => { if (l.length) { setStorage(5); setPicked((await ui.run(() => call("installPlan", l))) ?? null); } };
  const install = async (): Promise<void> => {
    const l = picked!.map((d) => d.local);
    if (storage === 4 && !(await ui.ask({ title: "Install to the system memory?", body: "The system memory cannot be replaced or restored from a backup. nx2upload adds the game to the area for games and never touches the system's own, but the SD card is the safer place.", actions: [{ label: "Use the system memory", value: "y", style: "danger" }] }))) return;
    setPicked(null);
    const r = await ui.run(() => call("install", l, storage, storage === 4));
    if (r?.length) ui.say(r.length === 1 ? "Installed. It is on the HOME Menu" : `${r.length} titles installed`);
    void load();
  };
  const remove = async (t: OwnTitle): Promise<void> => {
    if (!(await ui.ask({ title: t.installed ? `Remove ${t.name}?` : `Remove what is left of ${t.name}?`, body: t.installed ? "This takes it off the HOME Menu and deletes its files from the console. Save data stays. To play it again, install the dump again." : "The install was cut off. This deletes the files that it left on the console.", actions: [{ label: "Remove", value: "y", style: "danger" }] }))) return;
    await ui.run(() => call("titleRemove", t.id), "Removed");
    void load();
  };
  const usable = (picked ?? []).filter((d) => !d.error), total = usable.reduce((n, d) => n + d.bytes, 0);
  return <><div className="head"><h1>Games</h1>{tabs}<Refresh onClick={() => void load()} /><button className="btn main-action" disabled={busy || !list} onClick={async () => look((await ui.run(() => call("pick", "files"))) ?? [])}><Icon n="plus" />Install a game</button></div>
    <Drop hint="Install these dumps" onFiles={(l) => { if (list && !busy) void look(l); }}><div className="stack">
      <section><p className="dim">Installs NSP dumps of games that you own, with their updates and DLC, straight to the HOME Menu. No other app is needed on the console.</p></section>
      {c && <div className="row rows"><div className="grow"><b className="cut">{c.step === "finishing" ? "Adding to the HOME Menu:" : c.step === "sending" ? "Installing" : "Checking"} {c.name}</b><div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${c.total ? (c.done / c.total) * 100 : 0}%` }} /></div><p className="dim small num">{size(c.done)} of {size(c.total)}</p></div><button className="btn" disabled={c.step === "finishing"} onClick={() => void ui.run(() => call("gamesCancel"))}>Cancel</button></div>}
      {list === undefined ? <Busy>Asking the console…</Busy> : list === null ? <Empty icon="games"><p>Installing games needs the current nx2upload helper. Install or update it on the Home page, then restart it.</p></Empty> :
        <section><h2>Installed by nx2upload</h2>{list.length ? <div className="rows">{list.map((t) => <div className="row" key={t.id}><div className="grow"><b className="cut" style={{ display: "block" }}>{t.name}</b><p className="dim small">{[TITLE_KIND[t.type], t.id.toUpperCase(), size(t.bytes), t.storage === 5 ? "SD card" : "system memory"].filter(Boolean).join(", ")}</p>{!t.installed && <p className="small" style={{ color: "var(--warn)" }}>This install or removal was cut off. Remove what is left.</p>}</div><IconBtn n="trash" label="Remove" danger disabled={busy} onClick={() => void remove(t)} /></div>)}</div> : <Empty icon="games"><p>Nothing yet. Add a dump, or drop it here.</p></Empty>}
          <p className="dim small">All games on the console are on the HOME Menu tab.</p></section>}
      <section><h2>Before the first install</h2><p className="note">This changes the console's list of games, not only the SD card. Copy your saves to this computer first, and start with one small game. Keep the console offline: Nintendo can ban a console that reports installed dumps.</p></section>
    </div></Drop>
    {picked && <Modal wide label="Install?" onClose={() => setPicked(null)}><h1>{!usable.length ? "This cannot be installed" : picked.length === 1 ? "Install this game?" : usable.length < picked.length ? "Some files cannot be installed" : `Install these ${picked.length} files?`}</h1>
      <div className="rows">{picked.map((d) => <div className="row" key={d.local}><div className="grow"><b className="cut" style={{ display: "block" }}>{d.name}</b>{!d.error && <p className="dim small">{size(d.bytes)}</p>}{(d.error ?? d.warning) && <p className="small" style={{ color: d.error ? "var(--bad)" : "var(--warn)" }}>{d.error ?? d.warning}</p>}</div></div>)}</div>
      {!!usable.length && usable.length === picked.length && <><div className="rows"><div className="row"><div className="grow"><b>Install to</b></div><select aria-label="Install to" value={storage} onChange={(e) => setStorage(Number(e.target.value))}><option value={5}>SD card (recommended)</option><option value={4}>System memory</option></select></div></div><p className="dim small">{size(total)} in total. Every file is checked on this computer and again on the console. If a step fails, it is undone.</p></>}
      <footer><button className="btn" onClick={() => setPicked(null)}>{usable.length ? "Cancel" : "Close"}</button>{!!usable.length && <button className="btn main-action" onClick={() => { if (usable.length < picked.length) setPicked(usable); else void install(); }}>{usable.length < picked.length ? "Leave them out" : "Install"}</button>}</footer></Modal>}</>;
}

// ---- homebrew store ----
const short = (n: number): string => (n < 1000 ? String(n) : n < 1e6 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k` : `${(n / 1e6).toFixed(1)}M`);
const icons = new Map<string, string | null>();
function AppIcon({ a }: { a: { key: string; title: string; icon: string | null } }) {
  const [src, setSrc] = useState<string | null>(icons.get(a.key) ?? null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!a.icon || icons.has(a.key)) return;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); call("storeIcon", a.key).then((v) => { if (v) icons.set(a.key, v); setSrc(v); }, () => {}); } });
    o.observe(ref.current!);
    return () => o.disconnect();
  }, [a]);
  return <div className="icon" ref={ref} aria-hidden="true">{src ? <img src={src} alt="" /> : a.title.slice(0, 1)}</div>;
}
function Numbers({ a }: { a: Listed }) {
  const p = a.popularity, week = [p.downloadsWeek && `+${short(p.downloadsWeek)} downloads`, p.starsWeek && `+${short(p.starsWeek)} stars`].filter(Boolean).join(", ");
  return <p className="dim small num counts">{p.stars !== null && <span title="GitHub stars"><Icon n="star" size={13} />{short(p.stars)}</span>}{p.downloads !== null && <span title="GitHub downloads"><Icon n="download" size={13} />{short(p.downloads)}</span>}{week && <span style={{ color: "var(--good)" }}>{week} this week</span>}{p.stars === null && p.downloads === null && "No numbers yet"}</p>;
}
const listedKey = (a: Listed, by: string): string | number | null => { const p = a.popularity; return by === "downloads" ? p.downloads : by === "stars" ? p.stars : by === "rising" ? (p.downloadsWeek ?? 0) + 10 * (p.starsWeek ?? 0) || null : by === "newest" ? a.published ?? null : by === "author" ? a.author : by === "category" ? a.category : by === "version" ? (a.packages.length === 1 ? a.packages[0].version : null) : a.title; };

const STORE_HEADS: Head[] = [{ label: "Author", by: "author", wide: true }, { label: "Version", by: "version" }, { label: "Category", by: "category", wide: true }, { label: "Downloads", by: "downloads", down: true, num: true }, { label: "Stars", by: "stars", down: true, num: true, wide: true }];
const counts = (a?: Listed): ReactNode[] => { const p = a?.popularity; return [a?.category, p && p.downloads !== null ? <>{short(p.downloads)}{!!p.downloadsWeek && <p className="small" title="This week" style={{ color: "var(--good)" }}>+{short(p.downloadsWeek)}</p>}</> : null, p && p.stars !== null ? <>{short(p.stars)}{!!p.starsWeek && <p className="small" title="This week" style={{ color: "var(--good)" }}>+{short(p.starsWeek)}</p>}</> : null]; };
const STATE: Record<Installed["state"], (m: Installed) => string> = {
  current: () => "Up to Date", newer: (m) => `Newer Than the Store (${m.latest})`, update: () => "Update Available", unlisted: () => "Not in the Store", unknown: (m) => `Cannot Be Compared (Store: ${m.latest || "None"})`,
  likely: (m) => `Looks Like ${m.store}`, copy: (m) => `Another Copy of ${m.store}`,
};
const statusOf = (m: Installed, a?: Listed): string => (m.state === "update" && a?.blocked ? "Update by Hand" : STATE[m.state](m));
/** What changed in an app between the version on the console and the newest one. */
function AppNotes({ a, m, ui, close }: { a: Listed; m: Installed; ui: Ui; close(): void }) {
  const [l, setL] = useState<ReleaseNotes[] | null>(null), [error, setError] = useState("");
  useEffect(() => { let on = true; call("storeNotes", a.key, m.version).then((x) => { if (on) setL(x); }, (e: Error) => { if (on) setError(e.message); }); return () => { on = false; }; }, [a.key, m.version]);
  const open = (u: string): void => void ui.run(() => call("openLink", u));
  return <Modal wide label="Release notes" onClose={close}><h1>What's new in {m.title}</h1><p className="dim">{m.version ? `You have ${m.version}. ` : ""}The newest version is {m.latest}.</p>
    <div className="sel scrolls" tabIndex={0}>{error ? <p>{error}</p> : !l ? <Busy>Loading…</Busy> : !l.length ? <p className="dim">This project has no release notes.</p> : l.map((r) => <section key={r.tag} style={{ marginBottom: 18 }}><h2>{r.tag}{r.published && <span className="dim small"> {new Date(r.published).toLocaleDateString(LANG, { dateStyle: "medium" })}</span>}</h2>{r.notes.trim() ? <Markdown text={r.notes} open={open} /> : <p className="dim">This release has no notes.</p>}</section>)}</div>
    <footer><button className="btn" onClick={() => open(a.key.startsWith("github.com/") ? `https://${a.key}/releases` : a.link)}><Icon n="external" />{a.key.startsWith("github.com/") ? "Open on GitHub" : "Open project page"}</button><button className="btn" onClick={close}>Close</button></footer></Modal>;
}
/** Apps in the menu is this page with Installed chosen. */
function Store({ s, ui, installed, go, reveal }: { s: AppState; ui: Ui; installed: boolean; /** To Apps, or to the Store. */ go(p: "library" | "store" | "home"): void; reveal(p: string): void }) {
  const [late, setLate] = useState(false), filter = late ? "updates" : installed ? "installed" : "all", only = filter !== "all"; // only: what is on the console, instead of the whole store
  const [trash, setTrash] = useState(false), [again, setAgain] = useState(0);
  const hop = useRef(false); // the search stays when a filter leads to the other page, but not when the menu does
  useEffect(() => { if (!hop.current) { setQ(""); setLate(false); } hop.current = false; }, [installed]);
  const setFilter = (f: "all" | "installed" | "updates"): void => { if (f === "updates") { setLate(true); return; } setLate(false); if ((f === "installed") !== installed) { hop.current = true; go(f === "installed" ? "library" : "store"); } }; // updates stays on this page; all/installed pick the page
  const [settings, setSettings] = useState(false);
  const [front, setFront] = useState<Storefront | null>(null);
  const [mine, setMine] = useState<Installed[] | null>(null);
  const [sources, setSources] = useState<SourceState[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [order, setOrder] = useOrder("store", "downloads", false);
  const [view, setView] = useView();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const on = !!s.status, host = s.status?.host;
  const load = useCallback(async (force = false) => { const f = await ui.run(() => call("store", force)); if (f) setFront(f); setSources((await ui.run(() => call("storeSources"))) ?? []); }, [ui]);
  const loadMine = useCallback(async () => { if (host) setMine((await ui.run(() => call("storeInstalled"))) ?? []); else setMine(null); }, [ui, host]);
  useEffect(() => { void load(); }, [load, s.storeTick]);
  const running = Object.values(s.installs).filter((i) => i.phase !== "failed").length;
  useEffect(() => { if (!running) void loadMine(); }, [loadMine, running]);

  const have = useMemo(() => new Map((mine ?? []).filter((m) => m.key && m.state !== "likely").map((m) => [m.key!, m])), [mine]);
  const pending = (mine ?? []).filter((m) => m.state === "update").length;
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return sorted((front?.apps ?? []).filter((a) => (cat === "all" || a.category === cat) && words.every((w) => `${a.title} ${a.author} ${a.description} ${a.key}`.toLowerCase().includes(w))), order, listedKey, (a, b) => a.title.localeCompare(b.title));
  }, [front, q, cat, order]);
  const sourceName = (id: string): string => sources.find((x) => x.id === id)?.name ?? id;

  const install = async (a: Listed, p: StorePackage): Promise<void> => {
    const m = have.get(p.key), failed = s.installs[p.key]?.phase === "failed", same = m?.state === "current";
    if (m && m.state !== "update" && !failed && !(await ui.ask({ title: same ? `Reinstall ${m.title}?` : `Replace ${m.title}?`, body: <><p>{same ? `Version ${p.version || m.version} is downloaded again and replaces the one on the console.` : `Version ${p.version || "from the Store"} replaces the one on the console.`}</p><p className="dim small">Its settings and saves are kept. The present files of the app are not kept.</p></>, actions: [{ label: same ? "Reinstall" : "Replace", value: "y", style: "main-action" }] }))) return;
    let ok = false;
    if (p.kind === "plugin") { const c = await clearance(ui, [p.target], "write"); if (c === null) return; ok = c; }
    let unverified = false;
    if (!p.sha256) { if (!(await ui.ask({ title: `Install ${p.title} without a listed checksum?`, body: "The source gives no checksum. GitHub's own is used if there is one. Otherwise nothing can show whether the file was changed after its author published it.", actions: [{ label: "Install", value: "y", style: "danger" }] }))) return; unverified = true; }
    await ui.run(() => call("storeInstall", p.key, ok, unverified));
  };
  const action = (a: Listed, p: StorePackage): ReactNode => {
    const i = s.installs[p.key], m = have.get(p.key);
    if (p.target.toLowerCase() === "/switch/nx2upload/nx2upload.nro" && !(i && i.phase !== "failed")) return <button className={`btn ${m ? "" : "tint"}`} disabled={!on} title={on ? "The Home page installs and updates it, together with its helper" : "Connect to a console first"} onClick={() => go("home")}>{m ? "Show on Home" : "Install"}</button>;
    if (i && i.phase !== "failed") return <><span className="dim small num">{i.phase === "downloading" ? (i.total ? `Downloading ${Math.floor((i.done / i.total) * 100)}%` : "Downloading…") : i.phase === "checking" ? "Checking…" : "Sending…"}</span><button className="btn" onClick={() => void ui.run(() => call("storeCancel", p.key))}>Cancel</button></>;
    if (a.blocked) return <><button className="btn" title={`The store cannot install this app: ${a.blocked} Its page says how.`} onClick={() => void ui.run(() => call("openLink", a.link))}><Icon n="external" />Project page</button></>;
    const label = i ? "Try again" : !m ? "Install" : m.state === "update" ? "Update" : m.state === "unknown" ? `Replace with ${p.version || "the listed version"}` : m.state === "newer" ? `Go back to ${p.version}` : "Reinstall";
    return <button className={`btn ${m?.state === "update" ? "main-action" : !m ? "tint" : ""}`} disabled={!on} title={on ? undefined : "Connect to a console first"} onClick={() => void install(a, p)}>{label}</button>;
  };
  const app = front?.apps.find((a) => a.key === open);
  const linked = app && (mine ?? []).find((m) => m.tracked && !m.plugin && m.files === 1 && app.packages.some((p) => p.key === m.key));
  const [pick, setPick] = useState<Installed | null>(null);
  const [news, setNews] = useState<{ a: Listed; m: Installed } | null>(null);
  const [pickQ, setPickQ] = useState("");
  const listing = (m: Installed): { a?: Listed; p?: StorePackage } => { const a = front?.apps.find((x) => x.packages.some((p) => p.key === m.key)); return { a, p: a?.packages.find((x) => x.key === m.key) }; };
  const updatable = (mine ?? []).filter((m) => { const { a, p } = listing(m); return m.state === "update" && a && !a.blocked && p && (!s.installs[p.key] || s.installs[p.key].phase === "failed"); });
  const work = async (f: () => Promise<unknown>, done?: string): Promise<void> => { setBusy(true); await ui.run(f, done); await loadMine(); setBusy(false); };
  const link = (path: string, key: string): Promise<void> => work(() => call("storeAdopt", [{ path, key }]), "Linked. Updates for it show up here");
  const updateAll = async (): Promise<void> => {
    const list = updatable.map((m) => ({ m, p: listing(m).p! }));
    if (!(await ui.ask({ title: `Update ${list.length === 1 ? "1 app" : `${list.length} apps`}?`, body: <><p>{list.map(({ m, p }) => `${m.title} ${m.version} → ${p.version}`).join(", ")}</p><p className="dim">Each app stays in its folder. Its settings and saves are kept. The old version is not kept.</p></>, actions: [{ label: "Update", value: "y", style: "main-action" }] }))) return;
    const plugins = list.filter(({ p }) => p.kind === "plugin");
    let ok = false;
    if (plugins.length) { const c = await clearance(ui, plugins.map(({ p }) => p.target), "write"); if (c === null) return; ok = c; }
    // One after the other. An app without a checksum needs its own confirmation, so it reports an error here.
    for (const { p } of list) await ui.run(() => call("storeInstall", p.key, ok && p.kind === "plugin", false));
  };
  const remove = async (m: Installed): Promise<void> => {
    if (!(await ui.ask({ title: `Remove ${m.title}?`, body: <><p>{m.tracked ? `Deletes the ${m.files === 1 ? "file" : `${m.files} files`} that nx2upload installed. Files that the app made itself stay.` : `Deletes only ${m.path}. nx2upload did not install this app, so other files of it stay.`}</p><p>This cannot be undone.</p></>, actions: [{ label: "Remove", value: "y", style: "danger" }] }))) return;
    const ok = await clearance(ui, [m.path], "remove");
    if (ok !== null) { await ui.run(() => call("storeUninstall", m.path, ok), `${m.title} removed`); void loadMine(); }
  };
  const add = async (v: string): Promise<void> => { setBusy(true); const r = await ui.run(() => call("storeSource", "add", v)); setBusy(false); if (r) { ui.say(`${r.name}: ${r.count} apps, ${r.links} linked projects`); void load(); } };
  const addLink = async (): Promise<void> => { const r = await ui.ask({ title: "Add a source", body: "Any web address with a catalog, list or page, or a GitHub repository, user or gist. The format does not matter.", input: "", actions: [{ label: "Add", value: "y", style: "main-action" }] }); if (r) await add(r.text); };
  const change = async (...a: unknown[]): Promise<void> => { setBusy(true); await ui.run(() => call("storeSource", ...a)); setBusy(false); void load(); };
  const extras = async (m: Installed, a?: Listed): Promise<void> => {
    const can = !!a && !!m.key && m.tracked && m.state === "current" && m.skipped.some((f) => /^\/kaihen\/(plugins|preload)\/|^\/config\//i.test(f));
    const r = await ui.ask({ title: `Files that ${m.title} brings along`, cancel: "Close", body: <><p>These belong outside /switch, so nx2upload did not install them. {m.title} may need them.</p><ul className="sel small">{m.skipped.slice(0, 20).map((f) => <li key={f}>{f}</li>)}</ul>{can && <><p>Plugins and libraries run with wide access to the system. Install them only when you trust {a.author}.</p><p className="dim small">Only files that are not on the SD card are added. Nothing is replaced, and you can undo it.</p></>}</>, actions: [...(a ? [{ label: "Open project page", value: "page" }] : []), ...(can ? [{ label: "Install", value: "add", style: "main-action" as const }] : [])] });
    if (r?.value === "page" && a) void ui.run(() => call("openLink", a.link));
    if (r?.value !== "add" || !m.key) return;
    setBusy(true);
    const files = await ui.run(() => call("storeExtras", m.key!, true));
    setBusy(false);
    void loadMine();
    if (files) ui.say(files.some((f) => /\.nso$/i.test(f)) ? `The files of ${m.title} are installed. Its plugin starts with the next kaiHEN start.` : `The files of ${m.title} are installed.`, false, { label: "Undo", run: () => void ui.run(async () => { await call("storeExtrasUndo"); void loadMine(); }, "The files were taken away again") });
  };
  const shop = (m: Installed): Known => {
    const { a, p } = listing(m), i = p && s.installs[p.key], status = statusOf(m, a);
    const told = (t: ReactNode): ReactNode => (m.state === "update" && a ? <button className="link new" title="What's new" onClick={() => setNews({ a, m })}>{t}</button> : t);
    return { m, open: a && (() => setOpen(a.key)), version: m.state === "update" ? <>{m.version} → {told(m.latest)}</> : m.version, status: <span title={status}>{told(status)}{!m.plugin && !m.tracked && (m.state === "unlisted" || m.state === "likely") && <><br /><button className="link small" title="Say which app in the Store this is, so that it gets updates" disabled={busy} onClick={() => { setPick(m); setPickQ(""); }}>Link to Store</button></>}</span>, tag: m.state === "update" && view === "grid" ? told(<span className="tag up">Update</span>) : undefined,
      notes: <>{i?.error && <p className="small" style={{ color: "var(--bad)" }}>{i.error}</p>}
        {m.skipped.length > 0 && <button className="link small" onClick={() => void extras(m, a)}>Some files are not installed</button>}</>,
      buttons: <>{a && p && (m.state === "update" || m.state === "unknown" || i) && action(a, p)}
        {m.plugin && m.tracked && <IconBtn n="trash" label={`Remove ${m.title}`} danger disabled={busy} onClick={() => void remove(m)} />}</> };
  };
  const choices = <><select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}><option value="all">All categories</option>{["Games", "Emulators", "Media", "Tools", "System", "Network", "Other"].map((c) => <option key={c}>{c}</option>)}</select><div className="tabs" role="group" aria-label="Show">{([["all", "All"], ["installed", "Installed"], ["updates", "Updates Pending"]] as const).map(([k, t]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{t}{k === "updates" && pending > 0 && <span className="badge">{pending}</span>}</button>)}</div></>;

  return <><div className="head"><h1>{installed ? "Apps" : "Store"}</h1>{installed && on && <button className="btn" onClick={() => setTrash(true)}><Icon n="trash" />Trash</button>}{busy ? <span className="spin" role="status" aria-label="Working" /> : <Refresh onClick={() => void (async () => { setBusy(true); if (only) setAgain((n) => n + 1); await load(true); await loadMine(); setBusy(false); })()} />}<IconBtn n="cog" label="Store sources" onClick={() => setSettings(true)} /></div>
    {trash && <TrashDialog ui={ui} close={() => setTrash(false)} changed={() => { setAgain((n) => n + 1); void loadMine(); }} />}
    <div className="body">
      {only && (!on ? <><ShelfBar what="Search apps" q={q} setQ={setQ} view={view} setView={setView} order={order} setOrder={setOrder} sorts={[{ label: "Name", by: "name" }]}>{choices}</ShelfBar><Empty icon="connect"><p>Connect to a console to see its apps.</p></Empty></>
        : <Library s={s} ui={ui} reveal={reveal} mine={mine} shop={shop} fits={(m) => cat === "all" || (!!m && listing(m).a?.category === cat)} updates={filter === "updates"} q={q} setQ={setQ} choices={choices} again={again} changed={() => void loadMine()} note={updatable.length > 0 && <div className="inline wrap" style={{ marginBottom: 10 }}><button className="btn main-action" disabled={busy} onClick={() => void updateAll()}>{`Update ${updatable.length === 1 ? "1 app" : `all ${updatable.length} apps`}`}</button></div>} />)}
      {!only && <>
        <ShelfBar what="Search apps" q={q} setQ={setQ} view={view} setView={setView} order={order} setOrder={setOrder} note={front && <p className="dim small" style={{ marginBottom: 8 }}>{shown.length} apps.{front.unread > 0 && ` ${front.unread} linked projects are still to be looked up on GitHub.`}{order.by === "rising" && " Weekly changes appear once the app has numbers from two days."}</p>} sorts={[{ label: "Name", by: "name" }, ...STORE_HEADS, { label: "Rising this week", by: "rising", down: true }, { label: "Newest release", by: "newest", down: true }]}>{choices}</ShelfBar>
        {!on && <p className="note">Connect to a console to install apps.</p>}
        {!front ? <Busy>Loading the catalogs…</Busy> : shown.length ? <Shelf view={view} first="App" heads={STORE_HEADS} order={order} setOrder={setOrder}>{shown.map((a) => { const has = a.packages.some((x) => have.has(x.key)), up = a.packages.some((x) => have.get(x.key)?.state === "update"), version = a.packages.length === 1 ? a.packages[0].version : null, old = up && version ? have.get(a.packages[0].key) : undefined, news = old && <button className="link new" title="What's new" onClick={() => setNews({ a, m: old })}>{version}</button>; return <Item key={a.key} art={<AppIcon a={a} />} title={a.title} open={() => setOpen(a.key)}
          sub={view === "grid" ? a.author : <span title={a.description}>{a.description || a.author}</span>} tag={has && <span className={`tag ${up ? "up" : ""}`}>{up ? "Update" : "Installed"}</span>} cells={[a.author, news ?? version, ...counts(a)]} facts={[news ?? version, <Numbers a={a} />]}
          actions={a.packages.length > 1 ? <button className="btn" onClick={() => setOpen(a.key)}>{a.packages.length} apps</button> : action(a, a.packages[0])} />; })}</Shelf> : <Empty icon="search"><p>No app matches.</p></Empty>}</>}
    </div>
    {settings && <Modal wide label="Store sources" onClose={() => setSettings(false)}><h1>Store sources</h1><p className="dim">Everything is merged into one store with one entry per GitHub repository. Anyone can run a catalog: add only those you trust.</p>
        <div className="rows" style={{ maxHeight: "50vh", overflow: "auto" }}>{sources.map((x) => <div className="row" key={x.id}><input type="checkbox" aria-label={`Use ${x.name}`} checked={x.enabled} disabled={busy} onChange={(e) => void change("set", x.id, e.target.checked)} /><div className="grow"><b>{x.name}</b><button type="button" className="link sel cut" style={{ display: "block", textAlign: "left", maxWidth: "100%", fontSize: "12.5px" }} title={x.url} onClick={() => void ui.run(() => call("openLink", x.url))}>{x.url}</button><p className="dim small">{x.enabled ? `${x.count} ${x.count === 1 ? "app" : "apps"}${x.links ? `, ${x.links} linked ${x.links === 1 ? "project" : "projects"}` : ""}${x.fetchedAt ? `, read ${new Date(x.fetchedAt).toLocaleString()}` : ""}` : "Off"}</p>{x.error && x.enabled && <p className="small" style={{ color: "var(--warn)" }}>{x.fetchedAt ? "Using the last copy" : "Not available"}: {x.error}</p>}</div>{!x.builtin && <button className="btn danger" disabled={busy} onClick={() => void change("remove", x.id)}>Remove</button>}</div>)}</div>
        <div className="inline" style={{ marginTop: 10 }}><button className="btn main-action" disabled={busy} onClick={() => void addLink()}><Icon n="plus" />{busy ? "Working…" : "Add a source"}</button><button className="btn" disabled={busy} onClick={async () => { const [f] = (await ui.run(() => call("pick", "files"))) ?? []; if (f) await add(f); }}>Add a file</button></div>
      <footer><button className="btn" onClick={() => setSettings(false)}>Close</button></footer></Modal>}
    {news && <AppNotes {...news} ui={ui} close={() => setNews(null)} />}
    {pick && <Modal wide label="Choose the store app" onClose={() => setPick(null)}><h1>Link {pick.title} to the Store</h1><p className="dim">nx2upload does not recognise this app, so it cannot offer updates. Choose the Store app that it is. Nothing changes on the console now. The next update replaces <span className="sel">{pick.path}</span> with the app that you choose.</p>
      <input type="text" placeholder="Search apps" aria-label="Search apps" value={pickQ} onChange={(e) => setPickQ(e.target.value)} />
      <div className="rows" style={{ maxHeight: "50vh", overflow: "auto" }}>{(front?.apps ?? []).flatMap((a) => a.packages.filter((p) => p.kind !== "plugin" && `${p.title} ${a.title} ${a.author} ${a.key}`.toLowerCase().includes(pickQ.toLowerCase())).map((p) => ({ a, p }))).slice(0, 60).map(({ a, p }) => <div className="row" key={p.key}><div className="grow"><b>{p.title}</b><p className="dim small cut">{a.key}, {p.version}</p></div><button className="btn" onClick={() => { const m = pick; setPick(null); void link(m.path, p.key); }}>This one</button></div>)}</div>
      <footer><button className="btn" onClick={() => setPick(null)}>Cancel</button></footer></Modal>}
    {app && <Modal wide label={app.title} onClose={() => setOpen(null)}><div className="inline"><AppIcon a={app} /><div className="grow"><h1>{app.title}</h1><p className="dim">{app.author}, {app.category}</p><Numbers a={app} /></div></div>
      <p className="sel">{app.description || "No description."}</p>{app.blocked && <p className="note" style={{ margin: 0 }}>{app.blocked}</p>}
      {app.packages.length > 1 && !app.blocked ? <div className="rows">{app.packages.map((p) => { const i = s.installs[p.key]; return <div className="row" key={p.key}><div className="grow"><b>{p.title}</b> <span className="dim small">{p.version}{p.size !== null && `, ${size(p.size)}`}</span><p className="dim small sel">Goes to {p.target}</p><p className="dim small">{p.sha256 ? "Checksum listed" : "No checksum listed"}. From {p.sources.map(sourceName).join(", ")}.</p>{i?.error && <p className="small" style={{ color: "var(--bad)" }}>{i.error}</p>}</div>{action(app, p)}</div>; })}</div> : !app.blocked && app.packages.map((p) => <div key={p.key}><p className="dim small">{[p.version, p.size !== null && size(p.size)].filter(Boolean).join(", ")}</p><p className="dim small sel">Goes to {p.target}</p><p className="dim small">{p.sha256 ? "Checksum listed" : "No checksum listed"}. From {p.sources.map(sourceName).join(", ")}.</p>{s.installs[p.key]?.error && <p className="small" style={{ color: "var(--bad)" }}>{s.installs[p.key].error}</p>}</div>)}
      {app.popularity.tag && <p className="dim small">Newest release on GitHub: {app.popularity.tag}</p>}
      <footer>{linked && <button className="btn" title="Say which app in the Store this is, so that it gets updates" disabled={busy} onClick={() => { setOpen(null); setPick(linked); setPickQ(""); }}>Change Store link</button>}{!app.blocked && <button className="btn" onClick={() => void ui.run(() => call("openLink", app.link))}><Icon n="external" />Open project page</button>}<button className="btn" onClick={() => setOpen(null)}>Close</button>{app.blocked ? <button className="btn main-action" onClick={() => void ui.run(() => call("openLink", app.link))}><Icon n="external" />Open project page</button> : app.packages.length === 1 && action(app, app.packages[0])}</footer></Modal>}
  </>;
}

// ---- plugins ----

const AWAKE = {
  on: "It is kept awake now, with the screen on. It sleeps as usual once this app is closed or disconnected. The power button still works.",
  off: "Works through the nx2upload helper. The screen stays on, which uses the battery: plug the console in for long sessions.",
  old: "The helper on the console is too old for this. Update it on the Home page.",
  link: "This needs a connection through the nx2upload helper. It has no effect on the connection that is used now.",
  failed: "The console refused it. The helper log has the code.",
};
interface TextAt { path: string; text: string; how: "read" | "edit" }
/** A text file from the console. JSON is laid out when it opens; the file only changes when it is saved. */
function TextDialog({ at, ui, close, saved }: { at: TextAt; ui: Ui; close(): void; saved(): void }) {
  const name = at.path.split("/").pop()!, canView = canRead(name), json = canFormat(name);
  const [first] = useState(() => readable(name, at.text)), [text, setText] = useState(first), [view, setView] = useState(canView && at.how === "read"), changed = text !== first;
  const format = (t: string): void => { try { const f = formatJson(t); if (f === t) ui.say("It is formatted already"); else setText(f); } catch (e) { ui.say((e as Error).message, true); } };
  const save = async (): Promise<void> => { const ok = await clearance(ui, [at.path], "write"); if (ok === null) return; if (await ui.run(async () => { await call("writeText", at.path, text, ok); return true; }, "Saved")) saved(); };
  return <Modal wide label={at.path} onClose={() => { if (!changed) close(); }}><h2 className="sel">{at.path}</h2>
    {view ? <Markdown text={text} open={(u) => void ui.run(() => call("openLink", u))} /> : <textarea aria-label="File text" className={json ? "wrap" : ""} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />}
    <footer>{canView && <button className="btn left" onClick={() => setView(!view)}><Icon n={view ? "edit" : "text"} />{view ? "Edit" : "Read"}</button>}{json && <button className="btn left" onClick={() => format(text)}><Icon n="text" />Format</button>}
      <button className="btn" onClick={close}>{changed ? "Discard changes" : "Close"}</button>{(!view || changed) && <button className="btn main-action" disabled={!changed} onClick={() => void save()}>Save to console</button>}</footer></Modal>;
}

/** Offers the restart that a changed helper needs. Without the helper's own connection only kaiHEN's next start does it. */
async function helperRestart(ui: Ui, live: boolean, restart: () => Promise<unknown>, what: string): Promise<void> {
  if (!live) { ui.say(`${what} Now open nx2upload Companion on the console.`); return; }
  if (await ui.ask({ title: "Restart the helper now?", cancel: "Later", body: <><p>{`${what} The connection drops for a few seconds. Otherwise it changes over at the next kaiHEN start.`}</p><p><b>Is nx2upload Companion open on the console? Close it with + and open it again. Until then, the old version stays on its screen.</b></p></>, actions: [{ label: "Restart the helper", value: "y", style: "main-action" }] })) await restart();
}
/** On Home: the steps that are left until the helper runs in the right version. */
function HelperPanel({ s, ui }: { s: AppState; ui: Ui }) {
  const st = s.status!, run = st.kind === "nx2d" ? st.helper : undefined;
  const [h, setH] = useKept<HelperState | null>(`home.${s.status?.host}.helper`, null), [bad, setBad] = useState(""), [busy, setBusy] = useState(false);
  const look = useCallback(async () => { setBad(""); await call("helper").then(setH, (e: Error) => setBad(e.message || "unknown error")); }, []);
  useEffect(() => { void look(); }, [look, st.kind, run?.version, s.helperTick]);
  const act = async (f: () => Promise<unknown>, done?: string): Promise<void> => { setBusy(true); await ui.run(f, done); setBusy(false); };
  const v = h?.installed?.version, name = "nx2upload Companion on the console";
  if (s.helperRestarting) return <section className="rows"><div className="row" role="status"><span className="mark on"><span className="spin" /></span><div className="grow"><b>Restarting {name}…</b><p className="dim small">{v ? `Version ${v} takes over. ` : ""}This takes a few seconds, and the connection comes back by itself.</p></div></div></section>;
  if (!h) {
    if (run) return null;
    return <section className="rows"><div className="row"><span className="mark">{bad ? <Icon n="warn" /> : <span className="spin" />}</span><div className="grow"><b>{name}</b><p className="dim small">{bad ? `The console's SD card could not be read: ${bad} Keep the transfer app open on the console and try again. Or disconnect, and set the console up with NetLoader or the SD card.` : "Checking…"}</p></div>{bad && <button className="btn" onClick={() => void look()}>Try again</button>}</div></section>;
  }
  const old = h.change === "update", put = h.change === "install" || old, stale = !!run && !!v && run.version !== v;
  if (run && !put) return !stale ? null : <section className="rows"><div className="row"><span className="mark warn">{busy ? <span className="spin" /> : <Icon n="refresh" />}</span><div className="grow"><b>{`Restart the helper to use version ${v}`}</b><p className="dim small">Version {run.version} still runs. The connection drops for a few seconds.</p></div>
    <button className="btn main-action" disabled={busy} onClick={() => void act(() => call("pluginAction", "nx2upload", "restart"), "The helper was restarted")}>Restart the helper</button></div></section>;
  const Step = ({ n, state, title, children, action }: { n: number; state: "done" | "now" | "later"; title: string; children?: ReactNode; action?: ReactNode }) => <div className="row" aria-current={state === "now" ? "step" : undefined}><span className={`mark ${state === "done" ? "good" : state === "now" ? "on" : ""}`}>{state === "done" ? <Icon n="check" /> : <b>{n}</b>}</span><div className={`grow ${state === "later" ? "dim" : ""}`}><b>{title}</b>{children && <p className="dim small">{children}</p>}</div>{action}</div>;
  const paired = !!s.consoles.find((c) => c.host === st.host)?.paired;
  if (!put && !run && st.services.nx2d && paired && /access token/.test(english(st.note ?? ""))) return <section className="rows"><div className="row"><span className="mark warn"><Icon n="warn" /></span><div className="grow"><b>Restart the helper on the console</b><p className="dim small">The helper runs, but still uses an older access token and refuses this device. In nx2upload Companion on the console, choose Restart next to the helper. Then try again here.</p></div>
    <button className="btn main-action" disabled={busy} onClick={() => void act(() => call("letIn"), "Connected to the helper")}>{busy && <span className="spin" />}Try again</button></div></section>;
  if (!put && !run && st.services.nx2d && !paired) return <section className="rows"><div className="row"><span className="mark on"><Icon n="plugins" /></span><div className="grow"><b>Let this device use the helper</b><p className="dim small">The helper runs on the console and knows another device. This one takes the same access token from the SD card. The other device stays connected.</p></div>
    <button className="btn main-action" disabled={busy} onClick={() => void act(() => call("letIn"), "Connected to the helper")}>{busy && <span className="spin" />}Let it in</button></div></section>;
  const next = put ? "later" : "now";
  return <section><h2>{old ? "Update nx2upload Companion on the console" : put ? "Set up nx2upload Companion on the console" : "Start nx2upload Companion on the console"}</h2><p className="dim small">{run ? "This app comes with a newer version than the one on the console." : `This app works through its helper on the console. Until that runs, the ${LINK[st.kind]} connection is only good for setting it up and for simple file transfers.`}</p><div className="rows" style={{ marginTop: 8 }}>
    <Step n={1} state={put ? "now" : "done"} title={old ? `Update to version ${h.bundled}` : put ? "Install it" : `Version ${v ?? ""} is installed`.replace("  ", " ")} action={put && <button className="btn main-action" disabled={busy || !h.bundled} onClick={() => void act(() => call("installHelper"), old ? "Updated" : "Installed")}>{busy && <span className="spin" />}{busy ? (old ? "Updating…" : "Installing…") : old ? "Update" : "Install"}</button>}>{!h.bundled ? "This copy of the app does not contain the helper." : old ? `${v ? `The console has version ${v}.` : "The console has a version without a record."} A copy of it stays on the SD card, so that you can go back.` : put ? `Copies version ${h.bundled} to the SD card and lets this computer in over SSH. If kaiHEN has trouble starting afterwards, delete /kaihen/plugins/nx2upload from the card on a computer.` : null}</Step>
    {run ? <Step n={2} state="later" title="Restart the helper">This app asks you when the update is on the card.</Step> : <>
      <Step n={2} state={next} title="Open nx2upload Companion on the console">{next === "now" && <><span className="spin" style={{ display: "inline-block", width: 11, height: 11, verticalAlign: "-1px", marginRight: 6 }} />Waiting for it. </>}It is in the homebrew menu, and opening it starts the helper. If the menu was open during the {old ? "update" : "installation"}, close it and open it again. This page changes by itself.</Step></>}</div></section>;
}
/** On Home: the console app and its helper, once they are on the card. */
function HelperSection({ s, ui, showLog }: { s: AppState; ui: Ui; showLog(): void }) {
  const [busy, setBusy] = useState(false), [turn, setTurn] = useState(0), live = s.status?.kind === "nx2d";
  const act = async <T,>(_: string, f: () => Promise<T>, done?: string): Promise<T | undefined> => { setBusy(true); const r = await ui.run(f, done); setBusy(false); setTurn((n) => n + 1); return r; };
  const restart = async (how: PluginAction = "restart"): Promise<void> => {
    const r = await act("nx2upload", () => call("pluginAction", "nx2upload", how));
    if (r === "done") ui.say("The helper was restarted");
    if (r === "closing" && await ui.ask({ title: "The helper is still closing", body: "It did not finish within 5 seconds. Forcing it is safe when no transfer runs.", cancel: "Wait", actions: [{ label: "Force", value: "y", style: "danger" }] })) await restart("force-restart");
  };
  const [h, setH] = useKept<HelperState | null>(`home.${s.status?.host}.helper`, null);
  useEffect(() => { let on = true; void call("helper").then((x) => { if (on) setH(x); }, () => {}); return () => { on = false; }; }, [turn, s.status?.kind, s.helperTick]);
  const run = s.status?.helper, there = h?.installed, v = there?.version, host = s.status?.host ?? "";
  const waits = run && v && run.version !== v ? ` Version ${run.version} runs until it restarts.` : "";
  const again = async (): Promise<void> => {
    if (!(await ui.ask({ title: "Send Companion again?", body: <p>nx2upload Companion {h?.bundled}, the helper and the game loader are copied to the console once more. This repairs a copy that is missing or damaged. Your settings and saves stay.</p>, actions: [{ label: "Send again", value: "y", style: "main-action" }] }))) return;
    if (await act("nx2upload", async () => { await call("installHelper", true); return true; })) await helperRestart(ui, live, restart, "Companion was sent again.");
  };
  const back = async (): Promise<void> => {
    if (!(await ui.ask({ title: `Go back to version ${h?.previous}?`, actions: [{ label: "Go back", value: "y", style: "main-action" }] }))) return;
    if (await act("nx2upload", () => call("helperBack"))) await helperRestart(ui, live, restart, `Version ${h?.previous} is back.`);
  };
  const ssh = async (): Promise<void> => {
    if (h?.ssh) { if (await ui.ask({ title: "Turn off SSH?", body: "All keys that may log in are removed from the console.", actions: [{ label: "Turn off", value: "y", style: "danger" }] })) await act("nx2upload", () => call("helperSsh", false), "SSH is off"); return; }
    if (await ui.ask({ title: "Turn on SSH and SFTP?", body: <><p>Whoever has the private key of {s.settings.sshKeyPath} can then read and change files on the SD card over the network. There is no password login. /Nintendo and the folders that kaiHEN needs stay protected.</p><p className="dim">Only the public key is copied to the console, without its comment.</p></>, actions: [{ label: "Turn on", value: "y", style: "main-action" }] })) await act("nx2upload", () => call("helperSsh", true), "SSH is on. It can take a few seconds.");
  };
  const fast = async (): Promise<void> => {
    const on = !!h?.fast;
    if (!(await ui.ask({ title: on ? "Turn off faster transfers?" : "Turn on faster transfers?", body: on ? <p>The helper restarts. Files then go over the helper alone.</p> : <><p>Large files go over many connections at once, with SW2Transfer by Rodpad inside the helper. This app needs nothing else from you. Phones and other computers on your network can use its web page too, with a password that you find under "Use in a browser".</p><p>The helper restarts, and uses about 80 MB more of the console's memory. If the helper has trouble with it, it starts without it the next time.</p><p className="dim">The connection is not encrypted, so use it in your own network only.</p></>, actions: [{ label: on ? "Turn off" : "Turn on", value: "y", style: "main-action" }] }))) return;
    if (await act("nx2upload", async () => { await call("helperFast", !on); return true; }, live ? undefined : on ? "Faster transfers are off" : "Faster transfers are on") && live) await restart();
  };
  const page = `http://${host}:6967`;
  const browser = async (): Promise<void> => {
    if (await ui.ask({ title: "Send files from another device", body: <><p>For a phone or another computer on your network. This app signs in by itself.</p><p>Address: <code>{page}</code><br />Password: <code>{h?.fast}</code></p><p className="dim small">FTP programs use port 6700 and the same password.</p></>, actions: [{ label: "Copy the password", value: "y", style: "main-action" }] })) await ui.run(() => navigator.clipboard.writeText(h?.fast ?? ""), "Copied");
  };
  const cmd = `ssh ${/[\\/]\.ssh[\\/]id_ed25519$/.test(s.settings.sshKeyPath) ? "" : `-i "${s.settings.sshKeyPath}" `}-p ${run?.sshPort || 2022} switch@${host}`;
  if (!there) return null;
  return <section><h2>nx2upload Companion</h2><p className="dim">An app for the homebrew menu, and a helper that keeps this computer connected while you play. It also starts and stops plugins, copies files on the console, and can let SSH and SFTP programs in.</p>
    <div className="rows"><div className="row"><div className="grow">{!h ? <b>Checking…</b> : there ? <><b>{v ? `Version ${v}` : "Installed, version unknown"}</b>{h.change === "update" && <span className="tag up">{h.bundled} available</span>}<p className="dim small">{s.status?.kind === "nx2d" ? "Connected through it now." : s.status?.services.nx2d ? "Running. Reconnect to use it." : "The helper is not running."}{waits}{h.change === "newer" && ` This app has the older ${h.bundled}.`}</p></> : <><b>Not installed</b>{h.bundled ? <p className="dim small">Version {h.bundled} is in this app.</p> : <p className="dim small">This copy of the app does not contain the helper. Build it first: see plugin/README.md.</p>}</>}</div>
      {there && <button className="btn" onClick={showLog}><Icon n="log" />Log</button>}
      {there && h?.previous && h.previous !== v && <button className="btn" disabled={busy} onClick={() => void back()}>Go back to {h.previous}</button>}
      {there && <button className="btn danger" disabled={busy} onClick={async () => { if (await ui.ask({ title: "Remove the helper?", body: "It keeps running until the console restarts.", actions: [{ label: "Remove", value: "y", style: "danger" }] })) await act("nx2upload", () => call("removeHelper"), "Removed"); }}>Remove</button>}
      {h?.change === "none" && h.bundled && <button className="btn" title="Copies Companion and the helper to the console once more" disabled={busy} onClick={() => void again()}>Send again</button>}</div>
      {there && <div className="row"><div className="grow"><b>SSH and SFTP</b><p className="dim small">{!h?.ssh ? "Off. Lets ssh, scp, sftp and programs like Cyberduck reach the SD card." : run?.sshKey ? <>On: <code>{cmd}</code><br />Key of the console: {run.sshKey}</> : run ? "On. It starts within a few seconds, or half a minute after the helper started." : "On. It runs once the helper runs."}</p></div>
        {h?.ssh && run?.sshKey && <IconBtn n="copy" label="Copy the ssh command" onClick={() => void ui.run(() => navigator.clipboard.writeText(cmd), "Copied")} />}
        <button className="switch" role="switch" aria-label="SSH and SFTP" aria-checked={!!h?.ssh} disabled={busy || !h} onClick={() => void ssh()} /></div>}
      {there && (run ? run.fast !== null : !!h?.fast) && <div className="row"><div className="grow"><b>Faster transfers (via SW2Transfer)</b><p className="dim small">{!h?.fast ? "Off. Sends large files over Wi-Fi with SW2Transfer, inside the helper."
        : run?.fast === "on" ? "On. Large files go over many connections at once."
        : run?.fast === "failed" ? "It did not start. Turn it off and on again to try once more. The log says why." : run?.fast === "waiting" ? "On. Waiting for the network." : run?.fast === "off" ? "On after the next restart of the helper." : "On. It starts half a minute after the helper."}</p></div>
        {h?.fast && run?.fast === "on" && <button className="btn" onClick={() => void browser()}>Use in a browser</button>}
        <button className="switch" role="switch" aria-label="Faster transfers" aria-checked={!!h?.fast} disabled={busy || !h} onClick={() => void fast()} /></div>}</div></section>;
}

/** The page kaiHEN: its plugins, then its version. */
function KaihenPage({ s, ui }: { s: AppState; ui: Ui }) {
  const [turn, setTurn] = useState(0);
  const [by, setBy] = useOrder("plugins", "name");
  const [d, setD] = useState<PluginList | null>(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => setD((await ui.run(() => call("plugins"))) ?? { plugins: [], statusText: "", noControl: null }), [ui]);
  useEffect(() => { void load(); }, [load, s.status?.kind]); // the helper can take over meanwhile
  const live = !!d && d.noControl === null;
  const act = async <T,>(what: string, f: () => Promise<T>, done?: string): Promise<T | undefined> => { setBusy(what); const r = await ui.run(f, done); setBusy(""); await load(); return r; };
  const control = async (p: { name: string }, action: PluginAction): Promise<void> => {
    if (p.name.toLowerCase() === "ftpd" && action === "stop" && !(await ui.ask({ title: "Stop ftpd?", body: "FTP access to the console ends now. This app stays connected through the helper.", actions: [{ label: "Stop", value: "y", style: "main-action" }] }))) return;
    const r = await act(p.name, () => call("pluginAction", p.name, action), undefined);
    if (r === "done") ui.say(`${p.name} ${action === "start" ? "started" : action === "stop" || action === "force-stop" ? "stopped" : "restarted"}`);
    if (r !== "closing") return;
    const more = await ui.ask({ title: `${p.name} is still closing`, body: <><p>It was asked to stop and did not finish within 5 seconds. Waiting is the safe choice.</p><p className="dim">If you force it, changes that it made elsewhere in the system can stay until the console restarts.</p></>, actions: [{ label: "Force", value: "force", style: "danger" }, { label: "Wait 5 seconds more", value: "wait", style: "main-action" }] });
    if (more) await control(p, more.value === "force" ? (action === "restart" ? "force-restart" : "force-stop") : action);
  };
  const add = async (local?: string): Promise<void> => {
    const f = local ?? (await ui.run(() => call("pick", "files")))?.[0];
    if (!f) return;
    const r = await act("add", () => call("pluginRead", f));
    if (!r) return;
    const names = r.plugins.map((p) => p.name).join(", ");
    if (!(await ui.ask({ title: `${r.plugins.every((p) => p.exists) ? "Update" : "Install"} ${names}?`, body: <><p>A plugin runs with wide access to the system. Install only what you trust.</p>{r.plugins.some((p) => p.exists) && <p>Settings files that are already on the SD card stay as they are.</p>}{r.skipped.length > 0 && <p className="dim small">Left out, because it is not part of a plugin: {r.skipped.slice(0, 8).join(", ")}{r.skipped.length > 8 && ` and ${r.skipped.length - 8} more`}</p>}</>, actions: [{ label: r.plugins.every((p) => p.exists) ? "Update" : "Install", value: "y", style: "main-action" }] }))) return;
    const ok = await act("add", async () => { await call("pluginInstall"); return true; });
    if (!ok) return;
    if (!live) { ui.say(`${names} installed. It starts with the next kaiHEN start.`); return; }
    if (await ui.ask({ title: `Start ${names} now?`, body: "Otherwise the new files are used from the next kaiHEN start.", actions: [{ label: "Start now", value: "y", style: "main-action" }] })) for (const p of r.plugins) await control(p, "restart");
  };
  const flip = async (p: PluginInfo): Promise<void> => {
    if (p.name.toLowerCase() === "ftpd" && p.autoStart && !(await ui.ask({ title: "Stop starting ftpd with kaiHEN?", body: "FTP access to this console ends with the next kaiHEN start. Make sure that you have another way to connect.", actions: [{ label: "Turn off", value: "y", style: "danger" }] }))) return;
    await act(p.name, () => call("setPlugin", p.name, { autoStart: !p.autoStart }), "Saved for the next kaiHEN start");
  };
  const order = async (p: PluginInfo): Promise<void> => { const r = await ui.ask({ title: `Start order of ${p.name}`, input: String(p.priority), body: "Plugins with a lower number start first. kaiHEN uses 50 when none is set.", actions: [{ label: "Save", value: "y", style: "main-action" }] }); if (r) await act(p.name, () => call("setPlugin", p.name, { priority: r.text.trim() }), "Saved for the next kaiHEN start"); };
  const del = async (p: PluginInfo): Promise<void> => {
    if (p.loose) {
      if (await ui.ask({ title: `Delete the waiting file of ${p.name}?`, body: "It was not started yet. A copy goes to your backup folder first.", actions: [{ label: "Delete", value: "y", style: "danger" }] })) await act(p.name, () => call("pluginDelete", p.name, true), "File deleted. A copy is in your backup folder.");
      return;
    }
    if (!(await ui.ask({ title: `Delete ${p.name}?`, body: <><p>Its folder is removed from the SD card. A copy goes to your backup folder on this computer first.</p>{p.running ? <p>It is stopped first.</p> : !live && <p>If it runs now, it runs on until the console restarts.</p>}{p.name.toLowerCase() === "ftpd" && <p><b>FTP access to this console needs this plugin.</b> Make sure that you have another way to connect.</p>}</>, actions: [{ label: "Delete", value: "y", style: "danger" }] }))) return;
    await act(p.name, async () => { if (p.running && (await call("pluginAction", p.name, "stop")) === "closing") throw new Error(`${p.name} is still closing. Try again in a moment.`); await call("pluginDelete", p.name); }, `${p.name} deleted. A copy is in your backup folder.`);
  };
  const on = d?.plugins.filter((p) => p.running).length ?? 0;
  return <><div className="head"><h1>kaiHEN</h1><Refresh onClick={() => { void load(); setTurn((n) => n + 1); }} /></div><Drop hint="Install this plugin" onFiles={(l) => { if (!busy) void add(l[0]); }}><div className="stack">
    <section><div className="part"><h2>Plugins</h2><button className="btn main-action" disabled={!!busy || !d} onClick={() => void add()}>{busy === "add" ? <span className="spin" /> : <Icon n="plus" />}Install from file</button></div><p className="dim">{live ? `${on} running now. ` : "Results are from the last kaiHEN start. "}The switch sets whether a plugin starts with kaiHEN.{!live && d && (d.noControl === "helper" ? " To start and stop plugins from here, connect through the helper: see Home." : ` Starting and stopping is not available: ${d.noControl}.`)}</p>
      {!d ? <Busy>Loading…</Busy> : d.plugins.length ? <div className="rows wide-table"><table className="plugins" style={{ minWidth: live ? 760 : 620 }}>
        <colgroup><col /><col style={{ width: live ? "22%" : "25%" }} /><col style={{ width: 64 }} /><col style={{ width: 84 }} /><col style={{ width: 118 }} /><col style={{ width: live ? 220 : 98 }} /></colgroup>
        <thead><tr>{([["Name", "name"], [live ? "Now" : "Last start", "now"], ["Order", "order", "r"], ["Size", "size", "r"], ["With kaiHEN", "auto"]] as const).map(([label, col, c]) => <SortHead key={col} className={c} h={{ label, by: col, down: col === "size" }} order={by} set={setBy} />)}<th aria-label="Actions" /></tr></thead>
        <tbody>{sorted(d.plugins, by, (p, col) => (col === "now" ? (live ? (p.running ? "0" : "1") : "") + (p.status ?? "") : col === "order" ? p.priority : col === "size" ? p.size : col === "auto" ? (p.autoStart ? 0 : 1) : p.name), (a, b) => a.name.localeCompare(b.name)).map((p) => { const self = p.name.toLowerCase() === "nx2upload", wait = busy === p.name, lock = !!busy, last = p.status ? p.status[0]!.toUpperCase() + p.status.slice(1) : null;
          const text = p.loose ? "Moves into its folder at next start" : !live ? last ?? "No result" : p.closing ? "Closing" : !p.running ? `Not running${last && !/^running/i.test(last) ? `. Last start: ${last}` : ""}` : /^running, but/i.test(last ?? "") ? last! : "Running";
          return <tr key={`${p.name}${p.loose ? "/loose" : ""}`}>
            <td title={p.name}><b>{p.name}</b></td>
            <td title={text}>{wait && <span className="spin" />}<span className={/^running(;|$)/i.test(text) ? "good" : "dim"}>{text.replace(/^(running);.*/i, "$1")}</span>{p.replaced && <p className="dim small">Another copy takes over at the next start</p>}</td>
            <td className="r">{p.priority}</td><td className="r">{size(p.size)}</td>
            <td>{!p.loose && <button className="switch" role="switch" aria-label={`Start ${p.name} with kaiHEN`} title="Start with kaiHEN" aria-checked={p.autoStart} disabled={lock} onClick={() => void flip(p)} />}</td>
            <td><div className={`acts ${live ? "live" : ""}`}>
              {live && p.running && !p.loose && <IconBtn n="refresh" label={`Restart ${p.name}`} disabled={lock} onClick={() => void control(p, "restart")} />}
              {live && !p.running && !p.loose && <button className="btn" disabled={lock} onClick={() => void control(p, "start")}><Icon n="play" />Start</button>}
              {live && p.running && !p.loose && !self && <button className="btn" disabled={lock} onClick={() => void control(p, "stop")}><Icon n="stop" />Stop</button>}
              {!p.loose && <IconBtn n="settings" label={`Start order of ${p.name}`} disabled={lock} onClick={() => void order(p)} />}
              {!self && <IconBtn n="trash" danger label={`Delete ${p.name}`} disabled={lock} onClick={() => void del(p)} />}
            </div></td></tr>; })}</tbody></table></div> : <Empty icon="plugins"><p>No plugins found. Install one from a file, or from the Store.</p></Empty>}</section>
    <Version s={s} ui={ui} turn={turn} />
    <EntryMethods s={s} ui={ui} turn={turn} />
  </div></Drop></>;
}

/** Read-only: how kaiHEN starts on this console, and where to update that loader yourself. */
function EntryMethods({ s, ui, turn }: { s: AppState; ui: Ui; turn: number }) {
  const [list, setList] = useState<EntryInfo[] | null>(null);
  useEffect(() => { let on = true; if (!s.status) { setList(null); return; } void call("entryMethods").then((x) => { if (on) setList(x); }, () => {}); return () => { on = false; }; }, [turn, s.status?.host, s.status?.kind]);
  const open = (l: string): void => void ui.run(() => call("openLink", l));
  return <><div className="part"><h2>How kaiHEN starts</h2></div>
    <section><p className="dim">The entry method loads kaiHEN at each boot. nx2upload never changes its save on the console; update it yourself with the method's own tool.</p>
      <div className="rows">{ENTRY_METHODS.map((m) => { const info = list?.find((i) => i.method.name === m.name), here = info && info.found.length > 0; return (
        <div className="row" key={m.name}><span className={`mark ${here ? "good" : ""}`}><Icon n={here ? "check" : "plugins"} /></span>
          <div className="grow"><b>{m.name}</b>{here && <span className="tag">On this card</span>}<p className="dim small">{m.about}</p>
            {here && info!.found.map((f) => <p className="dim small sel" key={f.path}>{f.path.split("/").pop()}{f.version ? ` ${f.version}` : ""}</p>)}</div>
          <button className="btn" onClick={() => open(m.link)}>{m.repo ? "Releases" : "Project"}</button></div>); })}</div>
    </section></>;
}

const day = (t: number): string => new Date(t).toLocaleDateString(LANG, { year: "numeric", month: "short", day: "numeric" });
/** turn: grows when the page is asked to look again. */
function Version({ s, ui, turn }: { s: AppState; ui: Ui; turn: number }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (takeKept("kaihen.at") === "version") top.current?.scrollIntoView(); }, []);
  const [k, setK] = useState<KaihenState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState<string | null>(null);
  const [notes, setNotes] = useState<Build | null>(null);
  const [restart, setRestart] = useState(false);
  const load = useCallback(async (force = false) => { setFailed(false); const r = await ui.run(() => call("kaihen", force)); if (r) setK(r); else setFailed(true); }, [ui]);
  useEffect(() => { void load(turn > 0); }, [load, turn]);
  const job = s.kaihenJob, lock = busy || !!job;
  const act = async (f: () => Promise<unknown>, done: string, boots = true): Promise<void> => { setBusy(true); const r = await ui.run(async () => { await f(); return true; }, done); if (r && boots) setRestart(true); setBusy(false); await load(); };
  const cur = k?.build ?? null, exact = k?.match === "exact";
  const install = async (b: Build): Promise<void> => {
    setBusy(true);
    const p = await ui.run(() => call("kaihenPlan", b.id));
    setBusy(false);
    if (!p) return;
    const same = exact && cur?.id === b.id;
    const r = await ui.ask({ title: same ? `Reinstall kaiHEN ${b.tag}?` : `Install kaiHEN ${b.tag} from ${b.repo}?`, body: <>
      <p>{p.files} files, {size(p.bytes)}. The download is checked against GitHub's checksum, the current files are copied to your backup folder, and the new ones are checked on the SD card before they replace anything.</p>
      {p.otherFork && !same && <p><b>This is another fork.</b> You have {cur!.repo}. Fixes that only that fork has are lost.</p>}
      {p.older && <p><b>This version is older</b> than the one on the card.</p>}
      {p.looseLayout && <p>Releases like this one come from before plugin folders. Your plugins may not start with it.</p>}
      <p>Do not restart the console or let it sleep until this is done. Then restart it and start kaiHEN again the way you always do. If it does not start, put the files from your backup folder back on the SD card with a computer.</p>
      {p.menuDiffers && <p>Your hbmenu.nro is {p.menuTitle}, not kaiHEN's own menu.</p>}</>,
      actions: p.menuDiffers ? [{ label: "Replace the menu too", value: "menu", style: "danger" }, { label: `Install, keep ${p.menuTitle}`, value: "keep", style: "main-action" }] : [{ label: same ? "Reinstall" : "Install", value: "menu", style: "main-action" }] });
    if (r) await act(() => call("kaihenInstall", b.id, r.value === "menu"), `kaiHEN ${b.tag} is on the SD card`);
  };
  const addFork = async (): Promise<void> => { const r = await ui.ask({ title: "Add a fork", input: "", body: "A GitHub project that publishes kaiHEN releases, as owner/name. kaiHEN has full access to your console, so add only a fork that you trust.", actions: [{ label: "Add", value: "y", style: "main-action" }] }); if (r) await act(() => call("kaihenFork", "add", r.text), "Fork added", false); };
  const line = (b: Build, f: Fork, first: boolean): ReactNode => { const here = exact && cur?.id === b.id; return <div className="row" key={b.id}><div className="grow"><b>{b.tag}</b>{here ? <span className="tag">Installed</span> : first && exact && cur?.repo === f.repo && b.published > cur.published && <span className="tag up">Update</span>}<p className="dim small cut">{day(b.published)}, {size(b.size)}{!b.file.includes(`kaiHEN-${b.tag}.zip`) && `, ${b.file}`}</p></div>
    <button className="btn quiet" onClick={() => setNotes(b)}>Notes</button><button className={`btn ${first && !here && cur?.repo === f.repo ? "main-action" : ""}`} disabled={lock || !!k?.unfinished || !b.sha256} onClick={() => void install(b)}>{here ? "Reinstall" : exact && cur?.repo === f.repo ? (b.published > cur.published ? "Update" : "Go back") : cur && cur.repo !== f.repo ? "Switch" : "Install"}</button></div>; };
  const fact = (label: string, v: ReactNode): ReactNode => <><dt>{label}</dt><dd className="sel">{v}</dd></>;
  return <><div className="part" ref={top}><h2>Version</h2></div>
    {job && <section role="status"><h2>{{ downloading: "Downloading", "backing up": "Backing up the current files", sending: "Sending", replacing: "Replacing the files. Do not disconnect" }[job.phase]}</h2><div className="bar"><i style={{ width: `${job.total ? (job.done / job.total) * 100 : 0}%` }} /></div><p className="dim small cut" style={{ marginTop: 6 }}>{job.label}{job.phase !== "backing up" && job.phase !== "replacing" && `, ${size(job.done)} of ${size(job.total)}`}</p>{job.phase !== "replacing" && <button className="btn" onClick={() => void call("kaihenCancel")}>Cancel</button>}</section>}
    {k?.unfinished && !lock && <p className="note bad">The change to {k.unfinished} was cut short while files were being replaced. Do not restart the console before you finish it. <button className="btn" onClick={() => void act(() => call("kaihenFinish"), "The change is complete")}>Finish now</button></p>}
    {restart && !job && !k?.unfinished && <p className="note">Restart the console and start kaiHEN again. Until then the previous version keeps running.</p>}
    {!k ? failed ? <Empty icon="bad"><p>Could not read the kaiHEN files.</p><button className="btn" onClick={() => void load()}>Try again</button></Empty> : <Busy>Comparing the files on the SD card with the published releases…</Busy> : <>
      <section><h2>On the SD card</h2>{!k.present ? <Empty icon="card"><p>kaiHEN is not on this SD card.</p></Empty> : <>
        <div className="rows"><div className="row"><span className={`mark ${exact ? "good" : "warn"}`}><Icon n={exact ? "check" : "warn"} /></span><div className="grow"><b>{exact ? `kaiHEN ${cur!.tag}` : k.match === "partial" ? "Mixed or modified kaiHEN" : "Unknown kaiHEN"}</b>{exact && <p className="dim small">Every program file matches this release</p>}{k.match === "partial" && <p className="dim small">{k.matched[0]} of {k.matched[1]} program files are from {cur!.tag} by {cur!.repo}, the rest are not</p>}{k.match === "none" && k.forks.some((f) => !f.builds.length) ? <p className="dim small">Not every release list could be loaded, so it could not be compared with all of them. Refresh later.</p> : k.match === "none" && <p className="dim small">Its files match no release of the forks below. It may be your own build, or its fork is not in the list.</p>}</div></div>
        <div className="row"><dl className="facts">
          {exact && fact("Fork", <><button className="link" onClick={() => void call("openLink", `https://github.com/${cur!.repo}`)}>{cur!.repo}</button>{k.alsoIn.length > 0 && <span className="dim">, same files as {k.alsoIn.join(", ")}</span>}</>)}
          {exact && fact("Released", day(cur!.published))}
          {k.installedAt !== null && fact("Installed", k.dateFrom === "seen" ? <>Not recorded<span className="dim">, first seen here {new Date(k.installedAt).toLocaleString(LANG, { dateStyle: "medium", timeStyle: "short" })}</span></> : <>{new Date(k.installedAt).toLocaleString(LANG, { dateStyle: "medium", timeStyle: "short" })}<span className="dim">{k.dateFrom === "card" ? ", from the file's date" : ", with this app"}</span></>)}
          {fact("Library set", <>{k.version ?? "No version given"}{k.libs.length > 0 && <span className="dim">, {k.libs.map((l) => `${l.name} ${l.version}`).join(", ")}</span>}</>)}
          {fact("Menu", k.menu ? k.menu.own ? "kaiHEN's own hbmenu" : `${k.menu.title} ${k.menu.version}` : "Missing")}
          {k.missing.length > 0 && fact("Missing files", <span style={{ color: "var(--bad)" }}>{k.missing.join(", ")}</span>)}
        </dl></div></div></>}</section>
      {k.forks.map((f) => <section key={f.repo}><h2 className="split"><span>{f.repo}</span>{!f.builtin && <button className="link" disabled={lock} onClick={() => void act(() => call("kaihenFork", "remove", f.repo), "Fork removed", false)}>Remove</button>}</h2>{f.error && <p className="small" style={{ color: "var(--bad)" }}>{f.error}</p>}
        {f.builds.length > 0 && <div className="rows">{(all === f.repo ? f.builds : f.builds.slice(0, 1)).map((b, i) => line(b, f, i === 0))}</div>}{f.builds.length > 1 && <button className="link small" style={{ marginTop: 6 }} onClick={() => setAll(all === f.repo ? null : f.repo)}>{all === f.repo ? "Show only the newest" : `Show ${f.builds.length - 1} older`}</button>}</section>)}
      <button className="btn" style={{ justifySelf: "start" }} disabled={lock} onClick={() => void addFork()}><Icon n="plus" />Add a fork</button>
      {k.backups.length > 0 && <section><h2>Go back to a backup</h2><div className="rows">{k.backups.map((b) => <div className="row" key={b.id}><div className="grow"><b>{b.label}</b><p className="dim small">{new Date(b.at).toLocaleString()}, {b.files} files, {size(b.bytes)}</p></div><button className="btn" disabled={lock || !!k.unfinished} onClick={async () => { if (await ui.ask({ title: `Go back to ${b.label}?`, body: "The kaiHEN files from this backup replace the ones on the SD card, which are backed up first. Do not restart the console until this is done.", actions: [{ label: "Go back", value: "y", style: "danger" }] })) await act(() => call("kaihenRestore", b.id), "The backup is on the SD card"); }}>Restore</button></div>)}</div></section>}
    </>}
  {notes && <Modal wide label="Release notes" onClose={() => setNotes(null)}><h2>kaiHEN {notes.tag}, {notes.repo}</h2><div className="sel scrolls" tabIndex={0}>{notes.notes ? <Markdown text={notes.notes} open={(l) => void ui.run(() => call("openLink", l))} /> : <p className="dim">This release has no notes.</p>}</div><footer><button className="btn" onClick={() => void call("openLink", `https://github.com/${notes.repo}/releases/tag/${encodeURIComponent(notes.tag)}`)}><Icon n="external" />Open on GitHub</button><button className="btn" onClick={() => setNotes(null)}>Close</button></footer></Modal>}</>;
}

// ---- backups ----
const KINDS: Record<ItemKind, string> = { save: "Game save", plugin: "kaiHEN plugin", kaihen: "kaiHEN settings", config: "Homebrew settings" };
const KIND_ICON: Record<ItemKind, IconName> = { save: "saves", plugin: "plugins", kaihen: "settings", config: "settings" };
const BACKUP_HEADS: Head[] = [{ label: "Type", by: "kind" }, { label: "Versions", by: "versions", down: true, num: true }, { label: "Size", by: "size", down: true, num: true, wide: true }, { label: "Newest", by: "newest", down: true }];
const files = (n: number): string => `${n} ${n === 1 ? "file" : "files"}`;
function Backups({ s, ui }: { s: AppState; ui: Ui }) {
  const [src, setSrc] = useState<Array<{ id: string; label: string; path: string; available: boolean }> | null>(null);
  const [on, setOn] = useState<Set<string>>(new Set(["kaihen", "config"]));
  const [list, setList] = useState<BackupInfo[]>([]);
  const [items, setItems] = useState<BackupItem[] | null>(null);
  const [kind, setKind] = useState<ItemKind | "all">("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [order, setOrder] = useOrder("backups", "name");
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const running = s.jobs.some((j) => j.group?.startsWith("backup:") && !["done", "skipped", "failed"].includes(j.state));
  const load = useCallback(async () => { const [l, i] = await Promise.all([ui.run(() => call("backups")), ui.run(() => call("backupItems"))]); setList(l ?? []); setItems(i ?? []); }, [ui]);
  useEffect(() => { void ui.run(() => call("backupSources")).then((x) => setSrc(x ?? [])); }, [ui]);
  useEffect(() => { void load(); }, [load, running]);
  const ids = (src ?? []).filter((x) => x.available && on.has(x.id)).map((x) => x.id);
  const kinds = (Object.keys(KINDS) as ItemKind[]).filter((k) => items?.some((i) => i.kind === k)), from = items?.find((i) => i.key === open);
  const shown = sorted((items ?? []).filter((i) => (kind === "all" || i.kind === kind) && `${i.title} ${i.user ?? ""} ${KINDS[i.kind]}`.toLowerCase().includes(q.toLowerCase())), order, (i, by) => (by === "kind" ? KINDS[i.kind] : by === "versions" ? i.versions.length : by === "size" ? i.versions[0].bytes : by === "newest" ? i.versions[0].created : i.title), (a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  const restore = async (i: BackupItem, v: ItemVersion): Promise<void> => {
    let saved: number | null = null;
    if (i.kind === "save" && s.status) { setBusy("Looking at the save on the console"); saved = await call("backupItemSaved", i.key, v.id).catch(() => null); setBusy(""); }
    const body = i.kind === "save" ? <><Newer saved={saved} than={v.created} /><p>The save on the console is replaced with this version. Close the game first.</p><p className="dim small">The present save is copied first. Undo restore on the Saves page brings it back.</p></>
      : <><p>{files(v.files)} {v.files === 1 ? "goes" : "go"} back to {i.path} on the SD card and {v.files === 1 ? "replaces" : "replace"} what is there now. Other files in that folder stay.</p><p className="dim small">What is there now is copied first, and appears here as a version of its own.</p></>;
    if (!(await ui.ask({ title: `Restore ${i.title} from ${when(v.created)}?`, body, actions: [{ label: "Restore", value: "y", style: "danger" }] }))) return;
    setOpen(null);
    setBusy(`Restoring ${i.title}`);
    const r = await ui.run(() => call("backupItemRestore", i.key, v.id));
    setBusy("");
    if (r) ui.say(r === "sent" ? "Restore added to transfers" : i.kind === "plugin" ? `${i.title} is back. It is used when kaiHEN next starts.` : "The save was restored");
    void load();
  };
  return <><div className="head"><h1>Backups</h1><button className="btn" onClick={() => void ui.run(() => call("open", "backups"))}><Icon n="external" />Open folder</button><button className="btn main-action" disabled={!ids.length || running} onClick={() => void ui.run(() => call("backupStart", ids), "Backup started")}><Icon n="backups" />{running ? "Backing up…" : "Back up now"}</button></div><div className="body">
    {s.restoreError && <div className="note" role="alert">{s.restoreError}</div>}{busy && <div className="note" role="status">{busy}…</div>}
    <ShelfBar what="Search backups" q={q} setQ={setQ} sorts={[{ label: "Name", by: "name" }, ...BACKUP_HEADS]} order={order} setOrder={setOrder}>{(() => { const cur = kinds.includes(kind as ItemKind) ? (kind as ItemKind) : "all"; return <button className="btn" aria-haspopup="menu" aria-label="Type" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom + 4, items: [{ label: "All types", n: "backups", hint: cur === "all" ? "✓" : undefined, run: () => setKind("all") }, ...kinds.map((k) => ({ label: KINDS[k], n: KIND_ICON[k], hint: cur === k ? "✓" : undefined, run: () => setKind(k) }))] }); }}><Icon n={cur === "all" ? "backups" : KIND_ICON[cur]} />{cur === "all" ? "All types" : KINDS[cur]}<Icon n="down" size={14} /></button>; })()}</ShelfBar>
    {!items ? <Busy>Looking at your backups…</Busy> : !shown.length ? <Empty icon="backups"><p>{items.length ? "No backup matches." : "No backups yet."}</p></Empty> :
      <Shelf view="list" first="Item" heads={BACKUP_HEADS} order={order} setOrder={setOrder}>{shown.map((i) => <Item key={i.key} title={i.title} sub={i.kind === "save" ? (i.user === "shared" ? "All users" : i.user || "Unknown user") : i.path} art={<span className="mark"><Icon n={KIND_ICON[i.kind]} /></span>}
        cells={[KINDS[i.kind], String(i.versions.length), size(i.versions[0].bytes), when(i.versions[0].created)]} facts={[]} actions={<button className="btn" disabled={!!busy} onClick={() => setOpen(i.key)}>Restore</button>} />)}</Shelf>}
    <div className="stack" style={{ marginTop: 26 }}>
    <section><h2>What to back up</h2><p className="dim">Files on the SD card only. New backups of game saves are made on the Saves page.</p><div className="rows">{(src ?? []).map((x) => <label className="row" key={x.id}><input type="checkbox" disabled={!x.available} checked={x.available && on.has(x.id)} onChange={() => { const n = new Set(on); if (!n.delete(x.id)) n.add(x.id); setOn(n); }} /><span className="grow">{x.label}<span className="dim small"> {x.available ? x.path : "not on this SD card"}</span></span></label>)}{!src && <div className="row dim">Looking at the SD card…</div>}</div></section>
    {list.length > 0 && <section><h2>Whole backups</h2><p className="dim">Everything that was copied at one time.</p><div className="rows">{list.map((b) => <div className="row" key={b.id}><span className={`mark ${b.complete ? "good" : "warn"}`}><Icon n={b.complete ? "check" : "warn"} /></span><div className="grow"><b>{when(b.created)}</b><p className="dim small">{files(b.files)}, {size(b.bytes)}, {b.sources.join(", ")}</p>{!b.complete && <p className="small" style={{ color: "var(--warn)" }}>Not complete{b.failed > 0 && `: ${files(b.failed)} failed`}</p>}</div>
      <button className="btn" onClick={async () => { if (await ui.ask({ title: "Restore this whole backup?", body: `${files(b.files)} go back to their places on the SD card and replace the ones there now. To restore one thing, choose it in the list above.`, actions: [{ label: "Restore", value: "y", style: "danger" }] })) await ui.run(() => call("backupRestore", b.id), "Restore added to transfers"); }}>Restore all</button></div>)}</div></section>}
  </div></div>
  {from && <Modal wide label="Choose a version" onClose={() => setOpen(null)}><h1>Restore {from.title}</h1><p className="dim">{KINDS[from.kind]}{from.kind === "save" ? `, ${from.user === "shared" ? "all users" : from.user || "unknown user"}` : `, ${from.path}`}. You are asked once more before anything changes.</p>
    <div className="rows" style={{ maxHeight: "50vh", overflow: "auto" }}>{from.versions.map((v, n) => <div className="row" key={v.id}><div className="grow"><b>{when(v.created)}</b>{n === 0 && <span className="dim small"> newest</span>}<p className="dim small">{from.kind !== "save" && `${files(v.files)}, `}{size(v.bytes)}</p>{v.missing > 0 && <p className="small" style={{ color: "var(--warn)" }}>Not complete: {files(v.missing)} could not be copied</p>}</div><button className="btn" onClick={() => void restore(from, v)}>Restore</button></div>)}</div>
    <footer><button className="btn" onClick={() => setOpen(null)}>Cancel</button></footer></Modal>}{menu && <Menu at={menu} close={() => setMenu(null)} />}</>;
}

// ---- settings ----
const exportLogs = async (ui: Ui): Promise<void> => { const to = await ui.run(() => call("exportLogs")); if (to) ui.say("Logs exported"); };
function SettingsPage({ s, ui, leave }: { s: AppState; ui: Ui; leave(): void }) {
  const v = s.settings;
  const save = (p: Partial<Settings>): void => { void ui.run(() => call("saveSettings", p)); };
  const root = /^(.*)[\\/]Downloads$/.exec(v.downloadDir)?.[1], one = !!root && [`${root}/Backups`, `${root}\\Backups`].includes(v.backupDir);
  const folder = <div className="row"><div className="grow"><b>Folder on this computer</b><p className="dim small sel">{one ? root : <>{v.downloadDir}<br />{v.backupDir}</>}</p><p className="dim small">Downloads and backups are in it, each in a folder of its own. After a change, files that are there stay in the old place.</p></div><button className="btn" onClick={async () => { const [p] = (await ui.run(() => call("pick", "folder"))) ?? []; if (p) void ui.run(() => call("saveSettings", { folder: p })); }}>Change</button></div>;
  const text = (id: string, value: string, put: (t: string) => void): ReactNode => <input key={value} id={id} type="text" defaultValue={value} style={{ width: 340 }} spellCheck={false} onBlur={(e) => { if (e.target.value !== value) put(e.target.value); }} />;
  return <><div className="head"><h1>Settings</h1></div><div className="body"><div className="stack">
    <section><h2>Connection</h2><div className="rows">
      {s.status && <div className="row"><div className="grow"><b className="cut">{s.consoles.find((c) => c.host === s.status!.host)?.name ?? s.status.host}</b><p className="dim small">Disconnects and shows the list of consoles, where you can also set up a new one. With one paired console, the app opens it by itself when it starts.</p></div><button className="btn" onClick={leave}>Choose another console</button></div>}
      <div className="row"><div className="form"><label htmlFor="pf">Connect through<p className="dim small">Automatic uses the helper, and when it does not run, whatever else answers.</p></label><select id="pf" value={v.prefer} onChange={(e) => save({ prefer: e.target.value as Settings["prefer"] })}><option value="auto">Automatic</option><option value="nx2d">Helper</option><option value="sw2">SW2Transfer</option><option value="s2xfer">s2xfer app</option><option value="ftp">FTP</option></select></div></div>
      <div className="row"><div className="form"><label htmlFor="key">SSH key</label>{text("key", v.sshKeyPath, (t) => save({ sshKeyPath: t }))}</div></div></div></section>
    <section><h2>Transfers</h2><div className="rows">{folder}
      <div className="row"><div className="form"><label htmlFor="as">Back up saves automatically<p className="dim small">Every save that changed is copied to this computer while the console is connected, also those of nx2-flow and BreRun. The newest 10 automatic copies of each save stay.</p></label><input id="as" className="switch" type="checkbox" checked={v.backupSaves} onChange={(e) => save({ backupSaves: e.target.checked })} /></div></div>
      <div className="row"><div className="form"><label htmlFor="aw">Keep the console awake while connected<p className="dim small">{AWAKE[s.awake ?? "off"]}</p></label><input id="aw" className="switch" type="checkbox" checked={v.stayAwake} onChange={(e) => save({ stayAwake: e.target.checked })} /></div></div>
      <div className="row"><div className="form"><label htmlFor="rb">Read files back after sending over FTP<p className="dim small">FTP has no checksums. Without this, only the size is checked.</p></label><input id="rb" className="switch" type="checkbox" checked={v.ftpReadBack} onChange={(e) => save({ ftpReadBack: e.target.checked })} /></div></div>
      <div className="row"><div className="form"><label htmlFor="rt">Retries after a lost connection</label><input id="rt" type="number" min={0} max={10} style={{ width: 70 }} value={v.retries} onChange={(e) => save({ retries: Number(e.target.value) })} /></div></div></div></section>
    <section><h2>Display</h2><div className="rows">
      <div className="row"><div className="form"><label htmlFor="lang">Language</label><LanguageChoice id="lang" /></div></div>
      <div className="row"><div className="form"><label htmlFor="th">Theme</label><select id="th" value={v.theme} onChange={(e) => save({ theme: e.target.value as Settings["theme"] })}><option value="system">Same as the system</option><option value="light">Light</option><option value="dark">Dark</option></select></div></div>
      <div className="row"><div className="form"><label htmlFor="lf">App folders<p className="dim small">Separate them with commas.</p></label>{text("lf", v.libraryFolders.join(", "), (t) => save({ libraryFolders: t.split(",").map((x) => x.trim()).filter(Boolean) }))}</div></div>
      <div className="row"><div className="form"><label htmlFor="tmp">Show partial files in Files</label><input id="tmp" className="switch" type="checkbox" checked={v.showTemp} onChange={(e) => save({ showTemp: e.target.checked })} /></div></div></div></section>
    <UpdateSection s={s} ui={ui} />
    <section><h2>Troubleshooting</h2><div className="rows"><div className="row"><div className="grow"><b>Logs</b><p className="dim small">Saves this app's log and the console's in one text file. Your account, console and user names, addresses and keys are taken out. Names of games and files stay in.</p></div><button className="btn" onClick={() => void ui.run(() => call("open", "logs"))}>Open folder</button><button className="btn" onClick={() => void exportLogs(ui)}><Icon n="download" />Export logs</button></div></div></section>
    <AgentSection s={s} ui={ui} />
  </div></div></>;
}

function AgentSection({ s, ui }: { s: AppState; ui: Ui }) {
  const [token, setToken] = useState("");
  const on = s.settings.agent;
  useEffect(() => { if (on) void call("agentInfo").then((x) => setToken(x.token)); }, [on, s.agent.url]);
  const config = JSON.stringify({ mcpServers: { nx2upload: { type: "http", url: `${s.agent.url}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  const copy = (t: string): void => void ui.run(() => navigator.clipboard.writeText(t), "Copied");
  return <section><h2>Scripts and AI agents</h2><p className="dim small">Lets programs on this computer look at the console through this app: folders, text files, apps, plugins and transfers. They cannot change, send or delete anything. Keys and the console's own content are closed to them.</p><div className="rows">
    <div className="row"><div className="form"><label htmlFor="ag">Allow read-only access{s.agent.error && <p className="small" style={{ color: "var(--bad)" }}>{s.agent.error}</p>}</label><input id="ag" className="switch" type="checkbox" checked={on} onChange={(e) => void ui.run(() => call("saveSettings", { agent: e.target.checked }))} /></div></div>
    {on && s.agent.url && <><div className="row"><div className="grow"><b>Address</b><p className="code dim">{s.agent.url}/api and {s.agent.url}/mcp</p></div><button className="btn" onClick={() => copy(config)}><Icon n="copy" />Copy MCP settings</button></div>
      <div className="row"><div className="grow"><b>Token</b><p className="dim small">Every request needs it. An agent that has it can read the text files on your card and pass them on.</p></div><button className="btn" onClick={() => copy(token)}><Icon n="copy" />Copy</button><button className="btn" onClick={async () => { if (await ui.ask({ title: "Make a new token?", body: "Programs that use the present one lose access.", actions: [{ label: "New token", value: "y", style: "main-action" }] })) await ui.run(async () => setToken((await call("agentToken")).token), "The old token no longer works"); }}>New token</button></div></>}</div></section>;
}

// ---- frame ----
type Page = "home" | "storage" | "mods" | "cheats" | "captures" | "games" | "store" | "files" | "transfers" | "library" | "plugins" | "saves" | "backups" | "log" | "credits" | "settings";
/** Files and their way here, then what to play, then the system. A new group starts at each of GROUPS. LAST stays at the bottom of the menu. */
const GROUPS: Page[] = ["library", "games", "backups", "files", "plugins"], LAST: Page[] = ["credits", "log", "settings"];
const ORDERED: Array<[Page, string]> = [["home", "Home"], ["library", "Apps"], ["store", "Store"], ["games", "Games"], ["saves", "Saves"], ["mods", "Mods"], ["cheats", "Cheats"], ["backups", "Backups"], ["captures", "Captures"], ["files", "Files"], ["storage", "Storage"], ["transfers", "Transfers"], ["plugins", "kaiHEN"], ["credits", "Credits"], ["log", "Log"], ["settings", "Settings"]];
const NEEDS_CONSOLE: Page[] = ["home", "storage", "mods", "cheats", "captures", "library", "games", "plugins", "saves", "backups"];
/** The running transfer, in view on every page. */
function Now({ s, open }: { s: AppState; open(): void }) {
  const j = s.jobs.find((x) => x.state === "active" || x.state === "verifying");
  if (!j) return null;
  const todo = s.jobs.filter((x) => ["active", "verifying", "waiting"].includes(x.state)), pct = j.size ? Math.floor((j.done / j.size) * 100) : 0;
  return <button className="now" onClick={open} title="Open Transfers"><span className="cut"><Icon n={j.kind === "upload" ? "upload" : "download"} size={14} /> {base(j.remote)}</span><div className="bar"><i style={{ width: `${pct}%` }} /></div><span className="dim small num">{j.state === "verifying" ? "Checking" : `${pct}%${j.rate ? `, ${size(j.rate)}/s` : ""}`}{todo.length > 1 && `, ${todo.length - 1} more`}</span></button>;
}
function App() {
  const [s, setS] = useState<AppState | null>(null);
  const [find, setFind] = useState<string | null>(null), found = useCallback(() => setFind(null), []);
  const [page, setPage] = useState<Page>("files");
  const [dir, setDir] = useState("/");
  const [ask, setAsk] = useState<{ ask: Ask; end(r: { value: string; text: string } | null): void } | null>(null);
  const [toast, setToast] = useState<{ t: string; bad: boolean; act?: { label: string; run(): void } } | null>(null);
  const [over, setOver] = useState<"palette" | "keys" | null>(null);
  const [apps, setApps] = useState<LibraryItem[]>([]);
  const ui = useMemo<Ui>(() => {
    const say: Ui["say"] = (t, bad = false, act) => setToast({ t, bad, act });
    return { say, ask: (a) => new Promise((r) => setAsk({ ask: a, end: (x) => { setAsk(null); r(x); } })), run: async (f, done) => { try { const r = await f(); if (done) say(done); return r; } catch (e) { say((e as Error).message, true); return undefined; } } };
  }, []);
  useEffect(() => { const off = onState(setS); void call("getState").then(setS); return off; }, []);
  useEffect(() => { if (!toast || toast.bad) return; const t = setTimeout(() => setToast(null), toast.act ? 9000 : 4000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => setToast(null), [page]);
  const offer = s?.helperOffer && !s.connecting && !ask ? s.status?.host : undefined, askedFor = useRef("");
  useEffect(() => { if (!offer || askedFor.current === offer) return; askedFor.current = offer; void (async () => { // the state still says "ask" for a moment after the answer
    const r = await ui.ask({ title: "Install the nx2upload helper?", cancel: "Not now", body: <><p>This app works through its helper on the console, and this console does not have it yet.</p>{HELPER_NOTE}</>, actions: [{ label: "Install", value: "y", style: "main-action" }] });
    await ui.run(() => call("helperDeclined", false));
    if (r?.value === "y") await ui.run(() => call("installHelper"), HELPER_DONE);
  })(); }, [offer, ui]);
  const fresh = s?.helperUpdate && !s.connecting && !ask ? s.status?.host : undefined;
  useEffect(() => { if (!fresh || askedFor.current === fresh || !s?.helperUpdate) return; askedFor.current = fresh; const { from, to } = s.helperUpdate, live = s.status?.kind === "nx2d"; void (async () => {
    const r = await ui.ask({ title: `Update the helper to ${to}?`, cancel: "Not now", body: from ? `The console has version ${from}. A copy of it stays on the SD card, so that you can go back.` : "The helper on the console is from before versions were recorded.", actions: [{ label: "Update", value: "y", style: "main-action" }] });
    await ui.run(() => call("helperDeclined", false));
    if (r?.value === "y" && (await ui.run(async () => { await call("installHelper"); return true; }))) await helperRestart(ui, live, () => ui.run(() => call("pluginAction", "nx2upload", "restart")), "Updated.");
  })(); }, [fresh, ui]);
  const theme = s?.settings.theme;
  useEffect(() => {
    const m = matchMedia("(prefers-color-scheme: dark)");
    const set = (): void => { document.documentElement.dataset.theme = theme === "light" || theme === "dark" ? theme : m.matches ? "dark" : "light"; };
    set();
    m.addEventListener("change", set);
    return () => m.removeEventListener("change", set);
  }, [theme]);
  const host = s?.status?.host;
  useEffect(() => { if (host) started = true; }, [host]); // from now on the user chooses
  
  const [wide, setWide] = useState(false); // on Android: the names beside the icons, until a page or the button is pressed
  const first = useRef(window.nx2page as Page | undefined), there = !!s;
  useEffect(() => { setDir("/"); setPage(first.current ?? (host ? "home" : "files")); if (there) first.current = undefined; setApps([]); }, [host, there]);
  const idle = !s?.jobs.some((j) => ["active", "verifying", "waiting"].includes(j.state));
  useEffect(() => { if (over === "palette" && host && !apps.length && idle) void call("libraryLast").then((l) => l?.items ?? call("library")).then((l) => setApps(l.filter((x) => x.kind === "homebrew")), () => {}); }, [over, host, apps.length, idle]);
  const pages = ORDERED.filter(([p]) => s?.status || !NEEDS_CONSOLE.includes(p));
  useEffect(() => {
    const f = (e: KeyboardEvent): void => {
      if (document.querySelector(".dialog,.viewer,.pop")) return;
      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) { e.preventDefault(); setOver("keys"); return; }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (e.key.toLowerCase() === "k") { e.preventDefault(); setOver("palette"); return; }
      const to = pages[Number(e.key) - 1]?.[0], k = e.key.toLowerCase();
      if (to) setPage(to); else if (e.key === ",") setPage("settings"); else if (k === "f") document.querySelector<HTMLInputElement>("[data-search]")?.focus(); else if (k === "r") document.querySelector<HTMLElement>("[data-refresh]")?.click(); else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  });
  if (!s) return null;
  const st = s.status, left = s.jobs.filter((j) => ["active", "verifying", "waiting"].includes(j.state)).length, failed = s.jobs.filter((j) => j.state === "failed").length;
  const link = ([p, t]: [Page, string], i: number): ReactNode => <button key={p} className={`nav ${i && GROUPS.includes(p) ? "first" : ""}`} aria-current={page === p ? "page" : undefined} title={i < 9 ? `${MOD}${i + 1}` : undefined} onClick={() => setPage(p)}><Icon n={p === "files" && !st ? "connect" : p} size={18} /><span className="grow">{p === "files" && !st ? "Connect" : t}</span>{p === "transfers" && (failed ? <span className="badge bad">{failed} failed</span> : left > 0 && <span className="badge">{left}</span>)}{p === "store" && !!s.updates && <span className="badge" title={`${s.updates} app ${s.updates === 1 ? "update" : "updates"}`}>{s.updates}</span>}</button>;
  const local = page === "store" || page === "transfers" || page === "settings" || page === "credits" || page === "log";
  const name = s.consoles.find((c) => c.host === st?.host)?.name ?? st?.host ?? "";
  const rename = async (): Promise<void> => { const r = await ui.ask({ title: "Name of this console", input: name, actions: [{ label: "Save", value: "y", style: "main-action" }] }); if (r) void ui.run(() => call("renameConsole", st!.host, r.text)); };
  const leave = async (): Promise<void> => { if (left && !(await ui.ask({ title: "Disconnect during a transfer?", body: "The transfers pause. They can resume after you connect again.", actions: [{ label: "Disconnect", value: "y", style: "danger" }] }))) return; void ui.run(() => call("disconnect")); };
  const reveal = (p: string): void => { setFind(p); setDir(p.slice(0, p.lastIndexOf("/")) || "/"); setPage("files"); };
  const commands = (): Command[] => {
    const to = (p: Page): void => setPage(p), run = (f: () => Promise<unknown>, done?: string): void => void ui.run(f, done), theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    let places: { pins: string[]; recent: string[] } = { pins: [], recent: [] };
    try { places = JSON.parse(localStorage.getItem(`places.${host}`) ?? "") as typeof places; } catch { /* none yet */ }
    const l: Command[] = pages.map(([p, t]) => ({ label: p === "files" && !st ? "Connect" : t, n: p === "files" && !st ? "connect" : p, also: "page open go", run: () => to(p) }));
    if (st) l.push({ label: "Back up changed saves", n: "backups", also: "backup save game", run: () => run(async () => { const r = await call("savesNow"); ui.say(!r ? "Saves need the nx2upload helper on the console" : r.copied ? `${r.copied} saves are backed up` : "Every save is backed up already"); }) },
      { label: "kaiHEN version and update", n: "plugins", also: "fork upgrade", run: () => { keep("kaihen.at", "version"); to("plugins"); } }, { label: "Disconnect", n: "power", also: "leave", run: () => void leave() });
    for (const c of s.consoles) if (c.host !== st?.host) l.push({ label: `Connect to ${c.name}`, n: "connect", note: c.name === c.host ? undefined : c.host, run: () => run(() => call("connect", c.host)) });
    if (left) l.push({ label: "Pause all transfers", n: "pause", run: () => run(() => call("queue", "pauseAll")) }); else if (st && s.jobs.some((j) => j.state === "paused")) l.push({ label: "Resume all transfers", n: "play", run: () => run(() => call("queue", "resumeAll")) });
    l.push({ label: "Open the downloads folder", n: "external", run: () => run(() => call("open", "downloads")) }, { label: "Export logs", n: "download", also: "debug error report", run: () => exportLogs(ui) }, { label: "Open the logs folder", n: "external", also: "debug error", run: () => run(() => call("open", "logs")) }, { label: "Open the backups folder", n: "external", run: () => run(() => call("open", "backups")) }, { label: `Use the ${theme} theme`, n: "settings", also: "dark light mode", run: () => run(() => call("saveSettings", { theme })) }, { label: "Keyboard shortcuts", n: "text", also: "keys help", run: () => setOver("keys") });
    if (st) { for (const d of [...new Set([...(places.pins ?? []), ...(places.recent ?? [])])]) l.push({ label: d, n: places.pins?.includes(d) ? "star" : "files", note: "folder", run: () => { setDir(d); to("files"); } }); for (const a of apps) l.push({ label: base(a.path), n: "app", note: a.path.slice(0, a.path.lastIndexOf("/")) || "/", also: "app show", run: () => reveal(a.path) }); }
    return l;
  };
  return <div className={`app ${PHONE ? (wide ? "strip wide" : "strip") : ""}`}><aside className="side" onClick={(e) => { const b = (e.target as HTMLElement).closest("button"); if (wide && b && !b.classList.contains("burger")) setWide(false); }}>
    <div className="brand">{PHONE && <button className="btn quiet burger" aria-label={wide ? "Hide the names" : "Show the names"} aria-expanded={wide} onClick={() => setWide(!wide)}><Icon n="menu" size={20} /></button>}<img src="icon.png" alt="" width={30} height={30} /><b>nx2upload</b></div>
    <nav className="side-nav" aria-label="Pages"><div className="menu">{pages.map((x, i) => !LAST.includes(x[0]) && link(x, i))}</div><div className="menu last">{pages.map((x, i) => LAST.includes(x[0]) && link(x, i))}</div></nav>
    <div className="foot"><Now s={s} open={() => setPage("transfers")} /></div>
    <div className="who"><span className={`dot ${st ? (st.note ? "warn" : "on") : ""}`} /><div className="grow">{st ? <><button className="link name" title={`${st.server}. Click to rename`} onClick={() => void rename()}>{name}</button><span className="dim small cut"><Icon n={st.cable ? "plugins" : "connect"} size={12} /> {st.cable ? "USB cable" : st.kind === "nx2d" ? "Network" : `Network, ${LINK[st.kind]}`}{st.runningApp && ", app running"}</span></> : <span className="dim">Not connected</span>}</div>
      <IconBtn n="search" label={`Go to or do anything (${MOD}K)`} onClick={() => setOver("palette")} />{st && <><IconBtn n="power" label="Disconnect" onClick={() => void leave()} /></>}</div>
  </aside><main className="main">
    <UpdateLine s={s} ui={ui} />
    {s.status && !s.status.cable && s.usb.phase === "ready" && !s.connecting && <div className="note split" style={{ margin: "12px 20px 0" }}><span style={{ flex: 1 }}>A Switch 2 is connected by USB cable.</span><button className="link" onClick={() => void ui.run(() => call("connect", "usb"))}>Use the cable</button></div>}
    {st?.note && <div className="note split" style={{ margin: "12px 20px 0" }}><span>{st.note}</span>{st.cable && !st.host.startsWith("usb-") && s.usb.phase !== "ready" && <button className="link" disabled={!!s.connecting} onClick={() => void ui.run(() => call("connect", st.host))}>{s.connecting ? "Connecting…" : "Use the network"}</button>}{/SW2Transfer.*password/i.test(english(st.note)) && <button className="link" onClick={() => void ui.run(() => enterSw2Password(ui, st.host))}>Enter the password</button>}</div>}
    {s.task && <div className="note split" style={{ margin: "12px 20px 0" }} role="status"><span className="cut">{s.task.what}: {s.task.detail}</span><button className="link" onClick={() => void call("taskCancel")}>Cancel</button></div>}
    <Fence key={page === "library" ? "store" : page}>{!st && !local ? <Connect s={s} ui={ui} /> : page === "store" || page === "library" ? <Store s={s} ui={ui} installed={page === "library"} go={setPage} reveal={reveal} /> : page === "transfers" ? <Transfers s={s} ui={ui} /> : page === "log" ? <LogPage s={s} ui={ui} save={() => void exportLogs(ui)} /> : page === "credits" ? <Credits s={s} ui={ui} /> : page === "settings" ? <SettingsPage s={s} ui={ui} leave={() => void leave()} /> : page === "games" ? <Games s={s} ui={ui} /> : page === "home" ? <Home s={s} ui={ui} steps={<HelperPanel s={s} ui={ui} />} companion={<HelperSection s={s} ui={ui} showLog={() => setPage("log")} />} go={(p) => setPage(p as Page)} /> : page === "mods" ? <ModsPage s={s} ui={ui} /> : page === "cheats" ? <CheatsPage s={s} ui={ui} /> : page === "storage" ? <StoragePage s={s} ui={ui} show={reveal} /> : page === "captures" ? <Captures s={s} ui={ui} /> : page === "plugins" ? <KaihenPage s={s} ui={ui} /> : page === "saves" ? <SavesPage s={s} ui={ui} /> : page === "backups" ? <Backups s={s} ui={ui} /> : <Files s={s} ui={ui} dir={dir} setDir={setDir} find={find} found={found} sent={() => setPage("transfers")} />}</Fence>
  </main>
    {over === "palette" && <Palette commands={commands()} close={() => setOver(null)} />}{over === "keys" && <Shortcuts close={() => setOver(null)} />}
    {ask && <AskDialog key={ask.ask.title} ask={ask.ask} end={ask.end} />}
    {toast && <div className={`note toast ${toast.bad ? "bad" : "ok"}`} role={toast.bad ? "alert" : "status"}><Icon n={toast.bad ? "bad" : "check"} size={18} /><span className="sel">{toast.t}</span>{toast.act && <button className="link act" onClick={() => { const a = toast.act!; setToast(null); a.run(); }}>{toast.act.label}</button>}<button className="link" aria-label="Dismiss" onClick={() => setToast(null)}><Icon n="close" size={14} /></button></div>}
  </div>;
}
// A second start is a change of the language: the new page waits out of sight until it has settled.
{
  const old = window.nx2end, box = old ? document.createElement("div") : document.getElementById("root")!, root = createRoot(box);
  window.nx2end = () => { root.unmount(); box.remove(); };
  root.render(<App />);
  if (old) {
    box.hidden = true;
    document.body.append(box);
    let last = "", same = 0;
    const from = Date.now(), look = setInterval(() => { // complete: it has a page, and that has not changed for a moment
      same = box.innerHTML && box.innerHTML === last ? same + 1 : 0;
      last = box.innerHTML;
      if (same < 3 && Date.now() - from < 1500) return;
      clearInterval(look);
      const y = document.querySelector("#root .body")?.scrollTop ?? 0;
      old();
      box.id = "root";
      box.hidden = false;
      const body = box.querySelector(".body");
      if (body) body.scrollTop = y;
      window.nx2page = undefined;
      box.querySelector<HTMLElement>("#lang")?.focus({ preventScroll: true });
    }, 30);
  }
}
