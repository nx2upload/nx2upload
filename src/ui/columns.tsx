// Folders side by side, like the column view of the Finder: a click on a folder opens it in the next
// column. Files uses it for the SD card and for this computer.
import { MouseEvent, PointerEvent, ReactNode, useEffect, useRef, useState } from "react";
import { fileIcon, Icon } from "./icons.js";
import type { FileTimes } from "../transport/types.js";
import { readable } from "./format.js";
import { REGION } from "./i18n.js";
import { call, size } from "./kit.js";

export interface Cell { name: string; path: string; dir: boolean; size: number }
/** One column. next: the folder in it that the following column shows. */
export interface Column { dir: string; cells: Cell[] | null; error?: string; next?: string }
export type How = "one" | "more" | "range";
type Part = Record<string, unknown>;
const WIDTH = 220, SMALLEST = 130;
const widths = (): number[] => { try { const w = JSON.parse(localStorage.getItem("files.widths") ?? "[]") as unknown; return Array.isArray(w) ? w.map((x) => Math.max(SMALLEST, Number(x) || WIDTH)) : []; } catch { return []; } };

export function Columns({ label, cols, at, picked, pick, open, into, drag, menu, end }: {
  label: string; cols: Column[]; /** The column whose items are selected. */ at: string; picked: Set<string>;
  pick(col: Column, c: Cell, how: How): void; open(c: Cell): void;
  /** What makes a part take what is dropped into this folder. */ into(dir: string, cell: boolean): Part;
  drag(c: Cell): Part; menu?(col: Column, c: Cell, e: MouseEvent): void; end?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null), [wide, setWide] = useState(widths), last = cols[cols.length - 1]?.dir;
  // The newest column comes into view, as do the selected items after a step with the keyboard.
  useEffect(() => { const b = box.current; if (b) b.scrollLeft = b.scrollWidth; }, [last, cols.length, !!end]);
  const first = picked.size === 1 ? [...picked][0] : null;
  useEffect(() => { if (first) box.current?.querySelector(`[data-path="${CSS.escape(first)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [first]);
  const grip = (i: number) => (e: PointerEvent<HTMLElement>): void => {
    e.preventDefault();
    const from = e.clientX, was = wide[i] ?? WIDTH, el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let now = wide;
    el.onpointermove = (m) => { now = Array.from({ length: Math.max(wide.length, i + 1) }, (_, n) => (n === i ? Math.max(SMALLEST, was + m.clientX - from) : wide[n] ?? WIDTH)); setWide(now); };
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; localStorage.setItem("files.widths", JSON.stringify(now)); };
  };
  return <div className="columns" ref={box} role="group" aria-label={label}>{cols.map((col, i) => <div className="column" key={col.dir} data-col={col.dir} style={{ width: wide[i] ?? WIDTH }} {...into(col.dir, false)}>
    <div className="cells" role="listbox" aria-multiselectable="true" aria-label={col.dir}>
      {col.error ? <p className="dim small pad">{col.error}</p> : !col.cells ? <p className="pad" role="status"><span className="spin" style={{ display: "inline-block" }} /></p> : !col.cells.length ? <p className="dim small pad">Empty folder</p>
        : col.cells.map((c) => { const on = col.dir === at && picked.has(c.path); return <div key={c.path} role="option" aria-selected={on} title={c.name} data-name={c.name} data-path={c.path} className={`cell ${on ? "pick" : c.path === col.next ? "trail" : ""}`} {...(c.dir ? into(c.path, true) : {})}
          onClick={(e) => pick(col, c, e.shiftKey ? "range" : e.metaKey || e.ctrlKey ? "more" : "one")} onDoubleClick={() => open(c)} onContextMenu={menu && ((e) => menu(col, c, e))} draggable {...drag(c)}>
          <span className={`kind ${c.dir ? "dir" : ""}`}><Icon n={c.dir ? "files" : fileIcon(c.name)} size={16} /></span><span className="cut">{c.name}</span>{c.dir && <Icon n="next" size={12} />}</div>; })}
    </div><i className="grip" onPointerDown={grip(i)} />
  </div>)}{end}</div>;
}
/** The last column when one file is selected: what is known about it, like the preview of the Finder. */
export function FileCard({ c, children }: { c: Cell; children: ReactNode }) {
  const [t, setT] = useState<FileTimes | null>(null);
  useEffect(() => { let live = true; setT(null); call("fileTimes", c.path).then((x) => { if (live) setT(x); }, () => { if (live) setT({ made: null, saved: null }); }); return () => { live = false; }; }, [c.path, c.size]);
  const [seen, setSeen] = useState<{ picture: string } | { text: string; more: boolean } | null>(null);
  useEffect(() => { // not for each file that the arrow keys pass
    let live = true; setSeen(null);
    const w = setTimeout(() => { call("filePreview", c.path).then((x) => { if (live) setSeen(x); }, () => {}); }, 150);
    return () => { live = false; clearTimeout(w); };
  }, [c.path, c.size]);
  const long = (ms: number): string => new Date(ms).toLocaleString(REGION, { dateStyle: "full", timeStyle: "short" });
  return <div className="column about-file"><div className="show">{seen && "picture" in seen ? <img className="look" src={seen.picture} alt="" onError={() => setSeen(null)} /> : seen && seen.text.trim() ? <pre className="look sel">{readable(c.name, seen.text, seen.more)}{seen.more && "\n…"}</pre> : <span className="big"><Icon n={fileIcon(c.name)} size={30} /></span>}</div>
    <div className="under"><div><b className="name sel">{c.name}</b><p className="dim num">{size(c.size)}</p></div>
    {(!t || t.made || t.saved) && <section><h3>Information</h3><dl>{(!t || t.made) && <div><dt>Created</dt><dd className="sel">{t?.made ? long(t.made) : "…"}</dd></div>}{(!t || t.saved) && <div><dt>Modified</dt><dd className="sel">{t?.saved ? long(t.saved) : "…"}</dd></div>}</dl></section>}
    <div className="inline wrap">{children}</div></div></div>;
}
