// Unpacks an archive to a folder on this computer. ZIP is read by the app. Everything else
// (7z, rar, tar and so on) goes through bsdtar, which macOS and Windows bring along as "tar".
// bsdtar is libarchive, the same library that KaiMods uses on the console.
import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { safeLocalName } from "./files.js";
import { unzip } from "./unzip.js";

const run = promisify(execFile);
export const ARCHIVE = /\.(zip|7z|rar|tar|tgz|tar\.(gz|xz|bz2|zst))$/i;
export const MAX_FILES = 20_000, MAX_BYTES = 16 * 1024 ** 3;
const JUNK = /^(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/i;

async function bsdtar(): Promise<string> {
  const win = process.platform === "win32";
  for (const c of win ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")] : ["/usr/bin/bsdtar", "/usr/bin/tar", "bsdtar"]) {
    const v = await run(c, ["--version"]).then((r) => r.stdout, () => "");
    if (/bsdtar|libarchive/i.test(v)) return c;
  }
  throw new Error(win || process.platform === "darwin" ? "This computer's tar cannot open the archive. Unpack it first and choose the folder." : "This archive needs bsdtar (package libarchive-tools or bsdtar). Or unpack it first and choose the folder.");
}

export interface Unpacked { files: number; bytes: number }
/** dir must not exist yet. What does not belong on the card (links, junk, bad names) fails or is left out. */
export async function unpack(archive: string, dir: string, signal?: AbortSignal): Promise<Unpacked> {
  await mkdir(dir, { recursive: true });
  try {
    if (/\.zip$/i.test(archive)) {
      const l = await unzip(archive, dir, (n) => (n.split("/").some((p) => JUNK.test(p)) ? null : n.replaceAll("\\", "/")), signal);
      return { files: l.length, bytes: l.reduce((n, f) => n + f.size, 0) };
    }
    const tar = await bsdtar();
    const { stdout } = await run(tar, ["-tf", archive], { maxBuffer: 64 << 20, signal }).catch((e: Error & { stderr?: string }) => { throw new Error(/passphrase|encrypt/i.test(e.stderr ?? "") ? "The archive has a password." : `The archive cannot be read: ${(e.stderr || e.message).split("\n")[0].slice(0, 200)}`); });
    const names = stdout.split(/\r?\n/).filter(Boolean);
    if (names.length > MAX_FILES) throw new Error("the archive has too many files");
    if (names.some((n) => /^([/\\]|[a-z]:)/i.test(n) || n.split(/[/\\]/).includes(".."))) throw new Error("the archive has unsafe paths");
    // Watches the size while it unpacks, because the archive's own numbers cannot be trusted.
    const stop = new AbortController();
    const both = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    const watch = setInterval(() => void tally(dir).then((t) => { if (t.bytes > MAX_BYTES) stop.abort(); }, () => {}), 1000);
    try { await run(tar, ["-xf", archive, "-C", dir, "--no-same-permissions", "--no-same-owner"], { maxBuffer: 64 << 20, signal: both }); } catch (e) {
      if (stop.signal.aborted) throw new Error("the archive is too large");
      throw signal?.aborted ? e : new Error(`The archive cannot be unpacked: ${((e as { stderr?: string }).stderr || (e as Error).message).split("\n")[0].slice(0, 200)}`);
    } finally { clearInterval(watch); }
    const t = await tally(dir, true);
    if (t.bytes > MAX_BYTES) throw new Error("the archive is too large");
    return t;
  } catch (e) { await rm(dir, { recursive: true, force: true }); throw e; }
}
/** clean: also removes links, special files and junk, and refuses names that the card cannot hold. */
async function tally(dir: string, clean = false): Promise<Unpacked> {
  const out = { files: 0, bytes: 0 };
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (clean && (JUNK.test(e.name) || !(e.isDirectory() || e.isFile()))) { await rm(p, { recursive: true, force: true }); continue; }
    if (clean && safeLocalName(e.name) !== e.name) throw new Error(`the archive has a file name that the SD card cannot hold: ${e.name}`);
    if (e.isDirectory()) { const t = await tally(p, clean); out.files += t.files; out.bytes += t.bytes; } else if (e.isFile()) { out.files++; out.bytes += (await lstat(p)).size; }
  }
  return out;
}
/** The folder whose content is meant: goes into a single top folder that has the archive's name. */
export async function innerFolder(dir: string, archive: string): Promise<string> {
  const l = await readdir(dir, { withFileTypes: true });
  const plain = basename(archive).replace(ARCHIVE, "").toLowerCase();
  return l.length === 1 && l[0].isDirectory() && l[0].name.toLowerCase() === plain ? join(dir, l[0].name) : dir;
}
