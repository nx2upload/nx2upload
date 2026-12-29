// Pages: Mods and Cheats. Both start with the games, by name, in the layout of the other pages (shelf.tsx).
// A game opens a table of what it has.
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { AppState, ModGame } from "../desktop/api.js";
import type { CheatDetail, CheatGame } from "../core/cheats.js";
import type { Mod, ModAction, ModList, ModOffer } from "../core/mods.js";
import type { Face } from "../core/saves.js";
import { Icon } from "./icons.js";
import { Busy, call, Drop, Empty, IconBtn, Modal, Refresh, size, Ui, useKept, useView } from "./kit.js";
import { Fact } from "./more.js";
import { Head, Item, Shelf, ShelfBar, sorted, useOrder } from "./shelf.js";

const KINDS: Array<[number, string]> = [[1, "game files"], [2, "code"], [4, "code patch"], [8, "module patch"]];
const kinds = (k: number): string => KINDS.filter(([b]) => k & b).map(([, t]) => t).join(", ");
const Cover = ({ g }: { g: Face }): ReactNode => <div className="icon" aria-hidden="true">{g.icon ? <img src={g.icon} alt="" /> : g.named ? g.title.slice(0, 1) : <Icon n="games" size={22} />}</div>;
const system = (id: string): string => (id.startsWith("04") ? "Switch 2" : "Switch 1");
const face = (id: string): Face => ({ id, title: `Game ${id.toUpperCase()}`, named: false, publisher: null, icon: null, here: false });
type Col<G> = Head & { key(g: G): string | number | null; cell(g: G): ReactNode };

/** The games of a page. One that is not listed can still be opened by its title ID. */
function GameShelf<G extends Face>({ page, list, cols, facts, note, open, ui, switch1 }: { page: string; list: G[]; cols: Col<G>[]; facts(g: G): ReactNode[]; note: ReactNode; open(id: string): void; ui: Ui; switch1?: boolean }) {
  const [q, setQ] = useState(""), [view, setView] = useView(), [order, setOrder] = useOrder(page, cols[0].by, !cols[0].down);
  const shown = sorted(list.filter((g) => `${g.title} ${g.publisher ?? ""} ${g.id}`.toLowerCase().includes(q.toLowerCase())), order, (g, by) => (by === "name" ? (g.named ? g.title : null) : cols.find((c) => c.by === by)!.key(g)), (a, b) => Number(b.named) - Number(a.named) || a.title.localeCompare(b.title));
  const other = async (): Promise<void> => {
    const r = await ui.ask({ title: "Title ID of the game", body: `16 characters, for example 0100F2C0115B6000. ${switch1 ? "Cheats work with Switch 1 games only, which start with 01." : "Switch 2 games start with 04, Switch 1 games with 01."}`, input: "", actions: [{ label: "Open", value: "y", style: "main-action" }] });
    const v = r?.text.trim().toLowerCase();
    if (!v) return;
    if (!(switch1 ? /^01[0-9a-f]{11}000$/ : /^0[0-9a-f]{12}000$/).test(v)) ui.say("That is not the title ID of a game. It has 16 characters and ends in 000.", true); else open(v);
  };
  return <><ShelfBar what="Search games" q={q} setQ={setQ} view={view} setView={setView} sorts={[{ label: "Name", by: "name" }, ...cols]} order={order} setOrder={setOrder} />
    <p className="dim small sum">{note} <button className="link" onClick={() => void other()}>Game not listed?</button></p>
    {shown.length ? <Shelf view={view} first="Game" heads={cols} order={order} setOrder={setOrder}>{shown.map((g) => <Item key={g.id} art={<Cover g={g} />} title={g.title} open={() => open(g.id)} sub={g.publisher ?? g.id.toUpperCase()} cells={cols.map((c) => c.cell(g))} facts={facts(g)} actions={<button className="btn" onClick={() => open(g.id)}>Open</button>} />)}</Shelf> : <Empty icon={page === "mods" ? "mods" : "cheats"}><p>{q ? "No game matches." : "No games found."}</p></Empty>}</>;
}
/** The top of one game's page. */
const Top = ({ g, back, children }: { g: Face; back(): void; children: ReactNode }): ReactNode => <div className="head"><IconBtn n="back" label="All games" onClick={back} /><Cover g={g} /><h1 className="cut" title={g.id.toUpperCase()}>{g.title}</h1>{children}</div>;

const MOD_COLS: Col<ModGame>[] = [
  { label: "Mods", by: "mods", down: true, num: true, key: (g) => g.mods || null, cell: (g) => g.mods || null },
  { label: "System", by: "system", key: (g) => system(g.id), cell: (g) => system(g.id) },
  { label: "On the console", by: "here", wide: true, key: (g) => (g.here ? 0 : 1), cell: (g) => (g.here ? "Yes" : "No") },
];
const IN_MODS: Head[] = [{ label: "Changes", by: "kinds", wide: true }, { label: "Files", by: "files", down: true, num: true, wide: true }, { label: "Size", by: "size", down: true, num: true }, { label: "On", by: "on" }];
export function ModsPage({ s, ui }: { s: AppState; ui: Ui }) {
  const [games, setGames] = useKept<ModGame[] | null>(`mods.${s.status?.host}.list`, null);
  const [game, setGame] = useKept(`mods.${s.status?.host}.open`, "");
  const [l, setL] = useState<ModList | null>(null);
  const [offer, setOffer] = useState<{ o: ModOffer; on: boolean[]; name: string } | null>(null);
  const [q, setQ] = useState(""), [order, setOrder] = useOrder("mods.in", "name");
  const turn = useRef(0);
  const load = useCallback(async (g: string) => { const mine = ++turn.current; if (!g) return; const x = await ui.run(() => call("mods", g)); if (mine === turn.current) setL(x ?? null); }, [ui]);
  const loadGames = useCallback(async () => { const x = await ui.run(() => call("modGames")); setGames((was) => x ?? was ?? []); }, [ui, setGames]);
  useEffect(() => { if (!game) void loadGames(); }, [loadGames, game]);
  useEffect(() => { setL(null); setQ(""); void load(game); }, [game, load]);
  const j = s.modJob, busy = !!j || s.jobs.some((x) => ["active", "verifying", "waiting"].includes(x.state));
  const running = !!s.status?.runningApp && s.status.runningApp.toLowerCase() === game;
  const act = async (m: Mod | null, a: ModAction): Promise<void> => { const r = await ui.run(() => call("modAct", game, m?.slug ?? "", a)); if (r !== undefined) ui.say(r || (m ? `${m.name} ${{ on: "is on. Start the game to see it", off: "is off", finish: "is finished", delete: "is deleted", adopt: "", recover: "" }[a]}` : a === "adopt" ? "Taken over. You can turn it off now" : "Tidied up")); await load(game); };
  const on = async (m: Mod): Promise<void> => {
    // KaiMods refuses a mod that shares files with one that is on, so those go off first.
    const other = (l?.mods ?? []).filter((x) => x.state !== "off" && m.conflicts.some((c) => c.slug === x.slug));
    if (!other.length) return act(m, "on");
    const names = other.map((c) => c.name).join(", ");
    if (!(await ui.ask({ title: `Turn off ${names} first?`, body: <><p>{m.name} and {names} change the same files, for example {m.conflictFile.replace(/^.*?[0-9a-f]{16}\//i, "")}. Only one of them can be on.</p></>, actions: [{ label: `Switch to ${m.name}`, value: "y", style: "main-action" }] }))) return;
    await ui.run(async () => { for (const o of other) await call("modAct", game, o.slug, "off"); await call("modAct", game, m.slug, "on"); }, `${m.name} is on`);
    await load(game);
  };
  const read = async (p: string[]): Promise<void> => { if (!p.length) return; if (p.length > 1) return ui.say("Add one mod at a time.", true); const o = await ui.run(() => call("modRead", p[0], game, "")); if (o) { if (o.ok) setOffer({ o, on: o.options.map((x) => x.selected), name: o.name }); else { ui.say(o.message || "No mod was found in this file.", true); void call("modCancel"); } } };
  const pick = (i: number): void => { if (!offer) return; const n = [...offer.on]; n[i] = !n[i]; if (n[i]) for (const c of offer.o.options[i].clashes) n[c] = false; setOffer({ ...offer, on: n }); };
  const add = async (): Promise<void> => read((await ui.run(() => call("pick", "files"))) ?? []);
  if (!game) return <><div className="head"><h1>Mods</h1><Refresh onClick={() => void loadGames()} /></div><div className="body">{!games ? <Busy>Looking at the games…</Busy>
    : <GameShelf page="mods" list={games} cols={MOD_COLS} open={setGame} ui={ui} facts={(g) => [g.mods ? `${g.mods} ${g.mods === 1 ? "mod" : "mods"}` : "No mods", system(g.id)]} note="Open a game to add a mod or to turn one on. Mods work in games that start from the HOME Menu, not in game files that nx2uploader Companion plays." />}</div></>;
  const g = games?.find((x) => x.id === game) ?? face(game);
  const shown = sorted((l?.mods ?? []).filter((m) => `${m.name} ${m.author}`.toLowerCase().includes(q.toLowerCase())), order, (m, by) => (by === "kinds" ? kinds(m.kinds) : by === "files" ? m.files : by === "size" ? m.bytes : by === "on" ? (m.state === "off" ? 1 : 0) : m.name), (a, b) => a.name.localeCompare(b.name));
  const warn = (t: ReactNode): ReactNode => <p className="small" style={{ color: "var(--warn)" }}>{t}</p>;
  return <><Top g={g} back={() => setGame("")}><Refresh onClick={() => void load(game)} /><button className="btn main-action" disabled={busy} onClick={() => void add()}><Icon n="plus" />Add a mod</button></Top>
    <Drop hint="Add this mod" onFiles={(f) => { if (!busy) void read(f); }}>
      {j && <div className="rows" style={{ marginBottom: 12 }}><div className="row"><div className="grow"><b className="cut">{j.what}…</b>{j.total > 0 && <div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${(j.done / j.total) * 100}%` }} /></div>}</div><button className="btn" onClick={() => void call("modCancel")}>Cancel</button></div></div>}
      {running && <div className="note">This game is running. Changes apply the next time it starts, and files that it has open cannot be removed now.</div>}
      {!l ? <Busy>Reading the mods…</Busy> : <>
        {l.unfinished && <div className="note split"><span>A change to these mods was cut off.</span><button className="link" disabled={busy} onClick={() => void act(null, "recover")}>Tidy up</button></div>}
        {l.unmanaged.files > 0 && <div className="rows" style={{ marginBottom: 12 }}><Fact tone="" n="files" title={`${l.unmanaged.files} mod ${l.unmanaged.files === 1 ? "file" : "files"} put there by hand`} action={<button className="btn" disabled={busy} onClick={() => void act(null, "adopt")}>Take over</button>}>{size(l.unmanaged.bytes)}, for example {l.unmanaged.example.replace(/^.*?[0-9a-f]{16}\//i, "")}. Taking over makes them one mod that can be turned off.</Fact></div>}
        {!l.mods.length ? <Empty icon="mods"><p>No mods for this game. Add one, or drop it here: a zip, 7z, rar or folder.</p></Empty> : <>
          <ShelfBar what="Search mods" q={q} setQ={setQ} sorts={[{ label: "Name", by: "name" }, ...IN_MODS]} order={order} setOrder={setOrder} />
          <p className="dim small sum">{l.mods.length} {l.mods.length === 1 ? "mod" : "mods"}, {l.mods.filter((m) => m.state !== "off").length} on. A change applies the next time the game starts.</p>
          {shown.length ? <Shelf view="list" first="Mod" heads={IN_MODS} order={order} setOrder={setOrder}>{shown.map((m) => <Item key={m.slug} title={m.name} sub={[m.version, m.author && `by ${m.author}`, m.gameVersion && `for game version ${m.gameVersion}`].filter(Boolean).join(", ")}
            notes={<>{m.summary && <p className="dim small cut" title={m.summary}>{m.summary}</p>}
              {m.state === "partial" && warn(`Only partly in place: ${m.missing} ${m.missing === 1 ? "file is" : "files are"} missing or changed. Turn it off and on again.`)}
              {m.state === "undo" && warn(m.undoNote || "The files that undo this mod are in place. Start the game once, then finish.")}
              {m.pending > 0 && warn(`${m.pending} files were in use and are removed when you turn it off again after closing the game.`)}
              {m.conflicts.length > 0 && <p className="dim small">Shares files with {m.conflicts.map((c) => c.name).join(", ")}</p>}</>}
            cells={[kinds(m.kinds), String(m.files), size(m.bytes), m.state === "undo" ? <button className="btn" disabled={busy} onClick={() => void act(m, "finish")}>Finish</button> : <button className="switch" role="switch" aria-checked={m.state !== "off"} aria-label={`${m.name} on`} disabled={busy} onClick={() => void (m.state === "off" ? on(m) : act(m, "off"))} />]} facts={[]}
            actions={<IconBtn n="trash" label={`Delete ${m.name}`} danger disabled={busy} onClick={() => void (async () => { if (await ui.ask({ title: `Delete ${m.name}?`, body: "The mod is turned off and deleted from the SD card. This cannot be undone. The game itself is not touched.", actions: [{ label: "Delete", value: "y", style: "danger" }] })) await act(m, "delete"); })()} />} />)}</Shelf> : <Empty icon="search"><p>No mod matches.</p></Empty>}</>}
        <p className="dim small" style={{ marginTop: 12 }}>Mods load through kaiHEN when the console starts the game. KaiMods on the console shows the same mods. Its code by jasdhfafdsf-web does the work here.</p></>}
    </Drop>
    {offer && <Modal wide label="Add this mod" onClose={() => { setOffer(null); void call("modCancel"); }}><h1>Add this mod</h1>
      <div className="form"><label htmlFor="mn">Name</label><input id="mn" type="text" value={offer.name} onChange={(e) => setOffer({ ...offer, name: e.target.value })} spellCheck={false} /></div>
      {offer.o.titleHint && offer.o.titleHint.toLowerCase() !== game && <div className="note">The files name another game: {offer.o.titleHint.toUpperCase()}.</div>}
      {offer.o.message && <p className="dim">{offer.o.message}</p>}
      <div className="rows">{offer.o.options.map((x, i) => <label className="row" key={i}><input type="checkbox" checked={offer.on[i]} onChange={() => pick(i)} /><span className="grow">{x.name || offer.name}<p className="dim small">{[kinds(x.kinds), `${x.files} files`, size(x.bytes), x.madeFor && `for ${x.madeFor}`].filter(Boolean).join(", ")}</p></span></label>)}</div>
      {offer.o.skipped && <p className="dim small">Left out: {offer.o.skipped}</p>}<p className="dim small">The mod is added turned off.</p>
      <footer><button className="btn" onClick={() => { setOffer(null); void call("modCancel"); }}>Cancel</button><button className="btn main-action" disabled={!offer.on.some(Boolean) || busy} onClick={() => void (async () => { const o = offer; setOffer(null); const r = await ui.run(() => call("modAdd", o.name, o.on)); if (r) ui.say(r.notes || "Added. Turn it on in the list."); else void call("modCancel"); void loadGames(); await load(game); })()}>Add</button></footer></Modal>}</>;
}

type CheatFace = CheatGame & Face;
const CHEAT_COLS: Col<CheatFace>[] = [
  { label: "Cheat files", by: "files", down: true, num: true, key: (g) => g.files || null, cell: (g) => g.files || null },
  { label: "KaiCheat", by: "module", key: (g) => (g.module ? 0 : 1), cell: (g) => (g.module ? "In the game" : <span className="dim">Not yet</span>) },
  { label: "Your version", by: "build", wide: true, key: (g) => (g.build ? 0 : 1), cell: (g) => (g.build ? "Known" : <span className="dim">Not known yet</span>) },
];
const IN_CHEATS: Head[] = [{ label: "On", by: "on" }];
export function CheatsPage({ s, ui }: { s: AppState; ui: Ui }) {
  const [games, setGames] = useKept<CheatFace[] | null>(`cheats.${s.status?.host}.list`, null);
  const [game, setGame] = useKept(`cheats.${s.status?.host}.open`, "");
  const [d, setD] = useState<CheatDetail | null>(null);
  const [pick, setPick] = useState("");
  const [q, setQ] = useState(""), [order, setOrder] = useOrder("cheats.in", "file");
  const turn = useRef(0);
  const load = useCallback(async (g: string) => { const mine = ++turn.current; if (!g) return; const x = await ui.run(() => call("cheats", g)); if (mine === turn.current) setD(x ?? null); }, [ui]);
  const loadGames = useCallback(async () => { const x = await ui.run(() => call("cheatGames")); setGames((was) => x ?? was ?? []); }, [ui, setGames]);
  useEffect(() => { if (!game) void loadGames(); }, [loadGames, game]);
  useEffect(() => { setD(null); setPick(""); setQ(""); void load(game); }, [game, load]);
  const busy = s.jobs.some((x) => ["active", "verifying", "waiting"].includes(x.state));
  const change = async (f: () => Promise<unknown>, done?: string): Promise<void> => { await ui.run(f, done); await load(game); };
  const add = async (l: string[]): Promise<void> => { if (l[0]) await change(() => call("cheatFile", game, l[0]), "Added"); };
  if (!game) return <><div className="head"><h1>Cheats</h1><Refresh onClick={() => void loadGames()} /></div><div className="body">{!games ? <Busy>Looking at the games…</Busy>
    : <GameShelf page="cheats" list={games} cols={CHEAT_COLS} open={setGame} ui={ui} switch1 facts={(g) => [g.files ? `${g.files} cheat ${g.files === 1 ? "file" : "files"}` : "No cheats yet", g.module ? "KaiCheat is in the game" : null]} note="For Switch 1 games that start from the HOME Menu. Cheats do not work in game files that nx2uploader Companion plays. Do not use them online: Nintendo can ban the console." />}</div></>;
  const listed = games?.find((x) => x.id.toLowerCase() === game) ?? face(game), g = listed.named || !d?.title ? listed : { ...listed, title: d.title, named: true };
  const b = d?.builds.find((x) => x.build === pick) ?? d?.builds[0], known = !!d?.build && d.builds.some((x) => x.current);
  const names = [...new Set(b?.onCard?.names ?? b?.names ?? [])], at = new Map(names.map((n, i) => [n, i]));
  const shown = sorted(names.filter((n) => n.toLowerCase().includes(q.toLowerCase())), order, (n, by) => (by === "name" ? n : by === "on" ? (d!.on.includes(n) ? 0 : 1) : at.get(n)!), (x, y) => at.get(x)! - at.get(y)!);
  return <><Top g={g} back={() => setGame("")}><Refresh onClick={() => void load(game)} /><button className="btn" disabled={busy} onClick={async () => add((await ui.run(() => call("pick", "files"))) ?? [])}><Icon n="plus" />Add a file</button></Top>
    <Drop hint="Add this cheat file" onFiles={(l) => { if (!busy) void add(l); }}>
      {!d ? <Busy>Looking for cheats…</Busy> : <>
        <div className="rows" style={{ marginBottom: 12 }}>
          <Fact tone={d.module && !d.outdated ? "good" : "warn"} n={d.module && !d.outdated ? "check" : "warn"} title={!d.module ? "KaiCheat is not in this game yet" : d.outdated ? "This game has an older KaiCheat" : "KaiCheat is in this game"}
            action={<div className="inline">{d.module && <button className="btn" disabled={busy} onClick={() => void change(() => call("cheatModule", d.id, false), "KaiCheat is out of the game. The cheat files are still there.")}>Remove</button>}{(!d.module || d.outdated) && <button className="btn main-action" disabled={busy} onClick={() => void change(() => call("cheatModule", d.id, true), "KaiCheat is in the game")}>{d.module ? "Update KaiCheat" : "Add KaiCheat"}</button>}</div>}>
            {d.module ? "In the game, press L + D-Pad Down + right stick (click) for its menu." : "It runs the cheats. Adding cheats also puts it into the game."}</Fact>
          <Fact tone={known ? "good" : ""} n={known ? "check" : "search"} title={!d.build ? "Your version of the game is not known" : known ? "There are cheats for your version" : "No cheats for your version"}>{d.build ? (known ? null : `Cheats only work with the exact version. Yours is ${d.build}.`) : "Start the game once with KaiCheat, then refresh. Cheats only work with the exact version."}</Fact></div>
        {d.online && <div className="note">{d.online}</div>}
        {!b ? !d.online && <Empty icon="cheats"><p>No cheats for this game.</p></Empty> : <>
          <ShelfBar what="Search cheats" q={q} setQ={setQ} sorts={[{ label: "As in the file", by: "file" }, { label: "Name", by: "name" }, ...IN_CHEATS]} order={order} setOrder={setOrder}>
            <select aria-label="Version of the game" value={b.build} onChange={(e) => setPick(e.target.value)}>{d.builds.map((x) => <option key={x.build} value={x.build}>{`${x.version || x.build}${x.current ? " (yours)" : ""}${x.onCard ? ", on the console" : ""}`}</option>)}</select></ShelfBar>
          <div className="inline wrap" style={{ marginBottom: 10 }}><p className="dim small">{names.length} {names.length === 1 ? "cheat" : "cheats"} for build {b.build}. {b.onCard ? "A switch sets how a cheat starts the next time." : "Not on the console yet."}</p>
            {b.names.length > 0 && !b.onCard?.same && <button className="btn main-action" disabled={busy} onClick={() => void change(() => call("cheatInstall", d.id, b.build), "Cheats added. They start turned off.")}><Icon n="download" />{b.onCard ? "Replace with the online list" : "Add to the console"}</button>}
            {b.onCard && <IconBtn n="trash" label="Remove these cheats" danger disabled={busy} onClick={() => void (async () => { if (await ui.ask({ title: "Remove these cheats?", body: "The file is deleted from the SD card. A copy goes to your Backups folder.", actions: [{ label: "Remove", value: "y", style: "danger" }] })) await change(() => call("cheatRemove", d.id, b.build), "Removed"); })()} />}</div>
          {shown.length ? <Shelf view="list" first="Cheat" heads={IN_CHEATS} order={order} setOrder={setOrder}>{shown.map((n) => <Item key={n} title={n} facts={[]} actions={null} cells={[b.onCard && !/[[\]]/.test(n) ? <button className="switch" role="switch" aria-label={n} aria-checked={d.on.includes(n)} disabled={busy} onClick={() => void change(() => call("cheatToggle", d.id, n, !d.on.includes(n)))} /> : null]} />)}</Shelf> : <Empty icon="search"><p>No cheat matches.</p></Empty>}</>}
        <p className="dim small" style={{ marginTop: 12 }}>KaiCheat runs them. The cheats come from switch-cheats-db by HamletDuFromage, and belong to their authors.</p></>}
    </Drop></>;
}
