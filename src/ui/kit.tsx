// What the pages share: calls to the app, formats, dialogs and small controls.
import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Api, AppState } from "../desktop/api.js";
import { LANG, tr, trState } from "./i18n.js";
import { Icon, IconName } from "./icons.js";

declare global {
  interface Window { nx2: { call(m: string, ...a: unknown[]): Promise<{ ok?: unknown; error?: string }>; onState(f: (s: AppState) => void): () => void; pathOf(f: File): string; language: string; platform: string }; /** Set while the window changes its language: takes the page in the old one away. */ nx2end?: () => void; /** The page that the new one opens with. */ nx2page?: string; nx2kept?: Map<string, unknown> }
}
export async function call<K extends keyof Api>(m: K, ...a: unknown[]): Promise<Awaited<ReturnType<Api[K]>>> {
  const r = await window.nx2.call(m, ...a);
  if (r.error !== undefined) throw new Error(tr(r.error));
  return trState(r.ok) as Awaited<ReturnType<Api[K]>>;
}

export const size = (n: number): string => { let i = 0; while (n >= 1000 && i < 4) { n /= 1000; i++; } return `${i ? n.toFixed(n < 10 ? 2 : 1) : n} ${["B", "KB", "MB", "GB", "TB"][i]}`; };
export const time = (s: number): string => (s < 60 ? `${Math.ceil(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
export const base = (p: string): string => p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);
export const join = (d: string, n: string): string => (d === "/" ? "/" : d + "/") + n;
/** A date for people: no seconds, the year only when it is another one. */
export const when = (ms: number): string => { const d = new Date(ms); return d.toLocaleString(LANG, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }); };
const kept = (window.nx2kept ??= new Map<string, unknown>()); // stays when the language changes
/** Chooses what a page shows the next time it opens. */
export const keep = (key: string, v: unknown): void => { kept.set(key, v); };
/** Reads it once. */
export const takeKept = (key: string): unknown => { const v = kept.get(key); kept.delete(key); return v; };
/** useState that is still there when the user comes back to the page. */
export function useKept<T>(key: string, start: T): [T, (v: T | ((was: T) => T)) => void] {
  const [v, set] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : start));
  return [v, useCallback((n) => set((was) => { const x = typeof n === "function" ? (n as (w: T) => T)(was) : n; kept.set(key, x); return x; }), [key])];
}
export const DIR = 2;
export const LINK = { nx2d: "Helper", sw2: "SW2Transfer", s2xfer: "s2xfer app", ftp: "FTP" };

// ---- dialogs and messages ----
export interface Ask { title: string; /** Instead of "Cancel". */ cancel?: string; body?: ReactNode; input?: string; secret?: boolean; actions: Array<{ label: string; value: string; style?: "main-action" | "danger" }> }
export interface Ui { ask(a: Ask): Promise<{ value: string; text: string } | null>; run<T>(f: () => Promise<T>, done?: string): Promise<T | undefined>; say(t: string, bad?: boolean, act?: { label: string; run(): void }): void }

const open: object[] = []; // dialogs, the top one last
export function Modal({ children, wide, top, onClose, label }: { children: ReactNode; wide?: boolean; top?: boolean; onClose(): void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    (ref.current?.querySelector<HTMLElement>("input,textarea") ?? ref.current?.querySelector<HTMLElement>("footer button"))?.focus();
    return () => before?.focus();
  }, []);
  // On the window: a click on text, or a button that turns itself off, takes the focus out of the dialog.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = {};
    open.push(me);
    const key = (e: KeyboardEvent): void => { if (e.key === "Escape" && !e.isComposing && open[open.length - 1] === me) { e.stopImmediatePropagation(); close.current(); } };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); open.splice(open.indexOf(me), 1); };
  }, []);
  return <div className={`shade ${top ? "top" : ""}`} onKeyDown={(e) => {
    if (e.key !== "Tab") return;
    const f = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled),input,textarea,select")];
    const to = e.shiftKey ? f[0] : f[f.length - 1];
    if (document.activeElement === to) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0])?.focus(); }
  }}><div ref={ref} className={`dialog ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={label}>{children}</div></div>;
}
export function AskDialog({ ask, end }: { ask: Ask; end(r: { value: string; text: string } | null): void }) {
  const [text, setText] = useState(ask.input ?? "");
  const submit = (e: FormEvent): void => { e.preventDefault(); end({ value: ask.actions[ask.actions.length - 1].value, text }); };
  return <Modal onClose={() => end(null)} label={ask.title}>
    <h1>{ask.title}</h1>{ask.body && <div className="sel">{ask.body}</div>}
    {ask.input !== undefined && <form onSubmit={submit} style={{ display: "grid" }}><input type={ask.secret ? "password" : "text"} aria-label={ask.title} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} /></form>}
    <footer><button className="btn" onClick={() => end(null)}>{ask.cancel ?? "Cancel"}</button>{ask.actions.map((a) => <button key={a.value} className={`btn ${a.style ?? ""}`} disabled={ask.input !== undefined && !text.trim()} onClick={() => end({ value: a.value, text })}>{a.label}</button>)}</footer>
  </Modal>;
}

/** Asks before a change to a guarded path. Resolves to null when the change must not happen. */
export async function clearance(ui: Ui, paths: string[], op: "write" | "remove"): Promise<boolean | null> {
  const v = await ui.run(() => call("check", paths, op));
  if (!v) return null;
  if (v.level === "ok") return false;
  if (v.level === "deny") { ui.say(v.reason, true); return null; }
  const r = await ui.ask({ title: "Change this folder?", body: <><p>{v.reason}</p><p className="dim small">{paths.slice(0, 4).join(", ")}{paths.length > 4 && ` and ${paths.length - 4} more`}</p></>, actions: [{ label: "Change it anyway", value: "y", style: "danger" }] });
  return r ? true : null;
}

export function Empty({ children, icon }: { children: ReactNode; icon?: IconName }) { return <div className="empty">{icon && <span className="big"><Icon n={icon} size={30} /></span>}{children}</div>; }
export function Busy({ children }: { children: ReactNode }) { return <div className="empty" role="status"><span className="spin" />{children}</div>; }
/** A button that shows only an icon. The label is its tooltip and its name for screen readers. */
export function IconBtn({ n, label, onClick, disabled, danger, keep }: { n: IconName; label: string; onClick(): void; disabled?: boolean; danger?: boolean; keep?: Record<string, unknown> }) {
  return <button className={`btn quiet only ${danger ? "danger" : ""}`} title={label} aria-label={label} disabled={disabled} onClick={onClick} {...keep}><Icon n={n} /></button>;
}
export const Refresh = ({ onClick, disabled }: { onClick(): void; disabled?: boolean }) => <IconBtn n="refresh" label="Refresh" onClick={onClick} disabled={disabled} keep={{ "data-refresh": true }} />;
export function Search({ value, set, label, width }: { value: string; set(v: string): void; label: string; width?: number }) {
  return <div className="search" style={{ flex: width ? undefined : 1, width }}><Icon n="search" /><input type="text" data-search placeholder={label} aria-label={label} value={value} onChange={(e) => set(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && value) { e.stopPropagation(); set(""); } }} spellCheck={false} />{value && <button className="link" aria-label="Clear" onClick={() => set("")}><Icon n="close" size={13} /></button>}</div>;
}
export function Tabs<K extends string>({ tab, set, list }: { tab: K; set(k: K): void; list: ReadonlyArray<readonly [K, ReactNode]> }) {
  return <div className="tabs" role="group">{list.map(([k, t]) => <button key={k} aria-pressed={tab === k} onClick={() => set(k)}>{t}</button>)}</div>;
}
/** What is dragged comes from the card. The page may read this type while the drag goes on, but not what it holds. */
export const FROM_CARD = "application/x-nx2-card";
/** Takes dropped files. Moving over the parts inside does not count as leaving. A part with data-into takes them itself. */
export function Drop({ children, hint, onFiles, bare }: { children: ReactNode; hint: string; onFiles(l: string[]): void; /** What is inside scrolls by itself. */ bare?: boolean }) {
  const [over, setOver] = useState(false);
  return <div className={`body ${bare ? "bare" : ""}`} onDragOver={(e) => { const own = (e.target as Element).closest("[data-into]") || e.dataTransfer.types.includes(FROM_CARD); if (!own) e.preventDefault(); setOver(!own); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); if ((e.target as Element).closest("[data-into]")) return; const own = e.dataTransfer.getData("application/x-nx2"); if (own) { const d = JSON.parse(own) as { from: string; paths: string[] }; if (d.from === "computer") onFiles(d.paths); return; } onFiles([...e.dataTransfer.files].map((f) => window.nx2.pathOf(f)).filter(Boolean)); }}>
    {children}{over && <div className="dropping"><Icon n="upload" size={28} /><b>{hint}</b></div>}</div>;
}
export const MOD = /mac|darwin/i.test(window.nx2.platform) ? "⌘" : "Ctrl+";
/** Installs a tool that a page needs, from the Store. */
export function ToolInstall({ s, ui, k, name }: { s: AppState; ui: Ui; k: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const i = s.installs[k], going = busy || (!!i && i.phase !== "failed");
  const go = async (): Promise<void> => { setBusy(true); await ui.run(async () => { await call("store"); await call("storeInstall", k, false); }); setBusy(false); };
  return <>{i?.error && <span className="small" style={{ color: "var(--bad)" }}>{i.error}</span>}<button className="btn main-action" disabled={going} onClick={() => void go()}>{going ? <span className="spin" /> : <Icon n="download" />}{going ? "Installing…" : `Install ${name}`}</button></>;
}
/** List or grid. The Store and Apps share the choice; Games has its own. */
export type View = "list" | "grid";
/** Grid or list: one choice for all pages that offer both. */
export const useView = (): [View, (v: View) => void] => { const [v, set] = useKept<View>("view", localStorage.getItem("view") === "list" ? "list" : "grid"); return [v, (n) => { localStorage.setItem("view", n); set(n); }]; };
export function ViewToggle({ view, set }: { view: View; set(v: View): void }) {
  return <div className="tabs views" role="group" aria-label="View">{(["list", "grid"] as const).map((v) => <button key={v} aria-label={v === "list" ? "List view" : "Grid view"} title={v === "list" ? "List view" : "Grid view"} aria-pressed={view === v} onClick={() => set(v)}><Icon n={v === "list" ? "list" : "library"} /></button>)}</div>;
}
