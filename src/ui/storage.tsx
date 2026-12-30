// Page: Storage. What fills the SD card, as rings and as a list: a click goes into a folder.
import { useEffect, useRef, useState } from "react";
import type { AppState } from "../desktop/api.js";
import type { Node, Usage } from "../core/usage.js";
import { fileIcon, Icon } from "./icons.js";
import { Busy, call, clearance, Empty, IconBtn, Refresh, size, Ui, useKept } from "./kit.js";
import { Fact } from "./more.js";
import { TrashDialog } from "./extra.js";

const COLORS = 7, RINGS = 4, R0 = 62, RING = 34, MID = 200;
const tone = (i: number): string => (i < COLORS ? `var(--s${i + 1})` : "var(--off)");
const share = (n: number, of: number): string => { const p = of ? (n / of) * 100 : 0; return p >= 10 ? `${Math.round(p)}%` : p >= 0.1 ? `${p.toFixed(1)}%` : "<0.1%"; };
interface Arc { path: string[]; node: Node; color: string; d: string; ring: number }
/** A part of a ring, from a to b (0 to 1, clockwise from the top). */
function part(a: number, b: number, r0: number, r1: number): string {
  const gap = 1 / r1 / Math.PI / 2, x = Math.min(b - a, 0.99999), full = x > 0.999, s = full ? a : a + gap, e = full ? a + x : Math.max(a + gap + 0.0002, a + x - gap);
  const p = (t: number, r: number): string => `${(MID + r * Math.sin(t * 2 * Math.PI)).toFixed(2)} ${(MID - r * Math.cos(t * 2 * Math.PI)).toFixed(2)}`, big = e - s > 0.5 ? 1 : 0;
  return ["M", p(s, r1), "A", r1, r1, 0, big, 1, p(e, r1), "L", p(e, r0), "A", r0, r0, 0, big, 0, p(s, r0), "Z"].join(" ");
}
function arcs(top: Node, at: string[]): Arc[] {
  const out: Arc[] = [];
  const walk = (n: Node, path: string[], a: number, w: number, ring: number, color: string | null): void => {
    let x = a;
    (n.c ?? []).forEach((c, i) => {
      const k = n.s ? (c.s / n.s) * w : 0, own = color ?? tone(i), p = [...path, c.n];
      if (k > 0.003) { out.push({ path: p, node: c, color: own, ring, d: part(x, x + k, R0 + ring * RING + 1, R0 + (ring + 1) * RING - 1) }); if (c.c && ring + 1 < RINGS) walk(c, p, x, k, ring + 1, own); }
      x += k;
    });
  };
  walk(top, at, 0, 1, 0, null);
  return out;
}
const find = (n: Node, path: string[]): Node | null => { let x: Node | undefined = n; for (const p of path) x = x?.c?.find((c) => c.n === p); return x ?? null; };
/** The same tree without one thing in it. */
const without = (n: Node, [p, ...rest]: string[], gone: Node): Node => ({ ...n, s: n.s - gone.s, k: n.k - gone.k, c: rest.length ? n.c?.map((c) => (c.n === p ? without(c, rest, gone) : c)) : n.c?.filter((c) => c.n !== p) });

export function StoragePage({ s, ui, show }: { s: AppState; ui: Ui; show(path: string): void }) {
  const st = s.status!, [use, setUse] = useKept<Usage | null>(`home.${st.host}.use`, null);
  const [at, setAt] = useState<string[]>([]);
  const [over, setOver] = useState<string | null>(null);
  const [same, setSame] = useState<string[][] | null>(null);
  const [trash, setTrash] = useState(false);
  const [looking, setLooking] = useState(false);
  const busy = !!s.task || s.jobs.some((j) => ["active", "verifying", "waiting"].includes(j.state)), paused = s.jobs.filter((j) => j.state === "paused").length;
  const look = async (): Promise<void> => { setLooking(true); setSame(null); const u = await ui.run(() => call("usage")); setLooking(false); if (u) { setUse(u); setAt((p) => (find(u.tree, p) ? p : [])); } };
  const wipe = async (paths: string[], title: string, body: string): Promise<void> => {
    if (!(await ui.ask({ title, body: <><p>{body}</p><p>This frees the space at once, so it does not go to the trash. It cannot be undone.</p><p className="dim small">{paths.slice(0, 6).join(", ")}{paths.length > 6 && ` and ${paths.length - 6} more`}</p></>, actions: [{ label: "Delete", value: "y", style: "danger" }] }))) return;
    if ((await ui.run(async () => { await call("remove", paths, false); return true; }, "Deleted")) && use) { const gone = new Set(paths), stay = <T extends { path: string }>(l: T[]): T[] => l.filter((x) => !gone.has(x.path)); setUse({ ...use, leftovers: stay(use.leftovers), large: stay(use.large), twins: use.twins.map(stay).filter((g) => g.length > 1) }); setSame((x) => x?.map((g) => g.filter((p) => !gone.has(p))).filter((g) => g.length > 1) ?? null); }
  };
  // Each time the page opens: what was found before is shown meanwhile. A running transfer comes first.
  const looked = useRef(false);
  useEffect(() => { if (!busy && !looked.current) { looked.current = true; void look(); } });
  const here = use ? find(use.tree, at) ?? use.tree : null, path = (p: string[]): string => `/${p.join("/")}`;
  const drop = async (p: string[], n: Node): Promise<void> => {
    const full = path(p), ok = await clearance(ui, [full], "remove");
    if (ok === null) return;
    if (!(await ui.ask({ title: `Move ${n.n} to the trash?`, body: `${size(n.s)} at ${full}. The space is free once you empty the trash. Until then you can put it back.`, actions: [{ label: "Move to trash", value: "y", style: "danger" }] }))) return;
    if (await ui.run(async () => { await call("trash", [full], ok); return true; }, `${n.n} moved to the trash`)) setUse((u) => u && { ...u, tree: without(u.tree, p, n), trash: u.trash + n.s, large: u.large.filter((f) => f.path !== full && !f.path.startsWith(`${full}/`)) });
  };
  const into = (p: string[], n: Node): void => { if (n.c) { setAt(p); setOver(null); } else show(path(p)); };
  const lit = here && over ? arcs(here, at).find((a) => path(a.path) === over) : undefined, used = st.totalBytes && st.freeBytes !== null ? st.totalBytes - st.freeBytes : null;
  return <><div className="head"><h1>Storage</h1>{use && <button className="btn" onClick={() => setTrash(true)}><Icon n="trash" />Trash</button>}<Refresh onClick={() => void look()} disabled={busy || looking} /></div><div className="body"><div className="stack">
    {st.freeBytes !== null && <section>{st.totalBytes && used !== null ? <><div className="split"><b>{`${size(st.freeBytes)} free of ${size(st.totalBytes)}`}</b><span className="dim small num">{`${share(used, st.totalBytes)} used`}</span></div><div className={`bar tall ${st.freeBytes / st.totalBytes < 0.05 ? "full" : ""}`}><i style={{ width: `${(used / st.totalBytes) * 100}%` }} /></div></> : <b>{`${size(st.freeBytes)} free`}</b>}</section>}
    {looking && !use ? <Busy>Looking through the card…</Busy> : !use || !here ? <Empty icon="storage"><p>See which folders and files take the most space. Nothing is deleted by looking.</p><button className="btn main-action" disabled={busy} onClick={() => void look()}>Look through the card</button></Empty> : <>
      <section><h2>What fills the card</h2>
        <p className="dim small">{use.files} files, {size(use.bytes)}.{use.skipped.length > 0 && ` Not counted: ${use.skipped.join(", ")}, which belongs to the console.`}{use.unread > 0 && ` ${use.unread} folders could not be read.`}</p>
        <nav className="crumbs plainly" aria-label="Folder"><button className="link" disabled={!at.length} onClick={() => setAt([])}>SD card</button>{at.map((p, i) => <span key={i}><span className="dim"> / </span><button className="link" disabled={i === at.length - 1} onClick={() => setAt(at.slice(0, i + 1))}>{p}</button></span>)}</nav>
        <div className="fills">
          <svg className="rings" viewBox={`0 0 ${MID * 2} ${MID * 2}`} role="img" aria-label="The list beside it says the same" onMouseLeave={() => setOver(null)}>
            {arcs(here, at).map((a) => { const p = path(a.path); return <path key={p} d={a.d} fill={a.color} opacity={(over && !(p === over || p.startsWith(`${over}/`)) ? 0.35 : 1) * (1 - a.ring * 0.17)} onMouseEnter={() => setOver(p)} onClick={() => into(a.path, a.node)}><title>{`${p}, ${size(a.node.s)}`}</title></path>; })}
            <circle cx={MID} cy={MID} r={R0 - 3} fill="transparent" className={at.length ? "up" : ""} onClick={() => setAt(at.slice(0, -1))} />
            <text x={MID} y={MID - 4} className="big">{size((lit?.node ?? here).s)}</text><text x={MID} y={MID + 15} className="sub">{lit ? share(lit.node.s, here.s) : at.length ? "Go back" : `${here.k} files`}</text>
          </svg>
          <div className="rows">{(here.c ?? []).map((c, i) => { const p = [...at, c.n], f = path(p); return <div className={`row fill ${over === f || over?.startsWith(`${f}/`) ? "lit" : ""}`} key={c.n} onMouseEnter={() => setOver(f)} onMouseLeave={() => setOver(null)}>
            <i className="dot" style={{ background: tone(i) }} /><button className="grow into" title={c.c ? "Open this folder here" : "Show in Files"} onClick={() => into(p, c)}><span className="split"><span className="cut"><Icon n={c.c ? "files" : fileIcon(c.n)} size={14} /> {c.n}</span><span className="num small">{size(c.s)}</span></span><span className="bar"><i style={{ width: `${here.s ? (c.s / here.s) * 100 : 0}%`, background: tone(i) }} /></span></button>
            <IconBtn n="external" label={`Show ${c.n} in Files`} onClick={() => show(f)} /><IconBtn n="trash" label={`Move ${c.n} to the trash`} danger disabled={busy} onClick={() => void drop(p, c)} /></div>; })}
            {here.rest && <div className="row small dim"><span className="grow">{`${here.rest.k} smaller ones`}</span><span className="num">{size(here.rest.s)}</span></div>}{!here.c?.length && <p className="dim small pad">This folder is empty.</p>}</div>
        </div></section>
      <section>{use.trash > 0 && <div className="rows"><Fact tone="" n="trash" title={`${size(use.trash)} in the trash`} action={<button className="btn" onClick={() => setTrash(true)}>Open the trash</button>}>Emptying it frees this space.</Fact></div>}
        {use.leftovers.length > 0 && <><h2>Leftovers</h2><div className="rows"><Fact tone="warn" n="trash" title={`${use.leftovers.length} unfinished ${use.leftovers.length === 1 ? "file" : "files"}, ${size(use.leftovers.reduce((n, f) => n + f.size, 0))}`} action={<button className="btn danger" disabled={busy || paused > 0 || use.leftovers.every((f) => f.path.toLowerCase().startsWith("/kaihen"))} onClick={() => void wipe(use.leftovers.filter((f) => !f.path.toLowerCase().startsWith("/kaihen")).map((f) => f.path), "Delete these leftovers?", "They are parts of transfers that did not end. Leftovers in the kaihen folder stay, because an unfinished change may need them.")}>Delete</button>}>{paused > 0 ? "Paused transfers may continue them. Finish or remove those first." : "Parts of transfers that did not end."}</Fact></div></>}
        {use.twins.length > 0 && <><div className="split"><h2>Perhaps there twice</h2>{!same && <button className="btn" disabled={busy} onClick={async () => { const out: string[][] = []; for (const g of use.twins) { const r = await ui.run(() => call("sameContent", g.map((x) => x.path))); if (!r) return; out.push(...r); } setSame(out); }}>Compare the content</button>}</div>
          {same ? same.length ? <div className="rows">{same.map((g) => <div className="row" key={g[0]}><div className="grow small">{g.map((p) => <div className="split" key={p}><span className="cut sel">{p}</span><IconBtn n="trash" label={`Delete ${p}`} danger disabled={busy} onClick={() => void wipe([p], "Delete this copy?", `The same file stays at ${g.filter((x) => x !== p).join(", ")}. Programs that look for it in the deleted place will not find it.`)} /></div>)}</div></div>)}</div> : <p className="dim small">Same size, different content. Nothing is there twice.</p>
            : <div className="rows">{use.twins.map((g) => <div className="row small" key={g[0].path}><span className="num dim">{size(g[0].size)}</span><div className="grow">{g.map((x) => <div className="cut" key={x.path}>{x.path}</div>)}</div></div>)}</div>}</>}
        <h2>Largest files</h2><div className="rows">{use.large.slice(0, 10).filter((f, i) => i < 3 || f.size > 1e6).map((f) => <div className="row small" key={f.path}><span className="grow cut">{f.path}</span><span className="num dim">{size(f.size)}</span></div>)}</div></section></>}
  </div></div>
  {trash && <TrashDialog ui={ui} close={() => setTrash(false)} changed={() => { void call("trashList").then((l) => { if (!l.length) setUse((u) => u && { ...u, trash: 0 }); }).catch(() => {}); }} />}</>;
}
