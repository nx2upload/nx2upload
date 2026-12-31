// Menus, the command palette, the capture viewer, the trash, the computer's side of Files, the
// setup checklist and the transfer in front. Ideas: ps5upload (GPL-3.0). The code is our own.
import { Component, DragEvent, KeyboardEvent as Key, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AppState } from "../desktop/api.js";
import type { Capture } from "../core/captures.js";
import type { Job } from "../core/queue.js";
import type { Reach } from "../core/reach.js";
import type { Trashed } from "../core/trash.js";
import { Cell, Column, Columns, How } from "./columns.js";
import { fileIcon, Icon, IconName } from "./icons.js";
import { base, Busy, call, clearance, Empty, FROM_CARD, IconBtn, LINK, MOD, Modal, Refresh, size, time, Ui, useKept, when } from "./kit.js";

// ---- menu ----
export type MenuItem = { label: string; n?: IconName; /** Instead of the icon. */ pic?: ReactNode; run(): void; danger?: boolean; disabled?: boolean; hint?: string } | "line";
export interface MenuAt { x: number; y: number; items: MenuItem[] }
export function Menu({ at, close }: { at: MenuAt; close(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => { const r = ref.current!.getBoundingClientRect(); setPos({ left: Math.max(6, Math.min(at.x, innerWidth - r.width - 6)), top: Math.max(6, Math.min(at.y, innerHeight - r.height - 6)) }); }, [at]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, out = (e: Event): void => { if (!ref.current?.contains(e.target as Node)) close(); };
    ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    window.addEventListener("mousedown", out); window.addEventListener("blur", close); window.addEventListener("resize", close); window.addEventListener("wheel", out);
    return () => { window.removeEventListener("mousedown", out); window.removeEventListener("blur", close); window.removeEventListener("resize", close); window.removeEventListener("wheel", out); before?.focus(); };
  }, [close]);
  const keys = (e: Key): void => {
    e.stopPropagation();
    const l = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")], i = l.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape" || e.key === "Tab") close(); else if (e.key === "ArrowDown") l[(i + 1) % l.length]?.focus(); else if (e.key === "ArrowUp") l[(i - 1 + l.length) % l.length]?.focus(); else if (e.key === "Home") l[0]?.focus(); else if (e.key === "End") l[l.length - 1]?.focus(); else return;
    e.preventDefault();
  };
  return <div ref={ref} className="pop" role="menu" style={pos} onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}>{at.items.map((i, k) => i === "line" ? <hr key={k} /> : <button key={k} role="menuitem" className={i.danger ? "danger" : ""} disabled={i.disabled} onClick={() => { close(); i.run(); }}>{i.pic ?? (i.n ? <Icon n={i.n} /> : <span style={{ width: 16 }} />)}<span className="grow cut">{i.label}</span>{i.hint && <span className="dim small">{i.hint}</span>}</button>)}</div>;
}

// ---- command palette and shortcuts ----
export interface Command { label: string; n: IconName; also?: string; note?: string; run(): void }
export function Palette({ commands, close }: { commands: Command[]; close(): void }) {
  const [q, setQ] = useState(""), [on, setOn] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = commands.map((c) => ({ c, t: `${c.label} ${c.also ?? ""} ${c.note ?? ""}`.toLowerCase() })).filter((x) => words.every((w) => x.t.includes(w)))
    .sort((a, b) => Number(b.c.label.toLowerCase().startsWith(words[0] ?? "")) - Number(a.c.label.toLowerCase().startsWith(words[0] ?? ""))).slice(0, 60).map((x) => x.c);
  const at = Math.min(on, Math.max(0, hits.length - 1));
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: "nearest" }); }, [at]);
  const go = (c?: Command): void => { if (c) { close(); c.run(); } };
  return <Modal label="Go to or do" onClose={close} top><input type="text" role="combobox" aria-expanded aria-controls="cmds" aria-activedescendant={hits.length ? `cmd${at}` : undefined} placeholder="Go to a page, an app, a folder, or do something" aria-label="Search commands" value={q} spellCheck={false} onChange={(e) => { setQ(e.target.value); setOn(0); }}
    onKeyDown={(e) => { if (e.key === "ArrowDown") setOn((at + 1) % (hits.length || 1)); else if (e.key === "ArrowUp") setOn((at - 1 + hits.length) % (hits.length || 1)); else if (e.key === "Enter") go(hits[at]); else return; e.preventDefault(); }} />
    <div className="cmds" id="cmds" role="listbox" ref={list}>{hits.map((c, i) => <div key={`${c.label}${i}`} id={`cmd${i}`} role="option" aria-selected={i === at} onMouseMove={() => { if (i !== at) setOn(i); }} onClick={() => go(c)}><Icon n={c.n} /><span className="grow cut">{c.label}</span>{c.note && <span className="dim small cut">{c.note}</span>}</div>)}{!hits.length && <p className="dim">Nothing matches.</p>}</div></Modal>;
}
export const KEYS: Array<[string, Array<[string, string]>]> = [
  ["Everywhere", [[`${MOD}K`, "Go to or do anything"], ["?", "Show this list"], [`${MOD}1 to 9`, "Open a page"], [`${MOD},`, "Settings"], [`${MOD}F`, "Search on this page"], [`${MOD}R`, "Refresh"], ["Esc", "Close or clear"]]],
  ["Files", [[`${MOD}↑ or Backspace`, "Parent folder"], [`${MOD}A`, "Select all"], ["Shift+click", "Select a range"], ["Delete", "Move to the trash"], ["Right-click", "Everything for this item"]]],
  ["Captures", [["← →", "Previous, next"], ["Space", "Select"]]],
];
export function Shortcuts({ close }: { close(): void }) {
  return <Modal label="Keyboard shortcuts" onClose={close}><h1>Keyboard shortcuts</h1>{KEYS.map(([t, l]) => <section key={t}><h2>{t}</h2><dl className="keys">{l.map(([k, d]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>)}</dl></section>)}<footer><button className="btn main-action" onClick={close}>Close</button></footer></Modal>;
}

// ---- pictures of clips ----
// The console's clips have no picture of their own, so the window's player shows one frame, which is kept
// on this computer. One at a time, only for clips on the screen, and never while a clip plays.
const stills = new Map<string, string>(), queue: Array<{ c: Capture; live(): boolean; done(src: string): void }> = [];
let drawing = false, playing = 0;
async function still(c: Capture): Promise<string> {
  const url = await call("clipOpen", c), v = document.createElement("video");
  try {
    return await new Promise<string>((ok, no) => {
      const late = setTimeout(() => no(new Error("the clip is too slow")), 20_000), end = (f: () => void): void => { clearTimeout(late); f(); };
      v.crossOrigin = "anonymous"; v.muted = true; v.preload = "auto";
      v.onerror = () => end(() => no(new Error("the clip has no picture")));
      v.onloadedmetadata = () => { v.currentTime = Math.min(1, v.duration / 2 || 0); }; // clips often start black
      v.onseeked = () => end(() => {
        const k = document.createElement("canvas"); k.width = 480; k.height = Math.round((480 * v.videoHeight) / (v.videoWidth || 1)) || 270;
        k.getContext("2d")!.drawImage(v, 0, 0, k.width, k.height);
        try { ok(k.toDataURL("image/jpeg", 0.8)); } catch (e) { no(e as Error); }
      });
      v.src = url;
    });
  } finally { v.onerror = null; v.removeAttribute("src"); v.load(); void call("clipClose", url).catch(() => {}); }
}
async function draw(): Promise<void> {
  if (drawing) return;
  drawing = true;
  for (let x; !playing && (x = queue.shift());) if (x.live()) { const src = stills.get(x.c.key) ?? (await still(x.c).catch(() => "")); if (src) { if (!stills.has(x.c.key)) void call("captureStill", x.c, src).catch(() => {}); stills.set(x.c.key, src); x.done(src); } }
  drawing = false;
}
/** Returns what to call when the picture is no longer wanted. */
export function clipStill(c: Capture, done: (src: string) => void): () => void {
  let live = true;
  const have = stills.get(c.key);
  const later = (): void => { if (live) { queue.push({ c, live: () => live, done }); void draw(); } };
  if (have) done(have); else call("captureThumb", c).then((kept) => { if (!kept) later(); else { stills.set(c.key, kept); if (live) done(kept); } }, later);
  return () => { live = false; };
}

// ---- capture viewer ----
export function Viewer({ ui, items, start, on, toggle, remove, close }: { remove(c: Capture): Promise<boolean>; ui: Ui; items: Capture[]; start: number; on: Set<string>; toggle(c: Capture): void; close(): void }) {
  const [i, setI] = useState(start), [img, setImg] = useState<{ key: string; src?: string; error?: string } | null>(null);
  const c = items[i], video = c.video, [saving, setSaving] = useState(false);
  const save = async (): Promise<void> => { setSaving(true); const to = await ui.run(() => call("captureSaveAs", c)); setSaving(false); if (to) ui.say(`Saved as ${to.split(/[\\/]/).pop()}`); };
  useEffect(() => {
    let live = true;
    // Wait a moment, so that holding an arrow key does not fetch every picture on the way.
    const t = setTimeout(() => { call(video ? "clipOpen" : "captureFull", c).then((src) => { if (live) setImg({ key: c.key, src }); }, (e: Error) => { if (live) setImg({ key: c.key, error: e.message }); }); }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [c, video]);
  useEffect(() => { playing++; return () => { playing--; void draw(); }; }, []);
  const step = (n: number): void => setI((was) => Math.max(0, Math.min(items.length - 1, was + n)));
  const now = img?.key === c.key ? img : null;
  return <div className="viewer" role="dialog" aria-modal="true" aria-label="Capture" tabIndex={-1} ref={(e) => { if (e && !e.contains(document.activeElement)) e.focus(); }} onKeyDown={(e) => {
    const clip = e.currentTarget.querySelector("video"), own = e.target === clip; // the player has keys of its own
    if (e.key === "Escape") close(); else if (own) return; else if (e.key === " " && e.target === e.currentTarget && clip) void (clip.paused ? clip.play().catch(() => {}) : clip.pause()); else if (e.key === "ArrowRight") step(1); else if (e.key === "ArrowLeft") step(-1); else if (e.key === " " && e.target === e.currentTarget) toggle(c); else return;
    e.preventDefault(); e.stopPropagation();
  }}><header><div className="grow"><b className="cut">{c.game || when(c.taken)}</b><span className="small cut">{c.game && `${when(c.taken)}, `}{size(c.size)}, {i + 1} of {items.length}</span></div><button className="btn" disabled={saving} onClick={() => void save()}>{saving ? <span className="spin" /> : <Icon n="download" />}Download</button><button className="btn" aria-pressed={on.has(c.key)} onClick={() => toggle(c)}><Icon n={on.has(c.key) ? "check" : "plus"} />{on.has(c.key) ? "Selected" : "Select"}</button><IconBtn n="trash" label={video ? "Delete this clip" : "Delete this screenshot"} danger disabled={saving} onClick={() => void (async () => { const last = items.length === 1; if (!(await remove(c))) return; if (last) close(); else setI((was) => Math.min(was, items.length - 2)); })()} /><IconBtn n="close" label="Close (Esc)" onClick={close} /></header>
    <div className="stage">{video && now?.src ? <video key={c.key} src={now.src} controls autoPlay aria-label={`Clip, ${when(c.taken)}`} onError={() => setImg({ key: c.key, error: "This clip cannot be played here. Download it to watch it in another player." })} /> : now?.src ? <img src={now.src} alt={`Screenshot, ${when(c.taken)}`} /> : now?.error ? <div className="empty"><p>{now.error}</p></div> : <span className="spin" role="status" aria-label="Loading" />}
      {i > 0 && <button className="turn left" aria-label="Previous" onClick={() => step(-1)}><Icon n="back" size={22} /></button>}{i < items.length - 1 && <button className="turn right" aria-label="Next" onClick={() => step(1)}><Icon n="next" size={22} /></button>}</div></div>;
}

// ---- pinned and recent folders ----
interface Places { pins: string[]; recent: string[] }
/** Per console, in the window's own storage on this computer. */
export function usePlaces(host: string, dir: string): Places & { toggle(d: string): void } {
  const key = `places.${host}`;
  const read = useCallback((): Places => { try { const j = JSON.parse(localStorage.getItem(key) ?? "") as Places; return { pins: j.pins.map(String), recent: j.recent.map(String) }; } catch { return { pins: [], recent: [] }; } }, [key]);
  const [p, setP] = useState(read);
  const put = useCallback((n: Places): void => { localStorage.setItem(key, JSON.stringify(n)); setP(n); }, [key]);
  useEffect(() => { const t = setTimeout(() => { if (dir !== "/") { const l = read(); put({ ...l, recent: [dir, ...l.recent.filter((x) => x !== dir)].slice(0, 8) }); } }, 1500); return () => clearTimeout(t); }, [dir, put, read]);
  return { ...p, toggle: (d) => { const l = read(); put({ ...l, pins: l.pins.includes(d) ? l.pins.filter((x) => x !== d) : [...l.pins, d].slice(-20) }); } };
}

// ---- trash ----
export function TrashDialog({ ui, close, changed }: { ui: Ui; close(): void; changed(): void }) {
  const [items, setItems] = useState<Trashed[] | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setItems(await call("trashList")); setError(null); } catch (e) { setError((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (f: () => Promise<unknown>, done: string): Promise<void> => { setBusy(true); await ui.run(f, done); setBusy(false); changed(); void load(); };
  const back = async (x: Trashed): Promise<void> => { const ok = await clearance(ui, [x.from], "write"); if (ok !== null) await act(() => call("trashRestore", x.key, ok), `${x.name} is back`); };
  const gone = async (keys: string[] | null, title: string): Promise<void> => { if (await ui.ask({ title, body: "This deletes for good and frees the space. It cannot be undone.", actions: [{ label: "Delete for good", value: "y", style: "danger" }] })) await act(() => call("trashEmpty", keys), "Deleted for good"); };
  return <Modal wide label="Trash" onClose={close}><h1>Trash</h1><p className="dim">Deleted files wait here on the SD card, and still take up space until you empty the trash.</p>
    {error ? <Empty icon="warn"><p>{error}</p></Empty> : !items ? <Busy>Looking…</Busy> : !items.length ? <Empty icon="trash"><p>The trash is empty.</p></Empty> : <div className="rows tall">{items.map((x) => <div className="row" key={x.key}><span className={`kind ${x.dir ? "dir" : ""}`}><Icon n={x.dir ? "files" : fileIcon(x.name)} size={17} /></span><div className="grow"><b className="cut" title={x.from}>{x.name}</b><p className="dim small cut">{x.from ? `from ${x.from.slice(0, x.from.lastIndexOf("/")) || "/"}` : "no record of its place"}, {when(x.at)}{x.size !== null && `, ${size(x.size)}`}</p></div><button className="btn" disabled={busy || !x.from} onClick={() => void back(x)}>Put back</button><IconBtn n="trash" label={`Delete ${x.name} for good`} danger disabled={busy} onClick={() => void gone([x.key], `Delete ${x.name} for good?`)} /></div>)}</div>}
    <footer>{!!items?.length && <button className="btn danger" disabled={busy} onClick={() => void gone(null, "Empty the trash?")}><Icon n="trash" />Empty the trash</button>}<button className="btn" onClick={close}>Close</button></footer></Modal>;
}

// ---- this computer, beside the SD card ----
export const DRAG = "application/x-nx2";
export interface Dragged { from: "computer" | "card"; paths: string[] }
export const dragged = (e: { dataTransfer: DataTransfer }): Dragged | null => { try { return JSON.parse(e.dataTransfer.getData(DRAG)) as Dragged; } catch { return null; } };
export function LocalPane({ ui, send, receive, tick }: { ui: Ui; send(l: string[], to?: string): Promise<boolean>; receive(paths: string[], dir: string): void; tick: number }) {
  // top is the first column: a place that was chosen, or a folder above it.
  const [dir, setDir] = useKept<string>("local.dir", localStorage.getItem("local.dir") ?? ""), [top, setTop] = useKept<string>("local.top", localStorage.getItem("local.top") ?? "");
  const [at, setAt] = useState<Listed | null>(null), [lists, setLists] = useState<Record<string, Listed | string>>({}), [error, setError] = useState<string | null>(null), [picked, setPicked] = useState<Set<string>>(new Set()), [target, setTarget] = useState<string | null>(null);
  const turn = useRef(0), then = useRef<string[]>([]), last = useRef<string | null>(null), seen = useRef(new WeakSet<Event>());
  const load = useCallback(async () => { const mine = ++turn.current; try { const l = await list(dir); if (mine === turn.current) { setAt(l); setLists((x) => ({ ...x, [l.dir]: l })); setError(null); } } catch (e) { if (mine === turn.current) setError((e as Error).message); } }, [dir]);
  useEffect(() => { setPicked(new Set(then.current)); then.current = []; void load(); }, [load]);
  const here = at?.dir ?? "", side = picked.size === 1 ? at?.items.find((x) => x.dir && picked.has(x.path))?.path : undefined;
  const chain = useMemo(() => {
    if (!here) return [];
    const sep = here.includes("\\") ? "\\" : "/", inside = !!top && (here === top || here.startsWith(top.endsWith(sep) ? top : top + sep)), l = [here];
    for (let d = here; inside && d !== top && l.length < 40;) { const n = d.slice(0, d.lastIndexOf(sep)), up = n.length < top.length ? top : n; l.unshift(up); d = up; }
    return side ? [...l, side] : l;
  }, [here, top, side]);
  useEffect(() => { let live = true; void Promise.all(chain.filter((d) => d !== here).map(async (d) => { const l = await list(d).catch((e: Error) => e.message); if (live) setLists((x) => ({ ...x, [d]: l })); })); return () => { live = false; }; }, [chain, here, tick]);
  useEffect(() => { if (tick) void load(); }, [tick, load]);
  const go = (d: string, names: string[] = [], place = false): void => { if (place) { localStorage.setItem("local.top", d); setTop(d); } last.current = names[0] ?? null; if (d === here) { setPicked(new Set(names)); return; } then.current = names; localStorage.setItem("local.dir", d); setDir(d); };
  const chosen = (at?.items ?? []).filter((x) => picked.has(x.path)).map((x) => x.path);
  const pick = (col: Column, c: Cell, how: How): void => {
    if (how === "one" || col.dir !== here) return go(col.dir, [c.path]);
    const n = new Set(picked), l = at!.items.slice(0, 2000), a = l.findIndex((x) => x.path === last.current), b = l.findIndex((x) => x.path === c.path);
    if (how === "range" && a >= 0) l.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((x) => n.add(x.path)); else if (!n.delete(c.path)) n.add(c.path);
    last.current = c.path;
    setPicked(n);
  };
  // Takes what is dragged from the card, into the folder under the pointer.
  const into = (to: string): Record<string, unknown> => ({
    "data-into": target === to ? "on" : "",
    onDragOver: (e: DragEvent) => { if (seen.current.has(e.nativeEvent)) return; seen.current.add(e.nativeEvent); if (!e.dataTransfer.types.includes(FROM_CARD)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (target !== to) setTarget(to); },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setTarget(null); },
    onDrop: (e: DragEvent) => { if (seen.current.has(e.nativeEvent)) return; seen.current.add(e.nativeEvent); e.preventDefault(); setTarget(null); const d = dragged(e); if (d?.from === "card") receive(d.paths, to); },
  });
  const cols: Column[] = chain.map((d, i) => { const l = d === here ? at! : lists[d]; return { dir: d, next: chain[i + 1], ...(typeof l === "string" ? { cells: null, error: l } : { cells: l ? l.items.slice(0, 2000) : null }) }; });
  const parent = at?.parent;
  return <section className="pane" aria-label="This computer"><div className="pane-head"><IconBtn n="up" label="Parent folder on this computer" disabled={!parent} onClick={() => go(parent!, [], here === top)} /><Icon n="computer" /><b className="cut grow" title={here}>{at ? base(here) || here : "This computer"}</b>
    <select aria-label="Go to a folder on this computer" value="" onChange={(e) => { if (e.target.value === "?") void ui.run(async () => { const [d] = await call("pick", "folder"); if (d) go(d, [], true); }); else go(e.target.value, [], true); }}><option value="" disabled>Go to</option>{[...new Set(at?.roots ?? [])].map((r) => <option key={r} value={r}>{base(r) || r}</option>)}<option value="?">Another folder…</option></select>
    <IconBtn n="refresh" label="Refresh this computer's side" onClick={() => void load()} /><button className="btn main-action" disabled={!chosen.length} onClick={() => void send(chosen).then((sent) => { if (sent) setPicked(new Set()); })}><Icon n="upload" />Send{chosen.length > 0 && ` ${chosen.length}`}</button></div>
    <div className="pane-list">
      {error ? <Empty icon="warn"><p>{error}</p><button className="btn" onClick={() => go("", [], true)}>Go to the home folder</button></Empty> : !at ? <Busy>Loading…</Busy>
        : <Columns label="This computer" cols={cols} at={here} picked={picked} pick={pick} open={(c) => { if (c.dir) go(c.path); }} into={into}
          drag={(c) => ({ onDragStart: (e: DragEvent) => { e.dataTransfer.setData(DRAG, JSON.stringify({ from: "computer", paths: picked.has(c.path) ? chosen : [c.path] } satisfies Dragged)); e.dataTransfer.effectAllowed = "copy"; } })} />}</div>
    {at?.free != null && <p className="dim small num pane-foot">{size(at.free)} free on this computer</p>}</section>;
}
type Listed = Awaited<ReturnType<typeof list>>;
const list = (d: string) => call("localList", d || undefined);

// ---- setup checklist ----
export function Checklist({ r, busy, again }: { r: Reach; busy: boolean; again(): void }) {
  const open = (["nx2d", "sw2", "s2xfer", "ftp"] as const).filter((k) => r.services[k]), reached = r.console === "yes";
  const Step = ({ state, title, children }: { state: "good" | "bad" | ""; title: string; children: ReactNode }) => <div className="row"><span className={`mark ${state}`}><Icon n={state === "good" ? "check" : state === "bad" ? "warn" : "next"} /></span><div className="grow"><b>{title}</b><div className="dim small">{children}</div></div></div>;
  return <section aria-label="Setup checklist"><div className="split"><h2>Getting to {r.host}</h2><button className="btn" disabled={busy} onClick={again}>{busy ? <span className="spin" /> : <Icon n="refresh" />}Check again</button></div><div className="rows" style={{ marginTop: 8 }}>
    <Step state={r.sameNetwork === false ? "bad" : r.sameNetwork ? "good" : ""} title="Same network">{r.sameNetwork === false ? `This computer is at ${r.mine.join(", ") || "no network"}, which is another network. Connect both to the same Wi-Fi, and turn off a VPN.` : r.mine.length ? `This computer is at ${r.mine.join(", ")}.` : "This computer has no network."}</Step>
    <Step state={reached ? "good" : "bad"} title="The console answers">{reached ? "It is awake and on the network." : "No answer. Wake the console, turn on its Wi-Fi (airplane mode turns it off), and compare the address with the one the transfer app shows."}</Step>
    <Step state={open.length ? "good" : reached ? "bad" : ""} title="Something answers there">{open.length ? `${open.map((k) => LINK[k]).join(", ")} ${open.length === 1 ? "is" : "are"} ready.` : "Open nx2upload Companion on the console. If it is not installed yet, open OunceShell and press −."}</Step></div></section>;
}

// ---- the transfer in front ----
/** Seconds without a byte after which a transfer counts as stalled. */
const STALL = 15;
export const stalled = (j: Job, now: number): number => { const s = Math.floor((now - (j.movedAt ?? now)) / 1000); return j.state === "active" && !j.error && s >= STALL ? s : 0; };
export const spent = (j: Job, now: number): number => Math.round(((j.since ? now - j.since : 0) + (j.spent ?? 0)) / 1000);
/** The time, once a second, while something runs. */
export function useClock(on: boolean): number { const [t, set] = useState(Date.now); useEffect(() => { if (!on) return; set(Date.now()); const h = setInterval(() => set(Date.now()), 1000); return () => clearInterval(h); }, [on]); return t; }
export function Front({ s, open }: { s: AppState; open(): void }) {
  const j = s.jobs.find((x) => x.state === "active" || x.state === "verifying"), now = useClock(!!j);
  if (!j) return null;
  const todo = s.jobs.filter((x) => ["active", "verifying", "waiting"].includes(x.state)), left = todo.reduce((n, x) => n + x.size - x.done, 0), pct = j.size ? Math.floor((j.done / j.size) * 100) : 100, still = stalled(j, now);
  return <section><button className="front" onClick={open}><span className="pct num">{j.state === "verifying" ? "…" : `${pct}%`}</span><span className="grow"><b className="cut">{base(j.remote)}</b><span className="bar"><i style={{ width: `${pct}%` }} /></span><span className="dim small num">{j.state === "verifying" ? "Checking the copy" : still ? <span style={{ color: "var(--warn)" }}>Stalled: nothing has moved for {time(still)}. Is the console awake?</span> : `${size(j.done)} of ${size(j.size)}${j.rate ? `, ${size(j.rate)}/s` : ""}`}, {time(spent(j, now))} so far{!still && j.rate > 0 && `, about ${time(left / j.rate)} left${todo.length > 1 ? " for everything" : ""}`}</span></span></button>
    {todo.length > 1 && <p className="dim small" style={{ marginTop: 6 }}>Then {todo.filter((x) => x !== j).slice(0, 3).map((x) => base(x.remote)).join(", ")}{todo.length > 4 && ` and ${todo.length - 4} more`}</p>}</section>;
}

/** Keeps a fault in one page from taking the whole window down. */
export class Fence extends Component<{ children: ReactNode }, { e: Error | null }> {
  override state: { e: Error | null } = { e: null };
  static getDerivedStateFromError(e: Error): { e: Error } { return { e }; }
  override render(): ReactNode { return this.state.e ? <><div className="head"><h1>This page has a problem</h1><Refresh onClick={() => this.setState({ e: null })} /></div><div className="body"><Empty icon="warn"><p>{this.state.e.message}</p><p className="small">Transfers go on. Home has “Report a problem”.</p><button className="btn main-action" onClick={() => this.setState({ e: null })}>Open the page again</button></Empty></div></> : this.props.children; }
}
