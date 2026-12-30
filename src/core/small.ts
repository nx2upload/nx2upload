// Small updates: only this app's own part, for a copy that has the same Electron and packaging already.
// The file is Brotli over one line of JSON (Head) and then the files, one after the other.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { brotliDecompress } from "node:zlib";

const run = promisify(execFile), open = promisify(brotliDecompress);
const MOST = 200 << 20; // unpacked; more than this is no update of ours

/** integrity: the hash that Info.plist holds for app.asar. */
export interface Head { v: 1; version: string; shell: string; integrity: string; files: Array<{ path: string; size: number; sha256: string }> }
export interface Small { head: Head; files: Map<string, Buffer> }

/** Which Electron and packaging this copy was built with: scripts/small.mjs writes it. Two copies with the same one differ only in what a small update brings. */
export function shellOf(root: string): string | null {
  try { const s = (JSON.parse(readFileSync(join(root, "dist", "shell.json"), "utf8")) as { shell?: unknown }).shell; return typeof s === "string" && /^[0-9a-f]{12}$/.test(s) ? s : null; } catch { return null; }
}
export const smallName = (os: "mac" | "win", shell: string): string => `-${os}-small-${shell}.br`;

const PATH = /^(app\.asar|plugin\/(kaicheat\/)?[A-Za-z0-9][A-Za-z0-9._-]*)$/;
/** Everything is checked before a file is written. */
export async function readSmall(packed: Buffer, version: string, shell: string): Promise<Small> {
  const b = await open(packed, { maxOutputLength: MOST }), end = b.indexOf(10);
  const head = JSON.parse(b.toString("utf8", 0, end)) as Head;
  if (head.v !== 1 || head.version !== version || head.shell !== shell || !/^[0-9a-f]{64}$/.test(head.integrity) || !Array.isArray(head.files)) throw new Error("The small update is for a different copy.");
  const files = new Map<string, Buffer>();
  let at = end + 1;
  for (const f of head.files) {
    const d = b.subarray(at, at + f.size);
    if (!PATH.test(f.path) || files.has(f.path) || !Number.isSafeInteger(f.size) || f.size < 0 || d.length !== f.size || createHash("sha256").update(d).digest("hex") !== f.sha256) throw new Error("The small update is damaged.");
    files.set(f.path, d);
    at += f.size;
  }
  if (at !== b.length || !files.has("app.asar") || !files.has("plugin/VERSION")) throw new Error("The small update is damaged.");
  return { head, files };
}
/** Writes the files into a new folder and reads them back. */
async function put(s: Small, dir: string): Promise<void> {
  for (const [p, d] of s.files) {
    await mkdir(dirname(join(dir, p)), { recursive: true });
    await writeFile(join(dir, p), d, { flag: "wx" });
    if (!(await readFile(join(dir, p))).equals(d)) throw new Error("The disk did not keep the update.");
  }
}

/** A copy of the app with the new part in it, signed again as this kind of app is: without a certificate. The app itself is only read. */
export async function smallMac(app: string, s: Small, dir: string): Promise<string> {
  const fresh = join(dir, "small", "nx2upload.app"), res = join(fresh, "Contents", "Resources"), plist = join(fresh, "Contents", "Info.plist");
  await mkdir(dirname(fresh), { recursive: true });
  await run("/bin/cp", ["-cRp", app, fresh]); // shares the blocks with the old one where the disk can do that
  await rm(join(res, "app.asar"));
  await rm(join(res, "plugin"), { recursive: true });
  await put(s, res);
  for (const k of ["CFBundleShortVersionString", "CFBundleVersion"]) await run("/usr/bin/plutil", ["-replace", k, "-string", s.head.version, plist]);
  await run("/usr/bin/plutil", ["-replace", "ElectronAsarIntegrity", "-json", JSON.stringify({ "Resources/app.asar": { algorithm: "SHA256", hash: s.head.integrity } }), plist]);
  await run("/usr/bin/xattr", ["-cr", fresh]); // codesign refuses what Finder may have added
  await run("/usr/bin/codesign", ["--force", "--sign", "-", "--preserve-metadata=identifier,entitlements,flags", fresh]);
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", fresh]);
  return fresh;
}

/** Windows: runs a PowerShell script that goes on when this program ends. PowerShell ends at once without a console, which is what
 *  "detached" gives it, and a normal child is closed together with this app. So a short-lived one starts the real one in a hidden window. */
export async function afterwards(script: string, vars: Record<string, string>, cwd: string): Promise<void> {
  const start = "$ErrorActionPreference = 'Stop'; Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"Invoke-Expression $env:NX2_SCRIPT\"'";
  const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(start, "utf16le").toString("base64")], { stdio: "ignore", windowsHide: true, cwd, env: { ...process.env, ...vars, NX2_SCRIPT: script } });
  await new Promise<void>((ok, bad) => { p.once("error", bad); p.once("exit", (code) => { if (code === 0) ok(); else bad(new Error("Windows did not start the program that puts the update in place.")); }); });
}

// Windows keeps the files of a running program locked, so this runs after it has closed. What cannot be finished is put back.
// The old version then opens again, and the file "failed" makes it use the whole download from then on.
const SWAP = `
$ErrorActionPreference = 'Stop'; $r = $env:NX2_RES; $n = Join-Path $env:NX2_DIR 'new'; $o = Join-Path $env:NX2_DIR 'old'
if ($env:NX2_PID -ne '0') { Wait-Process -Id $env:NX2_PID -ErrorAction SilentlyContinue }
$moved = @(); $placed = @()
try {
  New-Item -ItemType Directory -Force $o | Out-Null
  foreach ($f in 'app.asar', 'plugin') {
    for ($i = 0; ; $i++) { try { Move-Item -LiteralPath (Join-Path $r $f) -Destination (Join-Path $o $f); break } catch { if ($i -ge 40) { throw }; Start-Sleep -Milliseconds 250 } }
    $moved += $f
    Move-Item -LiteralPath (Join-Path $n $f) -Destination (Join-Path $r $f)
    $placed += $f
  }
  Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' -ErrorAction SilentlyContinue | Where-Object { ([string]$_.GetValue('UninstallString')).IndexOf((Split-Path $env:NX2_EXE), [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Set-ItemProperty -LiteralPath $_.PSPath -Name DisplayVersion -Value $env:NX2_VERSION -ErrorAction SilentlyContinue }
} catch {
  foreach ($f in $placed) { Remove-Item -LiteralPath (Join-Path $r $f) -Recurse -Force -ErrorAction SilentlyContinue }
  foreach ($f in $moved) { Move-Item -LiteralPath (Join-Path $o $f) -Destination (Join-Path $r $f) -Force -ErrorAction SilentlyContinue }
  Set-Content -LiteralPath (Join-Path $env:NX2_DIR 'failed') -Value ([string]$_)
}
if ($env:NX2_OPEN -eq '1') { Start-Process -FilePath $env:NX2_EXE }
if (-not (Test-Path -LiteralPath (Join-Path $env:NX2_DIR 'failed'))) { Remove-Item -LiteralPath $env:NX2_DIR -Recurse -Force -ErrorAction SilentlyContinue }
`;
/** Prepares the new files next to the old ones and starts the program that swaps them once this one has closed. */
export async function smallWindows(exe: string, s: Small, dir: string, pid = process.pid, reopen = true): Promise<void> {
  const res = join(dirname(exe), "resources");
  if (!existsSync(join(res, "app.asar")) || !existsSync(join(res, "plugin"))) throw new Error("This copy has other files than expected.");
  await put(s, join(dir, "new"));
  await afterwards(SWAP, { NX2_PID: String(pid), NX2_EXE: exe, NX2_RES: res, NX2_DIR: dir, NX2_VERSION: s.head.version, NX2_OPEN: reopen ? "1" : "0" }, dirname(dirname(dir)));
}
