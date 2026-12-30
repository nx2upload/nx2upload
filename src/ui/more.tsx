// Pages: Home, Captures. And the list of credits.
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { AppState } from "../desktop/api.js";
import type { Capture } from "../core/captures.js";
import { bundled, CREDITS, USES, type Use } from "../core/credits.js";
import type { Installed } from "../core/homebrew.js";
import type { KaihenState } from "../core/kaihen.js";
import type { PluginList } from "../core/plugins.js";
import type { FlowSave, GameSave } from "../core/saves.js";
import { Icon, IconName } from "./icons.js";
import { Busy, call, Empty, IconBtn, keep, Refresh, size, Tabs, takeKept, ToolInstall, Ui, useKept, when } from "./kit.js";
import { Pinned } from "./shelf.js";
import { clipStill, Front, Viewer } from "./extra.js";

/** Asks for SW2Transfer's password and connects with it. False when the user cancels. */
export async function enterSw2Password(ui: Ui, host: string): Promise<boolean> {
  const r = await ui.ask({ title: "SW2Transfer's password", body: "SW2Transfer on the console asks for a password. It is kept until you close this app, and is not saved.", input: "", secret: true, actions: [{ label: "Connect", value: "y", style: "main-action" }] });
  if (!r) return false;
  await call("sw2Password", host, r.text);
  await call("connect", host);
  return true;
}

// ---- home ----
type Lists = { home: GameSave[]; card: FlowSave[] };
type Tone = "good" | "warn" | "bad" | "on" | "";
export function Fact({ tone, n, title, children, action }: { tone: Tone; n: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="row"><span className={`mark ${tone}`}><Icon n={n} /></span><div className="grow"><b>{title}</b>{children && <p className="dim small">{children}</p>}</div>{action}</div>;
}
/** A new issue on GitHub, with the versions filled in. The report itself is long: it goes to the clipboard, for the user to read and paste. */
export async function reportProblem(ui: Ui): Promise<void> {
  const r = await ui.run(() => call("issue"));
  if (!r) return;
  const copied = await navigator.clipboard.writeText(r.report).then(() => true, () => false);
  if (await ui.run(async () => { await call("openLink", r.url); return true; })) ui.say(copied ? "The report is copied. Paste it into the issue on GitHub." : "The report could not be copied. Attach the file from Export logs to the issue.");
}
export function Home({ s, ui, go, steps, companion }: { s: AppState; ui: Ui; go(page: string): void; /** What is left to do until the helper runs: at the top. */ steps: ReactNode; /** nx2upload Companion on the console: at the end. */ companion: ReactNode }) {
  const st = s.status!, mine = (k: string): string => `home.${st.host}.${k}`;
  const [hen, setHen] = useKept<KaihenState | null | "bad">(mine("hen"), null);
  const [plugins, setPlugins] = useKept<PluginList | null>(mine("plugins"), null);
  const [apps, setApps] = useKept<Installed[] | null | "bad">(mine("apps"), null);
  const [games, setGames] = useKept<Lists | null>(mine("saves"), null);
  const [shots, setShots] = useKept<Capture[] | null>(mine("shots"), null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    // One after the other: some connections carry one command at a time.
    setPlugins(await call("plugins").catch(() => null));
    setHen(await call("kaihen").catch(() => "bad" as const));
    setApps(await call("store").then(() => call("storeInstalled")).catch(() => "bad" as const));
    setLoading(false);
    // The page is complete without these, so they come last and say nothing when they fail.
    await call("gameSaves").then((g) => { if (g) setGames(g); }).catch(() => {});
    const [card, own] = [await call("captures", null).then((r) => r.items).catch(() => []), await call("capturesConsole").catch(() => [])];
    setShots([...card, ...own].sort((a, b) => b.taken - a.taken).slice(0, 5));
  }, [setApps, setHen, setPlugins, setGames, setShots]);
  useEffect(() => { void load(); }, [load, st.kind]); // again when the helper takes over
  const recent = [...new Map([...(games?.home ?? []), ...(games?.card ?? [])].filter((g) => g.saved).sort((a, b) => (a.saved ?? 0) - (b.saved ?? 0)).map((g) => [g.app.toLowerCase(), { app: g.app.toLowerCase(), title: g.title, icon: g.icon, saved: g.saved ?? 0 }])).values()].sort((a, b) => b.saved - a.saved).slice(0, 4);
  const failed = s.jobs.filter((j) => j.state === "failed").length, paused = s.jobs.filter((j) => j.state === "paused").length;
  const broken = (plugins?.plugins ?? []).filter((p) => /fail|error|crash|refused/i.test(p.status ?? ""));
  const updates = Array.isArray(apps) ? apps.filter((a) => a.state === "update" && !a.manual) : [];
  const build = hen && hen !== "bad" ? hen.build : null;
  const newest = build && hen && hen !== "bad" ? hen.forks.find((f) => f.repo === build.repo)?.builds.filter((b) => b.published > build.published).sort((a, b) => b.published - a.published)[0] : undefined;
  const low = st.freeBytes !== null && st.freeBytes < 2e9;
  // What needs the user comes first. Every card opens the page that deals with it.
  const cards: Array<{ tone: Tone; n: IconName; title: string; text: string; page: string; wait?: boolean }> = [];
  const by = build ? `By ${build.repo.split("/")[0]}` : "";
  if (hen === null) cards.push({ tone: "", n: "plugins", title: "kaiHEN", text: "Checking the version", page: "plugins", wait: true });
  else if (hen === "bad") cards.push({ tone: "warn", n: "warn", title: "kaiHEN", text: "The version could not be read", page: "plugins" });
  else if (hen.unfinished) cards.push({ tone: "bad", n: "warn", title: "kaiHEN is not complete", text: "Finish the update before you restart the console", page: "plugins" });
  else if (!hen.present) cards.push({ tone: "warn", n: "warn", title: "No kaiHEN", text: "Not found on this card", page: "plugins" });
  else if (newest) cards.push({ tone: "on", n: "download", title: `kaiHEN ${newest.tag}`, text: `Available. You have ${build!.tag}`, page: "plugins" });
  else cards.push({ tone: hen.match === "exact" ? "good" : "warn", n: hen.match === "exact" ? "check" : "warn", title: build ? `kaiHEN ${build.tag}` : "Unknown kaiHEN", text: hen.match === "exact" ? by : build ? "Some files differ from this version" : "It matches no published version", page: "plugins" });
  if (plugins) cards.push(broken.length ? { tone: "bad", n: "warn", title: `${broken.length} ${broken.length === 1 ? "plugin" : "plugins"} failed`, text: broken.map((p) => p.name).join(", "), page: "plugins" } : { tone: "good", n: "check", title: plugins.plugins.length ? `${plugins.plugins.length} ${plugins.plugins.length === 1 ? "plugin" : "plugins"}` : "No plugins", text: plugins.plugins.length ? "No problem at the last start" : "None installed", page: "plugins" });
  cards.push(apps === null ? { tone: "", n: "store", title: "Homebrew", text: "Looking for updates", page: "store", wait: true } : apps === "bad" ? { tone: "warn", n: "warn", title: "Homebrew", text: "The store cannot be reached", page: "store" }
    : updates.length ? { tone: "on", n: "download", title: `${updates.length} app ${updates.length === 1 ? "update" : "updates"}`, text: updates.map((a) => a.title).join(", "), page: "store" } : { tone: "good", n: "check", title: apps.length ? `${apps.length} ${apps.length === 1 ? "app" : "apps"}` : "No apps", text: apps.length ? "All up to date" : "Find some in the Store", page: "store" });
  if (st.freeBytes !== null) cards.push({ tone: low ? "warn" : "good", n: "card", title: `${size(st.freeBytes)} free`, text: low ? "The card is almost full" : st.totalBytes ? `Of ${size(st.totalBytes)}` : "On the SD card", page: "storage" });
  if (failed || paused) cards.push({ tone: failed ? "bad" : "warn", n: failed ? "warn" : "pause", title: failed ? `${failed} failed ${failed === 1 ? "transfer" : "transfers"}` : `${paused} paused ${paused === 1 ? "transfer" : "transfers"}`, text: failed ? "Open to try again" : "Open to resume", page: "transfers" });
  const copy = s.autoSaves, open = copy ? copy.total - copy.safe : 0;
  if (!s.settings.backupSaves) cards.push({ tone: "warn", n: "saves", title: "Saves are not backed up", text: "Automatic backups are off", page: "settings" });
  else if (copy?.now !== undefined && copy?.now !== null) cards.push({ tone: "", n: "saves", title: "Backing up saves", text: copy.now || "Looking for changes", page: "saves", wait: true });
  else if (copy?.failed.length) cards.push({ tone: "warn", n: "warn", title: copy.failed.length === 1 ? "1 save not backed up" : `${copy.failed.length} saves not backed up`, text: copy.failed.join(", "), page: "saves" });
  else if (copy && copy.total) cards.push(open ? { tone: "", n: "saves", title: `${copy.safe} of ${copy.total} saves backed up`, text: "The rest follows when the console is idle", page: "saves" } : { tone: "good", n: "check", title: copy.total === 1 ? "1 save backed up" : `${copy.total} saves backed up`, text: `Looked at ${when(copy.at)}`, page: "saves" });
  const rank: Record<Tone, number> = { bad: 0, warn: 1, on: 2, "": 3, good: 4 };
  cards.sort((a, b) => rank[a.tone] - rank[b.tone]);
  const problems = cards.filter((c) => c.tone === "bad" || c.tone === "warn").length;
  return <><div className="head"><h1>Home</h1>{loading && <span className="spin" role="status" aria-label="Checking" />}<Refresh onClick={() => void load()} disabled={loading} /><button className="btn" title="Opens a new issue on GitHub" onClick={() => void reportProblem(ui)}><Icon n="log" />Report a problem</button></div><div className="body"><div className="stack">
    {steps}
    <Front s={s} open={() => go("transfers")} />
    <section className="quick"><button className="btn main-action" onClick={() => go("files")}><Icon n="upload" />Send files</button><button className="btn" onClick={() => go("mods")}><Icon n="mods" />Add a mod</button><button className="btn" onClick={() => go("store")}><Icon n="store" />Find apps</button></section>
    <section><h2>{problems ? `${problems} ${problems === 1 ? "thing needs" : "things need"} attention` : loading && !apps ? "Checking the console" : "Everything looks good"}</h2><div className="cards">{cards.map((c) => <button className="card" key={c.title + c.page} onClick={() => go(c.page)}><span className={`mark ${c.tone}`}>{c.wait ? <span className="spin" /> : <Icon n={c.n} />}</span><span className="grow"><b>{c.title}</b><span className="dim small">{c.text}</span></span></button>)}</div></section>
    {recent.length > 0 && <section><div className="split"><h2>Recently played</h2><button className="link small" onClick={() => go("saves")}>All saves</button></div><div className="played">{recent.map((g) => <button className="card" key={g.app} onClick={() => go("saves")}><span className="icon" aria-hidden="true">{g.icon ? <img src={g.icon} alt="" /> : g.title.slice(0, 1)}</span><span className="grow"><b className="cut">{g.title}</b><span className="dim small">{when(g.saved * 1000)}</span></span></button>)}</div></section>}
    {shots && shots.length > 0 && <section><div className="split"><h2>Latest captures</h2><button className="link small" onClick={() => go("captures")}>All captures</button></div><div className="shots few">{shots.map((c) => <Shot key={c.key} c={c} open={() => { keep("captures.open", c.key); keep("captures.tab2", "all"); go("captures"); }} />)}</div></section>}
    {companion}
  </div></div></>;
}

// ---- captures ----
function Shot({ c, on, toggle, open }: { c: Capture; on?: boolean; toggle?(): void; open(): void }) {
  const [img, setImg] = useState<string | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let drop = (): void => {};
    const own = c.video && (c.from === "card" || !!c.ref); // NXGallery makes pictures of its clips itself
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); if (own) drop = clipStill(c, setImg); else call("captureThumb", c).then(setImg, () => {}); } });
    o.observe(ref.current!);
    return () => { o.disconnect(); drop(); };
  }, [c]);
  const at = when(c.taken);
  return <div className={`shot ${on ? "pick" : ""}`}><button ref={ref} className="see" aria-label={`Open ${c.video ? "clip" : "screenshot"}, ${at}`} onClick={open}><span className="frame">{img ? <img src={img} alt="" /> : <Icon n={c.video ? "play" : "image"} size={26} />}{c.video && img && <i><Icon n="play" size={14} /></i>}</span><span className="small cut">{c.game || at}</span><span className="dim small cut">{c.game ? at : size(c.size)}</span></button>{toggle && <button className="tick" aria-pressed={on} aria-label={`Select ${c.video ? "clip" : "screenshot"}, ${at}`} onClick={toggle}><Icon n="check" size={14} /></button>}</div>;
}
export function Captures({ s, ui }: { s: AppState; ui: Ui }) {
  const [tab, setTab] = useKept<"all" | "card" | "console">("captures.tab2", "all");
  const [year, setYear] = useState<string | null>(null);
  const [years, setYears] = useState<string[]>([]);
  const [items, setItems] = useState<Capture[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [on, setOn] = useState<Set<string>>(new Set());
  const [max, setMax] = useState(120);
  const turn = useRef(0);
  /** quiet: only looks for new ones. What is on the page stays until there is something else to show. */
  const load = useCallback(async (quiet = false) => {
    const mine = quiet ? turn.current : ++turn.current;
    const show = (l: Capture[]): void => setItems((was) => (was && was.length === l.length && was.every((c, i) => c.key === l[i].key) ? was : l));
    if (!quiet) { setItems(null); setError(null); setOn(new Set()); setMax(120); setView(null); }
    try {
      if (tab === "card") { const r = await call("captures", year); if (mine === turn.current) { setYears(r.years); show(r.items); } }
      else if (tab === "console") { const l = await call("capturesConsole"); if (mine === turn.current) show(l); }
      else {   // everything: the card's for the year, and the console's (when it can be read) for the same year
        const [r, l] = await Promise.all([call("captures", year), call("capturesConsole").catch((e: Error) => { if (quiet) throw e; return [] as Capture[]; })]);
        const ys = [...new Set([...r.years, ...l.map((c) => String(new Date(c.taken).getFullYear()))])].sort().reverse(), y = year && ys.includes(year) ? year : ys[0];
        const mineY = (c: Capture): boolean => !y || String(new Date(c.taken).getFullYear()) === y;
        const card = y && y !== (year ?? r.years[0]) ? (await call("captures", y)).items : r.items;
        if (mine === turn.current) { setYears(ys); show([...card, ...l].filter(mineY).sort((a, b) => b.taken - a.taken)); }
      }
    } catch (e) { if (!quiet && mine === turn.current) setError((e as Error).message); }
  }, [tab, year]);
  useEffect(() => { void load(); }, [load]);
  const [view, setView] = useState<number | null>(null);
  const want = useRef(takeKept("captures.open")); // chosen on Home: closing it leaves this page
  useEffect(() => { if (!items || !want.current) return; const i = items.findIndex((c) => c.key === want.current); want.current = null; if (i >= 0) setView(i); }, [items]);
  const idle = !!items && view === null && !on.size && !s.helperRestarting; // the list keeps still while it is in use
  useEffect(() => {
    if (!idle) return;
    let t: ReturnType<typeof setTimeout>, live = true;
    const next = (): void => { t = setTimeout(async () => { if (!document.hidden) await load(true); if (live) next(); }, 5000); };
    next();
    return () => { live = false; clearTimeout(t); };
  }, [idle, load]);
  const flip = (c: Capture): void => setOn((was) => { const n = new Set(was); if (!n.delete(c.key)) n.add(c.key); return n; });
  const picked = (items ?? []).filter((c) => on.has(c.key));
  const remove = async (l: Capture[]): Promise<boolean> => {
    const what = l.length === 1 ? (l[0].video ? "this clip" : "this screenshot") : `${l.length} captures`;
    if (!(await ui.ask({ title: `Delete ${what}?`, body: <><p>{l.length === 1 ? `${l[0].game ? `${l[0].game}, ` : ""}${when(l[0].taken)}. It is` : "They are"} deleted from the console's album. This cannot be undone.</p><p className="dim small">Copy what you want to keep first.</p></>, actions: [{ label: "Delete for good", value: "y", style: "danger" }] }))) return false;
    const r = await ui.run(() => call("capturesDelete", l));
    if (!r) return false;
    const gone = new Set(r.done);
    setItems((x) => (x ?? []).filter((c) => !gone.has(c.key)));
    setOn((x) => new Set([...x].filter((k) => !gone.has(k))));
    if (r.failed.length) ui.say(`${r.failed.length} could not be deleted: ${r.failed[0].error}`, true); else ui.say(l.length === 1 ? "Deleted" : `${r.done.length} deleted`);
    return r.done.length > 0;
  };
  return <><div className="head"><h1>Captures</h1><Tabs<"all" | "card" | "console"> tab={tab} set={setTab} list={[["all", "Everything"], ["card", "SD card"], ["console", "Console storage"]]} />{tab !== "console" && years.length > 0 && <select aria-label="Year" value={year ?? years[0]} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select>}<Refresh onClick={() => void load()} />
    {items && items.length > 0 && <button className="btn" onClick={() => setOn(new Set(on.size === items.length ? [] : items.map((c) => c.key)))}>{on.size === items.length ? "Select none" : "Select all"}</button>}
    <button className="btn danger" disabled={!picked.length || !!s.task} onClick={() => void remove(picked)}><Icon n="trash" />Delete{picked.length > 0 && ` ${picked.length}`}</button>
    <button className="btn main-action" title={picked.length ? size(picked.reduce((a, c) => a + c.size, 0)) : undefined} disabled={!picked.length || !!s.task} onClick={async () => { const n = await ui.run(() => call("capturesSave", picked)); if (n !== undefined) { ui.say(tab !== "console" ? `${n} added to transfers, for the Captures folder in Downloads` : `${n} saved to the Captures folder in Downloads`); setOn(new Set()); } }}><Icon n="download" />Copy{picked.length > 0 && ` ${picked.length}`}</button></div>
    <div className="body">{error ? (tab === "console" ? <Empty icon="captures"><p>The helper on the console could not read its album. Update the helper on the Home page and restart it, or open NXGallery on the console and keep it open, then try again.</p><p className="small">{error}</p><div className="inline"><ToolInstall s={s} ui={ui} k="github.com/wowilookgood/nxgallery" name="NXGallery" /><button className="btn" onClick={() => void load()}>Try again</button></div></Empty> : <Empty icon="warn"><p>{error}</p><button className="btn" onClick={() => void load()}>Try again</button></Empty>)
      : !items ? <Busy>Looking for screenshots and clips…</Busy> : !items.length ? <Empty icon="captures"><p>{tab === "card" ? "No screenshots or clips on the SD card. The console saves them there when that is chosen in its settings." : "No screenshots or clips in the console's storage."}</p></Empty>
        : <><div className="shots">{items.slice(0, max).map((c) => <Shot key={c.key} c={c} on={on.has(c.key)} toggle={() => flip(c)} open={() => setView(items.indexOf(c))} />)}</div>{view !== null && items[view] && <Viewer ui={ui} items={items} start={view} on={on} toggle={flip} remove={(c) => remove([c])} close={() => setView(null)} />}{items.length > max && <button className="btn" style={{ marginTop: 14 }} onClick={() => setMax(max + 240)}>Show more ({items.length - max})</button>}</>}</div></>;
}

// ---- credits ----
const HOW: Record<Use, string> = { code: "Part of this app", protocol: "Talks to it", format: "Reads its files", data: "On request", design: "Idea", bundled: "Included" };
export function Credits({ s, ui }: { s: AppState; ui: Ui }) {
  return <><div className="head"><h1>Credits</h1></div><div className="body"><Pinned><p className="dim sum">nx2upload {s.version} is free software under the GPL, version 3 or later. It builds on the work of others:</p></Pinned>
    <div className="tablewrap"><table className="shelf credits"><thead><tr><th>Project</th><th>By</th><th>What for</th><th>Use</th><th>Version</th><th>Date</th><th>License</th><th aria-label="GitHub" /></tr></thead><tbody>{CREDITS.map((c) => { const v = bundled(c.name), none = <span className="dim">–</span>; return <tr key={c.name}>
      <td><b>{c.name}</b></td><td>{c.by}</td><td className="long">{c.what}</td><td title={USES[c.use]}>{HOW[c.use]}</td><td>{v ? v.version.replace(/ \(.*\)$/, "") : none}</td><td>{v ? v.date : none}</td><td>{c.license ?? <span className="dim">None stated</span>}</td>
      <td className="end">{c.repo && <IconBtn n="external" label={`Open ${c.name} on GitHub`} onClick={() => void ui.run(() => call("openLink", `https://github.com/${c.repo}`))} />}</td></tr>; })}</tbody></table></div></div></>;
}
