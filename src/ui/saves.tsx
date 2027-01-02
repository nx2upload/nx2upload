// Pages: Saves. And the dialog that moves files to another folder.
import { useCallback, useEffect, useState } from "react";
import type { FlowSave, GameSave, SaveBackup, SwapSave } from "../core/saves.js";
import type { AppState } from "../desktop/api.js";
import { Icon } from "./icons.js";
import { Busy, call, Empty, IconBtn, Modal, Refresh, size, Ui, useView, when } from "./kit.js";
import { Head, Item, Shelf, ShelfBar, sorted, useOrder } from "./shelf.js";

type Lists = { home: GameSave[]; card: FlowSave[]; swap: SwapSave[] };
type AnySave = GameSave | FlowSave | SwapSave;
const isSwap = (x: AnySave): x is SwapSave => "origin" in x && x.origin === "SeedSwap";
const isCard = (x: AnySave): x is FlowSave => "path" in x && !isSwap(x);
interface Game { app: string; title: string; icon: string | null; home: GameSave[]; card: FlowSave[]; swap: SwapSave[]; backups: SaveBackup[]; saved: number; bytes: number }
const HEADS: Head[] = [{ label: "Origin", by: "origin" }, { label: "Saves", by: "count", down: true }, { label: "Last saved", by: "saved", down: true }, { label: "Size", by: "size", down: true, num: true }, { label: "Last backup", by: "backup", down: true }];
const who = (g: GameSave): string => (g.type === 3 ? "All users" : g.user || "Unknown user");
const slot = (c: FlowSave): string => c.user || (c.origin === "BreRun" ? `Slot ${c.path.slice(-1)}` : "Unknown user");
const at = (s: number | undefined): string => (s ? when(s * 1000) : "");
/** A restore would take away progress: the console's save is from after the other one. A minute apart is the same, as two clocks differ. */
export function Newer({ saved, than, backup = true }: { saved: number | null | undefined; than: number | undefined; backup?: boolean }) {
  if (!saved || !than || saved * 1000 <= than + 60_000) return null;
  return <div className="note" role="alert"><b>The save on the console is newer.</b> {backup ? `It was last saved ${when(saved * 1000)}, after this backup was made. Progress since then is replaced.` : `It was last saved ${when(saved * 1000)}, the one on the SD card ${when(than)}.`}</div>;
}
function byGame({ home, card, swap }: Lists): Game[] {
  const out = new Map<string, Game>();
  for (const s of [...home, ...card, ...swap]) {
    const id = isSwap(s) ? `seedswap:${s.app.toLowerCase()}` : s.app.toLowerCase();
    let g = out.get(id);
    if (!g) out.set(id, (g = { app: id, title: s.title, icon: s.icon, home: [], card: [], swap: [], backups: s.backups, saved: 0, bytes: 0 }));
    if (isSwap(s)) g.swap.push(s); else if (isCard(s)) g.card.push(s); else g.home.push(s);
    g.saved = Math.max(g.saved, "saved" in s ? s.saved ?? 0 : 0);
    g.bytes += s.bytes;
  }
  return [...out.values()];
}
export function SavesPage({ s, ui }: { s: AppState; ui: Ui }) {
  const [list, setList] = useState<Lists | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [game, setGame] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [swapOpen, setSwapOpen] = useState<SwapSave | null>(null);
  const [q, setQ] = useState("");
  const [order, setOrder] = useOrder("games-saves", "saved", false);
  const [view, setView] = useView();
  const load = useCallback(async () => { const x = await ui.run(() => call("gameSaves")); setList((o) => (x === undefined ? o ?? null : x)); }, [ui]);
  useEffect(() => { if (!s.helperRestarting) void load(); }, [load, s.helperRestarting, s.helperTick]);
  const work = async (what: string, f: () => Promise<unknown>, done: string): Promise<void> => { setBusy(what); try { await ui.run(f, done); } finally { setBusy(null); } void load(); };
  const one = (g: AnySave): Promise<unknown> => (isSwap(g) ? call("swapSaveBackup", g.path) : isCard(g) ? call("cardSaveBackup", g.path) : call("saveBackup", g.id));
  const backup = (g: AnySave): Promise<void> => work(`Backing up ${g.title}`, () => one(g), `${g.title} is backed up`);
  const many = async (l: AnySave[]): Promise<void> => {
    let good = 0; const bad: string[] = [];
    for (const [i, g] of l.entries()) { setBusy(`Backing up ${i + 1} of ${l.length}: ${g.title}`); try { await one(g); good++; } catch (e) { bad.push(`${g.title}: ${(e as Error).message}`); } }
    setBusy(null);
    if (bad.length) await ui.ask({ title: `${good} of ${good + bad.length} saves are backed up`, body: <ul className="steps">{bad.map((b, i) => <li key={i}>{b}</li>)}</ul>, actions: [{ label: "OK", value: "y" }] }); else ui.say(good === 1 ? "The save is backed up" : `${good} saves are backed up`);
    void load();
  };
  const restore = async (g: GameSave, file: string, name: string, made?: number): Promise<void> => {
    if (!(await ui.ask({ title: `Replace the save of ${g.title}?`, body: <><Newer saved={g.empty ? 0 : g.saved} than={made} /><p>{g.user ? `${g.user}'s save` : "The shared save"} on the console is replaced with {name}. Close the game first.</p><p className="dim small">The present save is copied first. Undo restore brings it back.</p></>, actions: [{ label: "Replace the save", value: "y", style: "danger" }] }))) return;
    await work(`Restoring ${g.title}`, () => call("saveRestore", g.id, file), "The save was restored");
  };
  const restoreSwapSave = async (s: SwapSave, file: string, name: string): Promise<void> => {
    if (!(await ui.ask({ title: `Replace the save of ${s.title}?`, body: <><p>This game's save is replaced with {name}. Close the game in SeedSwap first.</p><p className="dim small">It is not backed up first, so back it up now if you want to keep it.</p></>, actions: [{ label: "Replace the save", value: "y", style: "danger" }] }))) return;
    await work(`Restoring ${s.title}`, () => call("swapSaveRestore", s.path, file), "The save was restored");
  };
  const undo = async (g: GameSave): Promise<void> => { if (await ui.ask({ title: `Undo the last change to ${g.title}?`, body: "The save becomes what it was before the last restore, copy or delete. Progress made since then is lost.", actions: [{ label: "Undo restore", value: "y", style: "danger" }] })) await work(`Restoring ${g.title}`, () => call("saveUndo", g.id), "The earlier save is back"); };
  const drop = async (g: GameSave | FlowSave): Promise<void> => {
    const card = "path" in g;
    if (!(await ui.ask({ title: `Delete this save of ${g.title}?`, body: card ? <p>It moves to the folder save-backups of this game on the SD card, and leaves this list.</p> : <><p>{who(g)}: the game starts from the beginning afterwards. Close the game first.</p><p className="dim small">It is backed up on this computer first. Undo restore brings it back too.</p></>, actions: [{ label: "Delete", value: "y", style: "danger" }] }))) return;
    await work(`Deleting a save of ${g.title}`, () => (card ? call("cardSaveDelete", g.path) : call("saveDelete", g.id)), "The save was deleted");
  };
  const home = async (c: FlowSave, to: GameSave[]): Promise<void> => {
    if (!to.length) { await ui.ask({ title: "HOME has no save of this game", body: "Start the game once from the HOME Menu, so that the console makes one. Then copy yours.", actions: [{ label: "OK", value: "y" }] }); return; }
    const r = await ui.ask({ title: "Copy it to HOME?", body: <>{to.length === 1 && <Newer backup={false} saved={to[0].empty ? 0 : to[0].saved} than={c.saved * 1000} />}<p>It replaces the console's own save of {to.length === 1 ? who(to[0]) : "the user you choose"}. Close the game first.</p><p className="dim small">The present one is copied first. Undo restore brings it back.</p></>, actions: to.map((g) => ({ label: to.length === 1 ? "Replace the save" : who(g), value: g.id, style: "danger" as const })) });
    if (r) await work(`Copying the save of ${c.title} to HOME`, () => call("cardSaveHome", c.path, r.value), "The save is on HOME now");
  };
  const last = (g: Game): number => g.backups[0]?.created ?? 0, games = byGame(list ?? { home: [], card: [], swap: [] }), count = (g: Game): number => g.home.length + g.card.length + g.swap.length;
  const from1 = (g: Game): string => [g.home.length && "HOME", ...["nx2-flow", "BreRun"].map((o) => g.card.some((c) => c.origin === o) && o), g.swap.length && "SeedSwap"].filter(Boolean).join(", ");
  const shown = sorted(games.filter((g) => `${g.title} ${[...g.home, ...g.card, ...g.swap].map((x) => x.user).join(" ")}`.toLowerCase().includes(q.toLowerCase())), order, (g, by) => (by === "count" ? count(g) : by === "origin" ? from1(g) : by === "size" ? g.bytes : by === "saved" ? g.saved || null : by === "backup" ? last(g) || null : g.title), (a, b) => a.title.localeCompare(b.title) || a.app.localeCompare(b.app));
  const all: AnySave[] = [...(list?.home ?? []), ...(list?.card ?? []), ...(list?.swap ?? [])], never = shown.filter((g) => !g.backups.length).length, from = (list?.home ?? []).find((g) => g.id === open), it = games.find((g) => g.app === game);
  // the last played first, as in nx2upload Companion before a game starts
  const rows: AnySave[] = it ? [...it.home, ...it.card, ...it.swap].sort((a, b) => (("saved" in b ? b.saved ?? 0 : 0) - ("saved" in a ? a.saved ?? 0 : 0))) : [];
  return <><div className="head"><h1>Saves</h1><button className="btn" onClick={() => void ui.run(() => call("open", "saves"))}><Icon n="external" />Open folder</button><button className="btn main-action" disabled={!all.length || !!busy} onClick={() => void many(all)}><Icon n="backups" />Back up all</button><Refresh onClick={() => void load()} /></div>
    <div className="body">
      <ShelfBar what="Search saves" q={q} setQ={setQ} view={view} setView={setView} sorts={[{ label: "Name", by: "name" }, ...HEADS]} order={order} setOrder={setOrder} note={!!list && shown.length > 0 && <p className="dim small sum">{shown.length} {shown.length === 1 ? "game" : "games"}, {size(shown.reduce((n, g) => n + g.bytes, 0))}{never > 0 && `, ${never} never backed up`}</p>} />
      {busy && <div className="note" role="status">{busy}…</div>}
      {list === undefined ? <Busy>Asking the console for its saves…</Busy> : list === null ? <Empty icon="saves"><p>Saves need the current nx2upload helper. Install or update it on the Home page, then restart it.</p></Empty> : !shown.length ? <Empty icon="saves"><p>{q ? "No save matches." : "The console has no game saves yet."}</p></Empty> : <>
        <Shelf view={view} first="Game" heads={HEADS} order={order} setOrder={setOrder}>{shown.map((g) => <Item key={g.app} art={<div className="icon" aria-hidden="true">{g.icon ? <img src={g.icon} alt="" /> : g.title.slice(0, 1)}</div>} title={g.title} open={() => setGame(g.app)}
          notes={g.home.some((x) => x.broken) && <p className="small" style={{ color: "var(--bad)" }}>A restore was cut off. Open the game and choose Undo restore before you play.</p>}
          cells={[from1(g), count(g), at(g.saved), size(g.bytes), g.backups.length ? when(last(g)) : <span className="dim">Never</span>]} facts={[from1(g), `${count(g)} ${count(g) === 1 ? "save" : "saves"}, ${size(g.bytes)}`, g.saved ? `Last saved ${at(g.saved)}` : null, g.backups.length ? `Backed up ${when(last(g))}` : "Never backed up"]}
          actions={<><button className="btn" disabled={!!busy} onClick={() => void many([...g.home, ...g.card, ...g.swap])}>Back up</button><button className="btn" onClick={() => setGame(g.app)}>Open</button></>} />)}</Shelf></>}
    </div>
    {it && !from && <Modal wide label={`Saves of ${it.title}`} onClose={() => setGame(null)}><div><h1>{it.title}</h1><p className="dim">{rows.length === 1 ? "One save." : `${rows.length} saves. The one saved last comes first.`}</p></div>
      {busy && <div className="note" role="status">{busy}…</div>}
      <div className="tablewrap scrolls" tabIndex={0}><table className="shelf saves"><thead><tr><th>User</th><th>Origin</th><th>Created</th><th>Last saved</th><th aria-label="Actions" /></tr></thead><tbody>{rows.map((x, n) => <tr key={isSwap(x) || isCard(x) ? x.path : x.id}>
        <td><b className="name">{isSwap(x) ? (x.user || "Unknown user") : isCard(x) ? slot(x) : who(x)}</b>{isSwap(x) ? <div className="dim small">{size(x.bytes)}</div> : isCard(x) ? (x.used ? <div className="small last">{`${size(x.bytes)}, last played`}</div> : <div className="dim small">{size(x.bytes)}</div>) : x.empty ? <div className="dim small">Nothing saved yet</div> : !n && rows.length > 1 && x.saved ? <div className="small last">{`${size(x.bytes)}, newest`}</div> : <div className="dim small">{size(x.bytes)}</div>}{!isSwap(x) && !isCard(x) && x.broken && <div className="small" style={{ color: "var(--bad)" }}>A restore was cut off. Choose Undo restore before you play.</div>}{!isSwap(x) && !isCard(x) && x.undo && <button className="link small" disabled={!!busy} onClick={() => void undo(x)}>Undo restore</button>}</td>
        <td>{isSwap(x) ? "SeedSwap" : isCard(x) ? x.origin : "HOME"}</td><td>{(isCard(x) && at(x.made)) || <span className="dim">–</span>}</td><td>{(!isSwap(x) && at(x.saved)) || <span className="dim">–</span>}</td>
        <td className="end"><div className="three"><button className="btn" disabled={!!busy} onClick={() => void backup(x)}>Back up</button>
          {isSwap(x) ? <button className="btn" disabled={!!busy} onClick={() => setSwapOpen(x)}>Restore</button> : isCard(x) ? <button className="btn" disabled={!!busy || it.home.some((h) => h.fixed)} onClick={() => void home(x, it.home)}>To HOME</button> : <button className="btn" disabled={!!busy || x.fixed} title={x.fixed ? "This save starts kaiHEN, so nx2upload only backs it up" : undefined} onClick={() => setOpen(x.id)}>Restore</button>}
          {!isSwap(x) && !(isCard(x) && x.origin === "BreRun") && <button className="btn" disabled={!!busy || (!isCard(x) && x.fixed)} onClick={() => void drop(x)}>Delete</button>}</div></td></tr>)}</tbody></table></div>
      <footer><button className="btn" onClick={() => setGame(null)}>Close</button></footer></Modal>}
    {from && <Modal wide label="Restore a save" onClose={() => setOpen(null)}><h1>Restore {from.title}</h1><p className="dim">Choose what replaces {from.type === 3 ? "the save that all users share" : `${from.user || "this user"}'s save`}. You are asked once more before anything changes.</p>
      {from.backups.length > 0 && <div className="rows" style={{ maxHeight: "50vh", overflow: "auto" }}>{from.backups.map((b: SaveBackup) => <div className="row" key={b.file}><div className="grow"><b>{when(b.created)}</b><p className="dim small cut" title={b.name}>{b.name}, {size(b.bytes)}</p></div><button className="btn" onClick={() => { setOpen(null); void restore(from, b.file, `the backup from ${when(b.created)}`, b.created); }}>Restore</button></div>)}</div>}
      <p className="dim small">{from.backups.length ? "" : "There is no backup of it yet. "}A ZIP with the files of the save works too, also from another console.</p>
      <footer><button className="btn" onClick={() => setOpen(null)}>Cancel</button><button className="btn" onClick={async () => { const g = from, [f] = (await ui.run(() => call("pick", "files"))) ?? []; if (f) { setOpen(null); await restore(g, f, f.split(/[\\/]/).pop()!); } }}>Choose a file</button></footer></Modal>}
    {swapOpen && <Modal wide label="Restore a save" onClose={() => setSwapOpen(null)}><h1>Restore {swapOpen.title}</h1><p className="dim">Choose a backup to put back. You are asked once more before anything changes.</p>
      {swapOpen.backups.length > 0 && <div className="rows" style={{ maxHeight: "50vh", overflow: "auto" }}>{swapOpen.backups.map((b: SaveBackup) => <div className="row" key={b.file}><div className="grow"><b>{when(b.created)}</b><p className="dim small cut" title={b.name}>{b.name}, {size(b.bytes)}</p></div><button className="btn" onClick={() => { const sv = swapOpen; setSwapOpen(null); void restoreSwapSave(sv, b.file, `the backup from ${when(b.created)}`); }}>Restore</button></div>)}</div>}
      <p className="dim small">{swapOpen.backups.length ? "" : "There is no backup of it yet. "}A ZIP with the files of the save works too, also from another console.</p>
      <footer><button className="btn" onClick={() => setSwapOpen(null)}>Cancel</button><button className="btn" onClick={async () => { const sv = swapOpen, [f] = (await ui.run(() => call("pick", "files"))) ?? []; if (f) { setSwapOpen(null); await restoreSwapSave(sv, f, f.split(/[\\/]/).pop()!); } }}>Choose a file</button></footer></Modal>}</>;
}

/** Chooses a folder on the card. */
export function MoveDialog({ ui, from, count, end }: { ui: Ui; from: string; count: string; end(to: string | null): void }) {
  const [dir, setDir] = useState(from);
  const [list, setList] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    setList(null);
    call("list", dir).then((l) => { if (live) setList(l.filter((e) => e.type === 2).map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))); }, (e: Error) => { if (live) { setList([]); ui.say(e.message, true); } });
    return () => { live = false; };
  }, [dir, ui]);
  const at = (n: string): string => (dir === "/" ? `/${n}` : `${dir}/${n}`);
  const make = async (): Promise<void> => { const r = await ui.ask({ title: "New folder", input: "", actions: [{ label: "Create", value: "y", style: "main-action" }] }); if (!r) return; const p = await ui.run(() => call("joinPath", dir, r.text.trim())); if (p && (await ui.run(async () => { await call("mkdir", p); return true; }))) setDir(p); };
  return <Modal wide label="Move to" onClose={() => end(null)}><h1>Move {count} to</h1>
    <div className="row"><IconBtn n="up" label="Parent folder" disabled={dir === "/"} onClick={() => setDir(dir.slice(0, dir.lastIndexOf("/")) || "/")} /><b className="grow cut sel">{dir === "/" ? "SD card" : dir}</b><button className="btn" onClick={() => void make()}>New folder</button></div>
    <div className="rows tall">{!list ? <Busy>Reading…</Busy> : list.length ? list.map((n) => <button className="row pickrow" key={n} onClick={() => setDir(at(n))}><Icon n="files" /><span className="cut">{n}</span></button>) : <p className="dim small pad">No folders in here.</p>}</div>
    <footer><button className="btn" onClick={() => end(null)}>Cancel</button><button className="btn main-action" disabled={dir === from} onClick={() => end(dir)}>Move here</button></footer></Modal>;
}
