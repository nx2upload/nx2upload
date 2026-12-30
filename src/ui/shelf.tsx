// The one layout of Games, Apps, Saves and the Store: a bar with search, choices and the view, then the items as
// tiles or as a table. A page only says which columns it has.
import { createContext, ReactNode, useContext, useLayoutEffect, useRef } from "react";
import { IconBtn, Search, useKept, View, ViewToggle } from "./kit.js";

/** wide: left out when the window is narrow. "most": already when it is not wide. by: what a click on it sorts by. down: that starts with the highest. */
export interface Head { label: string; by: string; down?: boolean; num?: boolean; wide?: boolean | "most" }
export interface Order { by: string; up: boolean }
export type SetOrder = (o: Order) => void;
type Key = string | number | null | undefined;
export const useOrder = (page: string, by: string, up = true): [Order, SetOrder] => useKept<Order>(`${page}.order`, { by, up });
/** What has no value comes last, whichever way it is sorted. */
export function sorted<T>(list: T[], o: Order, key: (x: T, by: string) => Key, tie: (a: T, b: T) => number): T[] {
  const none = (k: Key): boolean => k === null || k === undefined || k === "";
  return list.map((x) => ({ x, k: key(x, o.by) })).sort((a, b) => Number(none(a.k)) - Number(none(b.k)) || (none(a.k) ? 0 : (o.up ? 1 : -1) * (typeof a.k === "number" && typeof b.k === "number" ? a.k - b.k : String(a.k).localeCompare(String(b.k), undefined, { numeric: true }))) || tie(a.x, b.x)).map(({ x }) => x);
}
const pick = (h: { by: string; down?: boolean }, o: Order): Order => ({ by: h.by, up: o.by === h.by ? !o.up : !h.down });
/** The head of a column that sorts: again turns the order round. */
export function SortHead({ h, order, set, className }: { h: Pick<Head, "label" | "by" | "down">; order: Order; set: SetOrder; className?: string }) {
  const on = order.by === h.by;
  return <th className={className} aria-sort={on ? (order.up ? "ascending" : "descending") : "none"}><button title={`Sort by ${h.label.toLowerCase()}`} onClick={() => set(pick(h, order))}>{h.label}<span className="way" aria-hidden="true">{on ? (order.up ? "↑" : "↓") : ""}</span></button></th>;
}
const Shape = createContext<{ view: View; heads: Head[] }>({ view: "grid", heads: [] });
const kind = (h?: Head): string => `${h?.num ? "num" : ""} ${h?.wide === "most" ? "most-only" : h?.wide ? "wide-only" : ""}`.trim();

/** Stays at the top while the page scrolls. The heads of the table below it stay under it: they get its height. */
export function Pinned({ children }: { children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const tell = (): void => el.current?.closest<HTMLElement>(".body")?.style.setProperty("--bar", `${el.current.offsetHeight}px`);
  useLayoutEffect(tell); // what is in it can change with every drawing
  useLayoutEffect(() => {
    const o = new ResizeObserver(tell), page = el.current!.closest<HTMLElement>(".body"); // and with the window
    o.observe(el.current!);
    return () => { o.disconnect(); page?.style.removeProperty("--bar"); };
  }, []);
  return <div ref={el} className="pinned">{children}</div>;
}
export function ShelfBar({ what, q, setQ, view, setView, sorts, order, setOrder, children, note }: { /** Below the bar, and stays with it. */ note?: ReactNode; sorts: Array<Pick<Head, "label" | "by" | "down">>; order: Order; setOrder: SetOrder; what: string; q: string; setQ(s: string): void; /** Left out: always a table. */ view?: View; setView?(v: View): void; children?: ReactNode }) {
  return <Pinned><div className="inline wrap filters"><Search label={what} value={q} set={setQ} />{children}<div className="inline sorter"><select aria-label="Sort by" value={order.by} onChange={(e) => setOrder(pick(sorts.find((x) => x.by === e.target.value)!, { by: "", up: true }))}>{sorts.map((x) => <option key={x.by} value={x.by}>{x.label}</option>)}</select><IconBtn n={order.up ? "up" : "down"} label={order.up ? "Ascending. Turn round" : "Descending. Turn round"} onClick={() => setOrder({ ...order, up: !order.up })} /></div>{view && setView && <ViewToggle view={view} set={setView} />}</div>{note}</Pinned>;
}
export function Shelf({ view, first, heads, order, setOrder, children }: { view: View; first: string; heads: Head[]; order: Order; setOrder: SetOrder; children: ReactNode }) {
  return <Shape.Provider value={{ view, heads }}>{view === "grid" ? <div className="grid shelf">{children}</div>
    : <div className="tablewrap"><table className="shelf"><thead><tr><SortHead h={{ label: first, by: "name" }} order={order} set={setOrder} />{heads.map((h) => <SortHead key={h.by} h={h} order={order} set={setOrder} className={kind(h)} />)}<th aria-label="Actions" /></tr></thead><tbody>{children}</tbody></table></div>}</Shape.Provider>;
}
export interface ItemProps {
  /** An element of the class "icon". */ art?: ReactNode; title: string; open?(): void; tag?: ReactNode;
  /** Under the title. */ sub?: ReactNode; notes?: ReactNode;
  /** One for each column. */ cells: ReactNode[]; /** The lines of a tile, instead of the columns. */ facts: ReactNode[];
  actions: ReactNode; /** The table shows the title only once. */ again?: boolean; /** The next row is about the same thing. */ more?: boolean;
  el?(e: HTMLElement | null): void;
}
export function Item({ art, title, open, tag, sub, notes, cells, facts, actions, again, more, el }: ItemProps) {
  const { view, heads } = useContext(Shape);
  const name = open ? <button className="link name" title={title} onClick={open}>{title}</button> : <b className="name" title={title}>{title}</b>;
  if (view === "grid") return <div className="tile" ref={el}>{open ? <button className="art" tabIndex={-1} aria-hidden="true" onClick={open}>{art}</button> : <div className="art">{art}</div>}
    <div className="about">{name}{sub && <div className="dim small cut">{sub}</div>}{facts.map((f, i) => f ? <div className="dim small cut num" key={i}>{f}</div> : null)}{tag && <div>{tag}</div>}{notes}</div><div className="inline wrap acting">{actions}</div></div>;
  return <tr ref={el} className={more ? "more" : ""}><td>{again ? <><span className="hush">{title}</span>{notes}</> : <div className="inline what">{art}<div className="about"><div className="named">{name}{tag}</div>{sub && <div className="dim small cut">{sub}</div>}{notes}</div></div>}</td>
    {cells.map((c, i) => <td key={i} className={kind(heads[i])}>{c || <span className="dim">–</span>}</td>)}<td className="end"><div className="inline">{actions}</div></td></tr>;
}
