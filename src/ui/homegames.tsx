// The Games page's first tab: what is on the console's HOME Menu.
import { LANG } from "./i18n.js";
import { Fragment, ReactNode, useCallback, useEffect, useState } from "react";
import type { HomeGame } from "../core/saves.js";
import type { AppState } from "../desktop/api.js";
import { Icon } from "./icons.js";
import { Busy, call, Empty, IconBtn, Refresh, Modal, size, Ui, useKept, useView } from "./kit.js";
import { Head, Item, Shelf, ShelfBar, sorted, useOrder } from "./shelf.js";

const day = (s: number): string => new Date(s * 1000).toLocaleDateString(LANG, { day: "numeric", month: "short", year: "numeric" });
const played = (m: number): string => (m < 1 ? "" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim());
const bytes = (g: HomeGame): number => g.nand + g.sd || g.card;
const place = (g: HomeGame): string => [g.sd && "SD card", g.nand && "Console memory", g.card && "Game card"].filter(Boolean).join(" + ") || "Icon only";
const HEADS: Head[] = [{ label: "Version", by: "version" }, { label: "Where", by: "where" }, { label: "Size", by: "size", down: true, num: true }, { label: "Installed", by: "changed", down: true, wide: true }, { label: "Last played", by: "last", down: true }, { label: "Play time", by: "minutes", down: true, num: true, wide: true }];
const key = (g: HomeGame, by: string): string | number | null => (by === "name" ? (g.named ? g.title : null) : by === "version" ? g.shown?.replace(/\d+/g, (n) => n.padStart(6, "0")) ?? null : by === "where" ? place(g) : (by === "size" ? bytes(g) : by === "changed" ? g.changed : by === "last" ? g.last : g.minutes) || null);

const Art = ({ g }: { g: HomeGame }): ReactNode => <div className="icon" aria-hidden="true">{g.icon ? <img src={g.icon} alt="" /> : g.named ? g.title.slice(0, 1) : <Icon n="games" size={22} />}</div>;

export function HomeGames({ s, ui, tabs }: { s: AppState; ui: Ui; tabs: ReactNode }) {
  const [list, setList] = useKept<HomeGame[] | null | undefined>("homegames", undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [q, setQ] = useState("");
  const [order, setOrder] = useOrder("games", "name");
  const [view, setView] = useView();
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { setReading(true); const x = await ui.run(() => call("homeGames")); setReading(false); setList((o) => (x === undefined ? o ?? null : x)); }, [ui, setList]);
  useEffect(() => { if (!s.helperRestarting) void load(); }, [load, s.helperRestarting, s.helperTick]);
  const remove = async (g: HomeGame): Promise<void> => {
    const r = await ui.ask({ title: `Delete ${g.title}?`, body: <><p>The console deletes the game{g.update || g.dlcs ? " with its updates and DLC" : ""}: {size(g.nand + g.sd)}. This cannot be undone, and a console that stays offline cannot download it again.</p><p className="dim small">Its saves should stay on the console. Back them up on the Saves page first.</p></>, actions: [{ label: "Delete for good", value: "y", style: "danger" }] });
    if (!r) return;
    setOpen(null);
    setBusy(g.id);
    await ui.run(() => call("homeGameDelete", g.id), `${g.title} was deleted`);
    setBusy(null);
    void load();
  };
  const all = list ?? [], shown = sorted(all.filter((g) => `${g.title} ${g.publisher ?? ""} ${g.id}`.toLowerCase().includes(q.toLowerCase())), order, key, (a, b) => a.title.localeCompare(b.title));
  const one = all.find((g) => g.id === open), unnamed = all.filter((g) => !g.named).length;
  const sum = (k: "sd" | "nand"): number => all.reduce((n, g) => n + g[k], 0);
  return <><div className="head"><h1>Games</h1>{tabs}<Refresh onClick={() => void load()} disabled={reading} /></div>
    <div className="body">
      <ShelfBar what="Search games" q={q} setQ={setQ} view={view} setView={setView} sorts={[{ label: "Name", by: "name" }, ...HEADS]} order={order} setOrder={setOrder} note={!!list && shown.length > 0 && <p className="dim small num sum">{all.length} {all.length === 1 ? "game" : "games"}, {size(sum("sd"))} on the SD card, {size(sum("nand"))} in the console memory{unnamed > 0 && `. ${unnamed} without a name: the console has only ${unnamed === 1 ? "its" : "their"} ID, as for a game card that is out of the slot`}</p>} />
      {list === undefined ? <Busy>Asking the console for its games…</Busy> : list === null ? <Empty icon="games"><p>This list needs the current nx2upload helper. Update it on the Home page, then restart it.</p></Empty> : !shown.length ? <Empty icon="games"><p>{q ? "No game matches." : "The HOME Menu has no games."}</p></Empty> : <>
        <Shelf view={view} first="Game" heads={HEADS} order={order} setOrder={setOrder}>{shown.map((g) => <Item key={g.id} art={<Art g={g} />} title={g.title} open={() => setOpen(g.id)} sub={g.publisher ?? g.id.toUpperCase()}
          cells={[g.shown, place(g), bytes(g) ? size(bytes(g)) : null, g.changed ? day(g.changed) : null, g.last ? day(g.last) : null, played(g.minutes)]}
          facts={[[bytes(g) ? size(bytes(g)) : place(g), played(g.minutes)].filter(Boolean).join(", "), g.last ? `Played ${day(g.last)}` : "Not played yet"]}
          actions={busy === g.id ? <span className="spin" /> : <><button className="btn" onClick={() => setOpen(g.id)}>Details</button><IconBtn n="trash" label={g.keep ? `Cannot be deleted. ${g.keep}` : `Delete ${g.title}`} danger disabled={!!busy || !!g.keep} onClick={() => void remove(g)} /></>} />)}</Shelf></>}
    </div>
    {one && <Modal wide label={one.title} onClose={() => setOpen(null)}><div className="inline"><Art g={one} /><div className="grow"><h1>{one.title}</h1>{one.publisher && <p className="dim">{one.publisher}</p>}</div></div>
      <dl className="facts">{([["Version", one.shown], ["Where", place(one)], ["Size", bytes(one) ? size(bytes(one)) : null], ["Updates", one.update ? size(one.update) : null], ["DLC", one.dlcs ? `${one.dlcs}, ${size(one.dlc)}` : null], ["Installed", one.changed ? day(one.changed) : null], ["First played", one.first ? day(one.first) : null], ["Last played", one.last ? day(one.last) : "Not played yet"], ["Play time", played(one.minutes)], ["Started", one.launches ? `${one.launches} ${one.launches === 1 ? "time" : "times"}` : null], ["Title ID", one.id.toUpperCase()]] as const).filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd className="sel">{v}</dd></Fragment>)}</dl>
      {(one.sd > 0) !== (one.nand > 0) && <p className="dim small">To move this game, use Data Management in the console's System Settings. nx2upload moves no games.</p>}
      {one.keep && <p className="note">This game cannot be deleted here. {one.keep}.</p>}
      <footer>{!one.keep && <button className="btn danger" disabled={!!busy} onClick={() => void remove(one)}>Delete game</button>}<button className="btn" onClick={() => setOpen(null)}>Close</button></footer></Modal>}</>;
}
