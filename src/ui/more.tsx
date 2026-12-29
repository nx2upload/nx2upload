// Pages: Home, Captures. And the list of credits.
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { AppState } from "../desktop/api.js";
import type { Capture } from "../core/captures.js";
import { bundled, CREDITS, USES, type Use } from "../core/credits.js";
import type { Installed } from "../core/homebrew.js";
import type { KaihenState } from "../core/kaihen.js";
import type { PluginList } from "../core/plugins.js";
import type { Usage } from "../core/usage.js";
import { Icon, IconName } from "./icons.js";
import { Busy, call, Empty, IconBtn, Refresh, size, Tabs, ToolInstall, Ui, useKept, when } from "./kit.js";
import { Languages } from "./i18n.js";
import { clipStill, Front, TrashDialog, Viewer } from "./extra.js";

/** Asks for SW2Transfer's password and connects with it. False when the user cancels. */
export async function enterSw2Password(ui: Ui, host: string): Promise<boolean> {
  const r = await ui.ask({ title: "SW2Transfer's password", body: "SW2Transfer on the console asks for a password. It is kept until you close this app, and is not saved.", input: "", secret: true, actions: [{ label: "Connect", value: "y", style: "main-action" }] });
  if (!r) return false;
  await call("sw2Password", host, r.text);
  await call("connect", host);
  return true;
}

// ---- home ----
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
export function Home({ s, ui, go, steps, companion }: { s: AppState; ui: Ui; go(page: string): void; /** What is left to do until the helper runs: at the top. */ steps: ReactNode; /** nx2uploader Companion on the console: at the end. */ companion: ReactNode }) {
  const st = s.status!, mine = (k: string): string => `home.${st.host}.${k}`;
  const [hen, setHen] = useKept<KaihenState | null | "bad">(mine("hen"), null);
  const [plugins, setPlugins] = useKept<PluginList | null>(mine("plugins"), null);
  const [apps, setApps] = useKept<Installed[] | null | "bad">(mine("apps"), null);
  const [use, setUse] = useKept<Usage | null>(mine("use"), null);
  const [loading, setLoading] = useState(false);
  const [same, setSame] = useState<string[][] | null>(null);
  const [trash, setTrash] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    // One after the other: some connections carry one command at a time.
    setPlugins(await call("plugins").catch(() => null));
    setHen(await call("kaihen").catch(() => "bad" as const));
    setApps(await call("store").then(() => call("storeInstalled")).catch(() => "bad" as const));
    setLoading(false);
  }, [setApps, setHen, setPlugins]);
  useEffect(() => { void load(); }, [load, st.kind]); // again when the helper takes over
  const failed = s.jobs.filter((j) => j.state === "failed").length, paused = s.jobs.filter((j) => j.state === "paused").length;
  const broken = (plugins?.plugins ?? []).filter((p) => /fail|error|crash|refused/i.test(p.status ?? ""));
  const updates = Array.isArray(apps) ? apps.filter((a) => a.state === "update" && !a.manual) : [];
  const build = hen && hen !== "bad" ? hen.build : null;
  const newest = build && hen && hen !== "bad" ? hen.forks.find((f) => f.repo === build.repo)?.builds.filter((b) => b.published > build.published).sort((a, b) => b.published - a.published)[0] : undefined;
  const low = st.freeBytes !== null && st.freeBytes < 2e9;
  const wipe = async (paths: string[], title: string, body: string): Promise<void> => {
    if (!(await ui.ask({ title, body: <><p>{body}</p><p>This frees the space at once, so it does not go to the trash. It cannot be undone.</p><p className="dim small">{paths.slice(0, 6).join(", ")}{paths.length > 6 && ` and ${paths.length - 6} more`}</p></>, actions: [{ label: "Delete", value: "y", style: "danger" }] }))) return;
    if ((await ui.run(async () => { await call("remove", paths, false); return true; }, "Deleted")) && use) { const gone = new Set(paths), stay = <T extends { path: string }>(l: T[]): T[] => l.filter((x) => !gone.has(x.path)); setUse({ ...use, leftovers: stay(use.leftovers), large: stay(use.large), twins: use.twins.map(stay).filter((g) => g.length > 1) }); setSame((x) => x?.map((g) => g.filter((p) => !gone.has(p))).filter((g) => g.length > 1) ?? null); }
  };
  const busy = !!s.task || s.jobs.some((j) => ["active", "verifying", "waiting"].includes(j.state));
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
  if (st.freeBytes !== null) cards.push({ tone: low ? "warn" : "good", n: "card", title: `${size(st.freeBytes)} free`, text: low ? "The card is almost full" : st.totalBytes ? `Of ${size(st.totalBytes)}` : "On the SD card", page: "files" });
  if (failed || paused) cards.push({ tone: failed ? "bad" : "warn", n: failed ? "warn" : "pause", title: failed ? `${failed} failed ${failed === 1 ? "transfer" : "transfers"}` : `${paused} paused ${paused === 1 ? "transfer" : "transfers"}`, text: failed ? "Open to try again" : "Open to resume", page: "transfers" });
  cards.push({ tone: s.settings.autoSaves ? "good" : "", n: "backups", title: "Save exports", text: s.settings.autoSaves ? "Copied here automatically" : "Automatic copies are off", page: s.settings.autoSaves ? "backups" : "settings" });
  const rank: Record<Tone, number> = { bad: 0, warn: 1, on: 2, "": 3, good: 4 };
  cards.sort((a, b) => rank[a.tone] - rank[b.tone]);
  const problems = cards.filter((c) => c.tone === "bad" || c.tone === "warn").length;
  return <><div className="head"><h1>Home</h1>{loading && <span className="spin" role="status" aria-label="Checking" />}<Refresh onClick={() => void load()} disabled={loading} /><Languages /><button className="btn" title="Opens a new issue on GitHub" onClick={() => void reportProblem(ui)}><Icon n="log" />Report a problem</button></div><div className="body"><div className="stack">
    {steps}
    <Front s={s} open={() => go("transfers")} />
    <section className="quick"><button className="btn main-action" onClick={() => go("files")}><Icon n="upload" />Send files</button><button className="btn" onClick={() => go("mods")}><Icon n="mods" />Add a mod</button><button className="btn" onClick={() => go("store")}><Icon n="store" />Find apps</button>
      <button className="btn" onClick={async () => { const n = await ui.run(() => call("savesNow")); if (n !== undefined) ui.say(n ? `Copying ${n} new save ${n === 1 ? "file" : "files"}` : "You have every save export already"); }}><Icon n="backups" />Copy new saves</button></section>
    <section><h2>{problems ? `${problems} ${problems === 1 ? "thing needs" : "things need"} attention` : loading && !apps ? "Checking the console" : "Everything looks good"}</h2><div className="cards">{cards.map((c) => <button className="card" key={c.title + c.page} onClick={() => go(c.page)}><span className={`mark ${c.tone}`}>{c.wait ? <span className="spin" /> : <Icon n={c.n} />}</span><span className="grow"><b>{c.title}</b><span className="dim small">{c.text}</span></span></button>)}</div></section>
    <section><div className="split"><h2>What fills the card</h2><button className="btn" disabled={busy} onClick={async () => { setSame(null); const u = await ui.run(() => call("usage")); if (u) setUse(u); }}><Icon n="search" />{use ? "Look again" : "Look"}</button></div>
      {!use ? <p className="dim small">Lists the largest folders and files, leftovers of transfers and files that may be there twice. Nothing is deleted by looking.</p> : <>
        <p className="dim small">{use.files} files, {size(use.bytes)}.{use.skipped.length > 0 && ` Not counted: ${use.skipped.join(", ")}, which belongs to the console.`}{use.unread > 0 && ` ${use.unread} folders could not be read.`}</p>
        <div className="rows">{use.folders.filter((f) => f.size >= use.bytes / 100).map((f) => <div className="row" key={f.path}><div className="grow"><div className="split"><span className="cut">{f.path}</span><span className="dim small num">{size(f.size)}</span></div><div className="bar" style={{ marginTop: 5 }}><i style={{ width: `${(f.size / (use.bytes || 1)) * 100}%` }} /></div></div></div>)}</div>
        {use.trash > 0 && <div className="rows"><Fact tone="" n="trash" title={`${size(use.trash)} in the trash`} action={<button className="btn" onClick={() => setTrash(true)}>Open the trash</button>}>Emptying it frees this space.</Fact></div>}
        {use.leftovers.length > 0 && <><h3>Leftovers</h3><div className="rows"><Fact tone="warn" n="trash" title={`${use.leftovers.length} unfinished ${use.leftovers.length === 1 ? "file" : "files"}, ${size(use.leftovers.reduce((n, f) => n + f.size, 0))}`} action={<button className="btn danger" disabled={busy || paused > 0 || use.leftovers.every((f) => f.path.toLowerCase().startsWith("/kaihen"))} onClick={() => void wipe(use.leftovers.filter((f) => !f.path.toLowerCase().startsWith("/kaihen")).map((f) => f.path), "Delete these leftovers?", "They are parts of transfers that did not end. Leftovers in the kaihen folder stay, because an unfinished change may need them.")}>Delete</button>}>{paused > 0 ? "Paused transfers may continue them. Finish or remove those first." : "Parts of transfers that did not end."}</Fact></div></>}
        {use.twins.length > 0 && <><div className="split"><h3>Perhaps there twice</h3>{!same && <button className="btn" disabled={busy} onClick={async () => { const out: string[][] = []; for (const g of use.twins) { const r = await ui.run(() => call("sameContent", g.map((x) => x.path))); if (!r) return; out.push(...r); } setSame(out); }}>Compare the content</button>}</div>
          {same ? same.length ? <div className="rows">{same.map((g) => <div className="row" key={g[0]}><div className="grow small">{g.map((p) => <div className="split" key={p}><span className="cut sel">{p}</span><IconBtn n="trash" label={`Delete ${p}`} danger disabled={busy} onClick={() => void wipe([p], "Delete this copy?", `The same file stays at ${g.filter((x) => x !== p).join(", ")}. Programs that look for it in the deleted place will not find it.`)} /></div>)}</div></div>)}</div> : <p className="dim small">Same size, different content. Nothing is there twice.</p>
            : <div className="rows">{use.twins.map((g) => <div className="row small" key={g[0].path}><span className="num dim">{size(g[0].size)}</span><div className="grow">{g.map((x) => <div className="cut" key={x.path}>{x.path}</div>)}</div></div>)}</div>}</>}
        <h3>Largest files</h3><div className="rows">{use.large.slice(0, 10).filter((f, i) => i < 3 || f.size > 1e6).map((f) => <div className="row small" key={f.path}><span className="grow cut">{f.path}</span><span className="num dim">{size(f.size)}</span></div>)}</div></>}</section>
    {companion}
  </div></div>
  {trash && <TrashDialog ui={ui} close={() => setTrash(false)} changed={() => { void call("trashList").then((l) => { if (!l.length) setUse((u) => u && { ...u, trash: 0 }); }).catch(() => {}); }} />}</>;
}

// ---- captures ----
function Shot({ c, on, toggle, open }: { c: Capture; on: boolean; toggle(): void; open(): void }) {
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
  return <div className={`shot ${on ? "pick" : ""}`}><button ref={ref} className="see" aria-label={`Open ${c.video ? "clip" : "screenshot"}, ${at}`} onClick={open}><span className="frame">{img ? <img src={img} alt="" /> : <Icon n={c.video ? "play" : "image"} size={26} />}{c.video && img && <i><Icon n="play" size={14} /></i>}</span><span className="small cut">{c.game || at}</span><span className="dim small cut">{c.game ? at : size(c.size)}</span></button><button className="tick" aria-pressed={on} aria-label={`Select ${c.video ? "clip" : "screenshot"}, ${at}`} onClick={toggle}><Icon n="check" size={14} /></button></div>;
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
  return <><div className="head"><h1>Credits</h1></div><div className="body"><p className="dim sum">nx2upload {s.version} is free software under the GPL, version 3 or later. It builds on the work of others:</p>
    <div className="tablewrap"><table className="shelf credits"><thead><tr><th>Project</th><th>By</th><th>What for</th><th>Use</th><th>Version</th><th>Date</th><th>License</th><th aria-label="GitHub" /></tr></thead><tbody>{CREDITS.map((c) => { const v = bundled(c.name), none = <span className="dim">–</span>; return <tr key={c.name}>
      <td><b>{c.name}</b></td><td>{c.by}</td><td className="long">{c.what}</td><td title={USES[c.use]}>{HOW[c.use]}</td><td>{v ? v.version.replace(/ \(.*\)$/, "") : none}</td><td>{v ? v.date : none}</td><td>{c.license ?? <span className="dim">None stated</span>}</td>
      <td className="end">{c.repo && <IconBtn n="external" label={`Open ${c.name} on GitHub`} onClick={() => void ui.run(() => call("openLink", `https://github.com/${c.repo}`))} />}</td></tr>; })}</tbody></table></div></div></>;
}
