// Pages: Saves. And the dialog that moves files to another folder.
import { useCallback, useEffect, useState } from "react";
import type { GameSave, SaveBackup } from "../core/saves.js";
import type { AppState } from "../desktop/api.js";
import { Icon } from "./icons.js";
import { Busy, call, Empty, IconBtn, Modal, Refresh, size, Ui, useView, when } from "./kit.js";
import { Head, Item, Shelf, ShelfBar, sorted, useOrder } from "./shelf.js";

const HEADS: Head[] = [{ label: "User", by: "user" }, { label: "Size", by: "size", down: true, num: true }, { label: "Last backup", by: "backup" }];
export function SavesPage({ s, ui }: { s: AppState; ui: Ui }) {
  const [list, setList] = useState<GameSave[] | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [order, setOrder] = useOrder("saves", "name");
  const [view, setView] = useView();
  const load = useCallback(async () => { const x = await ui.run(() => call("gameSaves")); setList((o) => (x === undefined ? o ?? null : x)); }, [ui]);
  useEffect(() => { if (!s.helperRestarting) void load(); }, [load, s.helperRestarting, s.helperTick]);
  const work = async (what: string, f: () => Promise<unknown>, done: string): Promise<void> => { setBusy(what); try { await ui.run(f, done); } finally { setBusy(null); } void load(); };
  const backup = (g: GameSave): Promise<void> => work(`Backing up ${g.title}`, () => call("saveBackup", g.id), `${g.title} is backed up`);
  const all = async (): Promise<void> => {
    let good = 0; const bad: string[] = [];
    for (const [i, g] of (list ?? []).entries()) { setBusy(`Backing up ${i + 1} of ${list!.length}: ${g.title}`); try { await call("saveBackup", g.id); good++; } catch (e) { bad.push(`${g.title}: ${(e as Error).message}`); } }
    setBusy(null);
    if (bad.length) await ui.ask({ title: `${good} of ${good + bad.length} saves are backed up`, body: <ul className="steps">{bad.map((b) => <li key={b}>{b}</li>)}</ul>, actions: [{ label: "OK", value: "y" }] }); else ui.say(`${good} saves are backed up`);
    void load();
  };
  const restore = async (g: GameSave, file: string, name: string): Promise<void> => {
    if (!(await ui.ask({ title: `Replace the save of ${g.title}?`, body: <><p>{g.user ? `${g.user}'s save` : "The shared save"} on the console is replaced with {name}. Close the game first.</p><p className="dim small">The present save is copied first. Undo restore brings it back.</p></>, actions: [{ label: "Replace the save", value: "y", style: "danger" }] }))) return;
    await work(`Restoring ${g.title}`, () => call("saveRestore", g.id, file), "The save was restored");
  };
  const undo = async (g: GameSave): Promise<void> => { if (await ui.ask({ title: `Undo the restore of ${g.title}?`, body: "The save becomes what it was before the last restore. Progress made since then is lost.", actions: [{ label: "Undo restore", value: "y", style: "danger" }] })) await work(`Restoring ${g.title}`, () => call("saveUndo", g.id), "The earlier save is back"); };
  const last = (g: GameSave): number => (g.backups.length ? new Date(g.backups[0].created).getTime() : 0);
  // By name, the saves of one game stay together: a game can have one for each user, and one for all.
  const who = (g: GameSave): string => (g.type === 3 ? "All users" : g.user || "Unknown user");
  const shown = sorted((list ?? []).filter((g) => `${g.title} ${g.user}`.toLowerCase().includes(q.toLowerCase())), order, (g, by) => (by === "user" ? who(g) : by === "size" ? g.bytes : by === "backup" ? last(g) : g.title), (a, b) => a.title.localeCompare(b.title) || a.app.localeCompare(b.app) || a.type - b.type || a.user.localeCompare(b.user));
  const never = shown.filter((g) => !g.backups.length).length, from = (list ?? []).find((g) => g.id === open);
  return <><div className="head"><h1>Saves</h1><button className="btn" onClick={() => void ui.run(() => call("open", "saves"))}><Icon n="external" />Open folder</button><button className="btn main-action" disabled={!list?.length || !!busy} onClick={() => void all()}><Icon n="backups" />Back up all</button><Refresh onClick={() => void load()} /></div>
    <div className="body">
      <ShelfBar what="saves" q={q} setQ={setQ} view={view} setView={setView} sorts={[{ label: "Name", by: "name" }, ...HEADS]} order={order} setOrder={setOrder} />
      {busy && <div className="note" role="status">{busy}…</div>}
      {list === undefined ? <Busy>Asking the console for its saves…</Busy> : list === null ? <Empty icon="saves"><p>Saves need the current nx2upload helper. Install or update it on the Home page, then restart it.</p></Empty> : !shown.length ? <Empty icon="saves"><p>{q ? "No save matches." : "The console has no game saves yet."}</p></Empty> : <>
        <p className="dim small sum">{shown.length} {shown.length === 1 ? "save" : "saves"}, {size(shown.reduce((n, g) => n + g.bytes, 0))}{never > 0 && `, ${never} never backed up`}</p>
        <Shelf view={view} first="Game" heads={HEADS} order={order} setOrder={setOrder}>{shown.map((g, n) => <Item key={g.id} art={<div className="icon" aria-hidden="true">{g.icon ? <img src={g.icon} alt="" /> : g.title.slice(0, 1)}</div>} title={g.title}
          again={order.by === "name" && shown[n - 1]?.app === g.app} more={order.by === "name" && shown[n + 1]?.app === g.app}
          notes={g.broken && <p className="small" style={{ color: "var(--bad)" }}>A restore was cut off. Choose Undo restore before you play.</p>}
          cells={[who(g), size(g.bytes), g.backups.length ? when(g.backups[0].created) : <span className="dim">Never</span>]} facts={[who(g), size(g.bytes), g.backups.length ? `Backed up ${when(g.backups[0].created)}` : "Never backed up"]}
          actions={<>{g.undo && <button className="btn" disabled={!!busy} onClick={() => void undo(g)}>Undo restore</button>}
            <button className="btn" disabled={!!busy || g.fixed} title={g.fixed ? "This save starts kaiHEN, so nx2upload only backs it up" : undefined} onClick={() => setOpen(g.id)}>Restore</button>
            <button className="btn" disabled={!!busy} onClick={() => void backup(g)}>Back up</button></>} />)}</Shelf></>}
    </div>
    {from && <Modal wide label="Restore a save" onClose={() => setOpen(null)}><h1>Restore {from.title}</h1><p className="dim">Choose what replaces {from.type === 3 ? "the save that all users share" : `${from.user || "this user"}'s save`}. You are asked once more before anything changes.</p>
      {from.backups.length > 0 && <div className="rows" style={{ maxHeight: "50vh", overflow: "auto" }}>{from.backups.map((b: SaveBackup) => <div className="row" key={b.file}><div className="grow"><b>{when(b.created)}</b><p className="dim small cut" title={b.name}>{b.name}, {size(b.bytes)}</p></div><button className="btn" onClick={() => { setOpen(null); void restore(from, b.file, `the backup from ${when(b.created)}`); }}>Restore</button></div>)}</div>}
      <p className="dim small">{from.backups.length ? "" : "There is no backup of it yet. "}A ZIP from JKSV, Checkpoint or another console works too.</p>
      <footer><button className="btn" onClick={() => setOpen(null)}>Cancel</button><button className="btn" onClick={async () => { const g = from, [f] = (await ui.run(() => call("pick", "files"))) ?? []; if (f) { setOpen(null); await restore(g, f, f.split(/[\\/]/).pop()!); } }}>Choose a file</button></footer></Modal>}</>;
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
