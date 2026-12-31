// A newer version of this app: the line on top of every page, what is new, and the row in Settings.
import { useState } from "react";
import type { AppState } from "../desktop/api.js";
import { Icon } from "./icons.js";
import { call, Modal, size, type Ui } from "./kit.js";
import { Markdown } from "./markdown.js";

const act = (s: AppState, ui: Ui): void => void ui.run(() => (s.update.byHand ? call("openLink", s.update.page) : call("updateInstall")));
const working = (s: AppState): boolean => s.update.phase === "downloading" || s.update.phase === "installing";
const label = (s: AppState): string => (s.update.byHand ? "Download" : "Update now");
function Progress({ s }: { s: AppState }) {
  const { phase, done, total } = s.update, pct = total ? Math.floor((done / total) * 100) : 0;
  return phase === "installing" ? <span role="status">{window.nx2.platform === "android" ? "Android asks whether to update. Open nx2upload again afterwards." : "Installing. The app reopens by itself."}</span> : <><span role="status">Downloading version {s.update.version}: {pct}% of {size(total)}</span><button className="link" onClick={() => void call("updateCancel")}>Cancel</button></>;
}
export function UpdateLine({ s, ui }: { s: AppState; ui: Ui }) {
  const [notes, setNotes] = useState(false), u = s.update;
  if (!u.version || (s.settings.updateIgnored === u.version && !working(s))) return null;
  return <><div className={`note split ${u.phase === "failed" ? "bad" : ""}`} style={{ margin: "12px 20px 0" }}>
    {working(s) ? <Progress s={s} /> : <><span style={{ flex: 1 }}>{u.phase === "failed" ? u.error : `nx2upload ${u.version} is available.`}</span><button className="link" onClick={() => setNotes(true)}>What's new</button><button className="link" onClick={() => act(s, ui)}>{label(s)}</button></>}</div>
    {notes && <Modal wide label="What's new" onClose={() => setNotes(false)}><h1>What's new in nx2upload {u.version}</h1><p className="dim">You have {s.version}. {u.byHand ?? "Updating replaces this copy and reopens the app. Your settings stay."}</p>
      <div className="scrolls" tabIndex={0}>{u.notes ? <Markdown text={u.notes} open={(l) => void ui.run(() => call("openLink", l))} /> : <p className="dim">This release has no notes.</p>}</div>
      <footer><button className="btn" onClick={() => { setNotes(false); void ui.run(() => call("saveSettings", { updateIgnored: u.version! })); }}>Skip this version</button><button className="btn" onClick={() => setNotes(false)}>Later</button><button className="btn main-action" onClick={() => { setNotes(false); act(s, ui); }}>{label(s)}</button></footer></Modal>}</>;
}
export function UpdateSection({ s, ui }: { s: AppState; ui: Ui }) {
  const u = s.update, says = u.phase === "failed" ? u.error : u.version ? `Version ${u.version} is available.` : u.phase === "current" ? "This is the newest version." : "";
  return <section><h2>Updates</h2><div className="rows">
    <div className="row"><div className="grow"><b>nx2upload {s.version}</b>{working(s) ? <p className="dim small"><Progress s={s} /></p> : says && <p className="dim small" role="status">{says}</p>}</div>
      {!working(s) && <><button className="btn" disabled={u.phase === "checking"} onClick={() => void ui.run(() => call("updateCheck"))}>{u.phase === "checking" ? "Checking…" : "Check now"}</button>{u.version && <button className="btn main-action" onClick={() => act(s, ui)}><Icon n="download" />{label(s)}</button>}</>}</div>
    <div className="row"><div className="form"><label htmlFor="au">Look for new versions automatically<p className="dim small">Asks GitHub when the app starts and every six hours. Nothing is installed without your click.</p></label><input id="au" className="switch" type="checkbox" checked={s.settings.autoUpdate} onChange={(e) => void ui.run(() => call("saveSettings", { autoUpdate: e.target.checked }))} /></div></div></div></section>;
}
