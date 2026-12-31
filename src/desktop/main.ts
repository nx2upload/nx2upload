import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, nativeImage, Notification, powerSaveBlocker, protocol, session, shell } from "electron";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { explain } from "../core/explain.js";
import { errorOf, log, logTo } from "../core/log.js";
import { shellOf } from "../core/small.js";
import { thisCopy } from "../core/update.js";
import { type AppState, createApi } from "./api.js";
import { closeUsbWindow, tcpCable, usbCable } from "./cable.js";
import { CLIP_SCHEME } from "./clips.js";

const here = dirname(fileURLToPath(import.meta.url));
const page = join(here, "..", "ui", "index.html");
const pageUrl = pathToFileURL(page).href;
let win: BrowserWindow | null = null;
/** Calls that would fill the log, and calls whose arguments are secret or whole texts. */
let saveDir: string | null = null; // where the last file was saved
const QUIET = new Set(["getState", "storeIcon", "captureThumb", "captureStill", "nroLast", "libraryLast", "logTail"]), PRIVATE = new Set(["sw2Password", "agentToken", "agentInfo", "saveText", "writeText"]);

if (process.env.NX2_DATA_DIR) app.setPath("userData", process.env.NX2_DATA_DIR);
protocol.registerSchemesAsPrivileged([{ scheme: CLIP_SCHEME, privileges: { stream: true, corsEnabled: true, supportFetchAPI: true } }]); // has to come before the app is ready
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(start);

/** A notice about a new version, when the window is not in front. In front, the window itself says so. */
function tell(s: AppState): void {
  const v = s.update.phase === "available" ? s.update.version : null;
  if (!v || v === told || v === s.settings.updateIgnored) return;
  told = v;
  if (!win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title: `nx2upload ${v} is available`, body: "Open nx2upload to see what is new and to update." });
  n.on("click", () => { win?.show(); win?.focus(); });
  n.show();
}
/** Progress on the dock or taskbar icon, and a notice when a queue ends behind other windows. */
let since = 0;
/** While something runs, the computer must not go to sleep. The screen may turn off. */
let awake: number | null = null;
function stayAwake(on: boolean): void {
  if (on && awake === null) awake = powerSaveBlocker.start("prevent-app-suspension");
  else if (!on && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
}
let told = ""; // the new version that the user was told about
function show(s: AppState): void {
  tell(s);
  stayAwake(!!s.task || !!s.kaihenJob || !!s.modJob || s.jobs.some((j) => ["active", "verifying"].includes(j.state)));
  if (!win || win.isDestroyed()) return;
  const now = s.jobs.filter((j) => ["active", "verifying", "waiting"].includes(j.state)), total = now.reduce((n, j) => n + j.size, 0);
  win.setProgressBar(now.length ? (total ? now.reduce((n, j) => n + j.done, 0) / total : 0) : -1);
  if (now.length) { since ||= Date.now(); return; }
  if (!since) return;
  const ended = s.jobs.filter((j) => (j.finishedAt ?? 0) >= since), failed = ended.filter((j) => j.state === "failed").length;
  since = 0;
  if (win.isFocused() || !ended.length || s.jobs.some((j) => j.state === "paused") || !Notification.isSupported()) return;
  const n = new Notification({ title: failed ? "Transfers ended with errors" : "Transfers finished", body: failed ? `${failed} of ${ended.length} files failed.` : `${ended.length} ${ended.length === 1 ? "file" : "files"} done.` });
  n.on("click", () => { win?.show(); win?.focus(); });
  n.show();
}

function start(): void {
  // One number for this app and the console pack that comes with it: the pack's.
  const helperDir = app.isPackaged ? join(process.resourcesPath, "plugin") : join(here, "..", "..", "plugin");
  const version = readFileSync(join(helperDir, "VERSION"), "utf8").trim();
  app.setAboutPanelOptions({ applicationName: "nx2upload", applicationVersion: version, version: "" });
  const logDir = join(app.getPath("userData"), "logs");
  logTo(logDir);
  log("---- app starts", { version, packaged: app.isPackaged, system: `${process.platform} ${process.getSystemVersion()} ${process.arch}`, electron: process.versions.electron, node: process.versions.node });
  process.on("uncaughtExceptionMonitor", (e) => log("UNCAUGHT", errorOf(e)));
  process.on("unhandledRejection", (e) => log("UNHANDLED", errorOf(e)));
  app.on("render-process-gone", (_e, _w, d) => log("WINDOW CRASHED", { reason: d.reason, exitCode: d.exitCode }));
  app.on("child-process-gone", (_e, d) => log("process gone", { type: d.type, reason: d.reason, exitCode: d.exitCode }));
  const icon = join(here, "..", "ui", "icon.png");
  app.dock?.setIcon(icon); // also when packaged: macOS keeps showing an old icon after an update
  const core = createApi({
    dataDir: app.getPath("userData"), downloads: app.getPath("downloads"), documents: app.getPath("documents"), home: app.getPath("home"), version, logDir,
    helperDir, shell: shellOf(join(here, "..", "..")), copy: thisCopy(app.isPackaged, process.platform, process.execPath, process.env), quit: () => app.quit(),
    saveAs: async (name) => {
      const ext = extname(name).slice(1);
      const r = await dialog.showSaveDialog(win!, { defaultPath: join(saveDir ?? app.getPath("downloads"), name), filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [] });
      if (r.canceled || !r.filePath) return null;
      saveDir = dirname(r.filePath);
      return r.filePath;
    },
    pick: async (kind) => { const r = await dialog.showOpenDialog(win!, { properties: kind === "folder" ? ["openDirectory"] : ["openFile", "multiSelections"] }); return r.canceled ? [] : r.filePaths; },
    startDrag: (files) => win?.webContents.startDrag({ file: files[0], files, icon: nativeImage.createFromPath(icon).resize({ width: 48 }) }),
    shrinkIcon: (b) => {
      const i = nativeImage.createFromBuffer(b), png = b.toString("latin1", 1, 4) === "PNG";
      if (i.isEmpty()) return null;
      if (i.getSize().width <= 256 && b.length <= 48 * 1024) return b;
      const s = i.getSize().width > 256 ? i.resize({ width: 256, quality: "best" }) : i;
      return png ? s.toPNG() : s.toJPEG(85); // a PNG can be transparent
    },
    shrinkPicture: (b, width = 256) => { const i = nativeImage.createFromBuffer(b); return i.isEmpty() ? null : (i.getSize().width > width ? i.resize({ width, quality: "best" }) : i).toJPEG(88); },
    openLink: async (url) => { await shell.openExternal(url); }, // checked by the API: https only
    cable: () => (process.env.NX2_USB_TCP ? tcpCable(Number(process.env.NX2_USB_TCP)) : usbCable(here)),
    openPath: async (p) => { await mkdir(p, { recursive: true }); const e = await shell.openPath(p); if (e) throw new Error(e); },
  }, (s) => { if (win && !win.isDestroyed()) win.webContents.send("nx2:state", s); show(s); });

  protocol.handle(CLIP_SCHEME, (r) => core.clip(r.url, r.headers.get("range")));
  session.defaultSession.setPermissionRequestHandler((_w, p, cb) => cb(p === "clipboard-sanitized-write")); // the buttons that copy; reading stays refused
  ipcMain.handle("nx2:call", async (ev, method: unknown, args: unknown) => {
    if (ev.senderFrame?.url.split("#")[0] !== pageUrl) throw new Error("refused");
    if (typeof method !== "string" || !Object.hasOwn(core.api, method) || !Array.isArray(args)) throw new Error("unknown call");
    const t0 = Date.now(), quiet = QUIET.has(method);
    const say = (end: Record<string, unknown>): void => log(`app ${method}`, { ...(PRIVATE.has(method) ? {} : { args }), ms: Date.now() - t0, ...end });
    if (!quiet && !PRIVATE.has(method)) log(`app ${method} starts`, { args });
    try { const ok = await (core.api as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](...(args as unknown[])); if (!quiet) say({ done: true }); return { ok }; } catch (e) { say(errorOf(e)); return { error: explain(e), name: (e as Error).name }; }
  });
  setInterval(() => { if (core.canPoll()) { void core.refresh(); core.poll(); } }, 15_000);

  const open = (): void => {
    win = new BrowserWindow({
      width: 1180, height: 760, minWidth: 820, minHeight: 540, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? "#17191c" : "#f4f5f6", title: `nx2upload - ${version}`, ...(process.platform === "linux" ? { icon } : {}),
      webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, additionalArguments: [`--user-language=${app.getPreferredSystemLanguages()[0] ?? app.getLocale()}`] },
    });
    win.on("page-title-updated", (e) => e.preventDefault()); // the page's own title has no version
    win.once("ready-to-show", () => win?.show());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.on("closed", () => { log("window closed"); if (process.platform !== "darwin") closeUsbWindow(); }); // the hidden window alone must not keep the app open
    win.webContents.on("console-message", (e) => { if (e.level === "warning" || e.level === "error") log(`page ${e.level}`, { message: e.message, line: e.lineNumber }); });
    void win.loadFile(page);
  };
  // No Reload: it would throw away what is open. The page handles that shortcut as Refresh.
  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { label: "View", submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] }, { role: "windowMenu" }]) : null);
  open();
  // After the page: a question of macOS about the folders must not hold up the window.
  win!.webContents.once("did-finish-load", () => void core.moveFolders());
  setTimeout(() => void core.moveFolders(), 15_000).unref(); // also when the page is slow
  core.startUsb();
  if (app.isPackaged) core.watchUpdates();
  app.on("activate", () => { if (!win || win.isDestroyed()) open(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

  let leaving = false;
  app.on("before-quit", (e) => {
    if (leaving) return;
    e.preventDefault();
    if (core.busy() && dialog.showMessageBoxSync({ type: "question", message: core.replacing() ? "Files of kaiHEN or a mod are being changed on the SD card." : "Transfers are still running.", detail: core.replacing() ? "Quitting now can leave them incomplete. Stay until it is done." : "They pause now and can resume next time.", buttons: ["Quit", "Stay"], defaultId: 1, cancelId: 1 }) === 1) return;
    leaving = true;
    log("---- app ends");
    void core.shutdown().finally(() => app.quit());
  });
}
