// Folders side by side, like the column view of the Finder: a click on a folder opens it in the next
// column. Files uses it for the SD card and for this computer.
import { MouseEvent, PointerEvent, ReactNode, useEffect, useRef, useState } from "react";
import { fileIcon, Icon } from "./icons.js";
import { size } from "./kit.js";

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
/** The last column when one file is selected. */
export function FileCard({ c, children }: { c: Cell; children: ReactNode }) {
  return <div className="column about-file"><span className="big"><Icon n={fileIcon(c.name)} size={30} /></span><b className="sel">{c.name}</b><p className="dim small num">{size(c.size)}</p>{children}</div>;
}
