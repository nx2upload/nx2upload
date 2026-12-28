// The live log: one page for the logs of the console and of this app.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AppState } from "../desktop/api.js";
import type { LogPlace, LogSource } from "../core/logs.js";
import { Icon } from "./icons.js";
import { Busy, call, Empty, IconBtn, Refresh, Ui, useKept } from "./kit.js";

const KEEP = 4000;
const BAD = /\b(error(?! 0\b)|fail(ed|ure)?|crash(ed)?|refused|abort(ed)?|panic)\b/i;
interface Line { n: number; text: string }
export function LogPage({ s, ui, save }: { s: AppState; ui: Ui; save(): void }) {
  const [sources, setSources] = useState<LogSource[] | null>(null), [id, setId] = useKept<string>("log.source", "");
  const [lines, setLines] = useState<Line[]>([]), [rest, setRest] = useState(""), [note, setNote] = useState(""), [read, setRead] = useState(false);
  const [on, setOn] = useState(true), [q, setQ] = useState(""), [below, setBelow] = useState(false);
  const box = useRef<HTMLDivElement>(null), end = useRef(true), count = useRef(0);
  const host = s.status?.host ?? "", now = sources?.some((x) => x.id === id) ? id : sources?.[0]?.id ?? "";
  const load = useCallback(async () => { setSources((await ui.run(() => call("logList"))) ?? []); }, [ui]);
  useEffect(() => { void load(); }, [load, host]);
  useEffect(() => { setLines([]); setRest(""); setNote(""); setRead(false); end.current = true; }, [now]);
  const place = useRef<{ id: string; at: LogPlace | null }>({ id: "", at: null });
  useEffect(() => {
    if (!now || !on) return;
    if (place.current.id !== now) place.current = { id: now, at: null };
    let live = true, t: ReturnType<typeof setTimeout>;
    const look = async (): Promise<void> => {
      let wait = 1000;
      try {
        const p = await call("logTail", now, place.current.at);
        if (!live) return;
        place.current.at = p.missing ? null : p.place;
        const add = p.text ? p.text.replace(/\r?\n$/, "").split(/\r?\n/).map((text) => ({ n: count.current++, text })) : [];
        if (p.fresh) setLines(add.slice(-KEEP)); else if (add.length) setLines((l) => [...l, ...add].slice(-KEEP));
        setRest(p.rest); setNote(p.missing ? "This log is not on the card at the moment." : ""); setRead(true);
      } catch (e) { if (!live) return; setNote((e as Error).message); setRead(true); wait = 3000; }
      t = setTimeout(() => void look(), document.hidden ? 5000 : wait);
    };
    void look();
    return () => { live = false; clearTimeout(t); };
  }, [now, on, host]);
  const words = q.toLowerCase(), all = rest ? [...lines, { n: -1, text: rest }] : lines, shown = words ? all.filter((l) => l.text.toLowerCase().includes(words)) : all;
  const down = useCallback((): void => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, []);
  useLayoutEffect(() => { if (end.current) down(); else setBelow(true); }, [lines, rest, words, down]);
  return <><div className="head"><h1>Log</h1><Refresh onClick={() => void load()} /><button className="btn" onClick={save}><Icon n="download" />Export logs</button></div>
    <div className="body logs">
      <div className="inline">{sources && <select aria-label="Which log" value={now} onChange={(e) => setId(e.target.value)}>{sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        <label className="search grow"><Icon n="search" /><input type="text" data-search aria-label="Search the log" placeholder="Search the log" value={q} spellCheck={false} onChange={(e) => setQ(e.target.value)} /></label>
        <button className="btn" aria-pressed={!on} onClick={() => setOn(!on)}>{on ? "Pause" : "Continue"}</button>
        <IconBtn n="copy" label="Copy what is shown" disabled={!shown.length} onClick={() => void ui.run(() => navigator.clipboard.writeText(shown.map((l) => l.text).join("\n")), "Copied")} /></div>
      <p className="dim small" role="status">{note || (!on ? "Paused." : !s.status ? "Connect to a console to see its logs." : "New lines appear by themselves.")}</p>
      {!sources || (!read && now) ? <Busy>Reading the log…</Busy> : !shown.length ? <Empty icon="log"><p>{q ? "No line matches." : "Nothing in this log."}</p></Empty> :
        <div className="logbox"><div ref={box} className="loglines sel" tabIndex={0} role="log" aria-live="off" aria-label="Log lines" onScroll={(e) => { const b = e.currentTarget; end.current = b.scrollHeight - b.scrollTop - b.clientHeight < 30; if (end.current) setBelow(false); }}>{shown.map((l) => <div key={l.n} className={BAD.test(l.text) ? "bad" : undefined}>{l.text || " "}</div>)}</div>
          {below && <button className="btn main-action newest" onClick={() => { end.current = true; setBelow(false); down(); }}><Icon n="down" />Newest</button>}</div>}
    </div></>;
}
