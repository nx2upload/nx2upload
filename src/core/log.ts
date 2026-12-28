// The app's log file: every call, every command to the console, every transfer step. It stays on this
// computer. Passwords, tokens and file contents are never written to it. Logging must not break
// anything, so its own errors are swallowed. Every line goes through wipe.ts first.
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wipe } from "./wipe.js";

const MAX = 20 * 1024 * 1024, KEEP = 10;
let dir: string | null = null, size = 0;
const muted = new AsyncLocalStorage<true>();
/** Runs f without writing its steps down: watching a log must not make it longer. */
export const quietly = <T>(f: () => Promise<T>): Promise<T> => muted.run(true, f);
const file = (): string => join(dir!, "nx2upload.log");

export function logTo(folder: string): void {
  try { mkdirSync(folder, { recursive: true, mode: 0o700 }); dir = folder; size = 0; try { size = statSync(file()).size; } catch { /* the first run */ } } catch { dir = null; }
}
/** Logs from before 0.0.18 still named the account and addresses. Done once, when the names to look for are known. */
export function cleanLogs(): void {
  const folder = dir;
  if (!folder) return;
  const mark = join(folder, ".wiped");
  if (existsSync(mark)) return;
  for (const n of readdirSync(folder).filter((x) => /^nx2upload.*\.log$/.test(x))) {
    writeFileSync(join(folder, n + ".new"), wipe(readFileSync(join(folder, n), "utf8")), { mode: 0o600 });
    renameSync(join(folder, n + ".new"), join(folder, n));
  }
  writeFileSync(mark, "");
  size = 0;
  try { size = statSync(file()).size; } catch { /* no log yet */ }
}
/** Local date and time, the same form as in the console's logs. */
export function stamp(d = new Date()): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}
/** This run's log file and the one before it, for an export. */
export function logText(): string {
  if (!dir) return "";
  const old = readdirSync(dir).filter((x) => /^nx2upload .+\.log$/.test(x)).sort().slice(-1);
  return [...old, "nx2upload.log"].map((n) => { try { return readFileSync(join(dir!, n), "utf8"); } catch { return ""; } }).join("");
}
const short = (v: unknown): unknown => (typeof v === "string" ? (v.length > 400 ? `${v.slice(0, 400)}…(${v.length})` : v) : v);
export function log(what: string, data?: Record<string, unknown>): void {
  if (!dir || muted.getStore()) return;
  try {
    const line = `${stamp()} ${wipe(`${what}${data ? " " + JSON.stringify(data, (_k, v: unknown) => short(v)) : ""}`)}\n`;
    if (size + line.length > MAX) {
      renameSync(file(), join(dir, `nx2upload ${new Date().toISOString().replace(/[:.]/g, "-")}.log`));
      size = 0;
      for (const n of readdirSync(dir).filter((x) => /^nx2upload .+\.log$/.test(x)).sort().slice(0, -KEEP)) rmSync(join(dir, n));
    }
    appendFileSync(file(), line, { mode: 0o600 });
    size += Buffer.byteLength(line);
  } catch { /* a full disk must not stop a transfer */ }
}
export const errorOf = (e: unknown): Record<string, unknown> => { const x = e as Error & { code?: unknown; status?: unknown }; return { error: x?.message ?? String(e), type: x?.name, code: x?.code ?? x?.status, stack: x?.stack?.split("\n").slice(1, 6).map((l) => l.trim()).join(" | ") }; };
