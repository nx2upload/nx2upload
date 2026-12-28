// Installs an NSP to the HOME Menu through the helper (plugin/source/titles.c). The files inside
// go to the console unchanged, with Nintendo's signatures, so the system accepts them as it is.
import { open } from "node:fs/promises";
import { basename } from "node:path";
import { Nx2dClient } from "../transport/frame.js";
import { bytes, Part, parts } from "./games.js";

const CONTENT = /^([0-9a-f]{32})(\.cnmt)?\.nca$/i;
export interface InstallPlan { local: string; name: string; bytes: number; meta: Part; contents: Part[]; tik: Part | null; cert: Part | null; warning: string | null }

const idOf = (p: Part): string => CONTENT.exec(p.name)![1].toLowerCase();

/** Reads the table only. Throws with the reason when the file cannot be installed this way. */
export async function planInstall(local: string): Promise<InstallPlan> {
  const name = basename(local);
  if (/\.(nsz|xcz)$/i.test(name)) throw new Error("Compressed dumps cannot be installed yet. Dump it again as NSP.");
  if (/\.xci$/i.test(name)) throw new Error("A game card image is signed for the card only. Dump the game as NSP.");
  if (/\.nup$/i.test(name)) throw new Error("NUP holds unpacked files without Nintendo's signature, so the console refuses them. Dump the game as NSP.");
  if (!/\.nsp$/i.test(name)) throw new Error("This is not an NSP.");
  const f = await open(local, "r");
  try {
    const list = await parts(f, "nsp", (await f.stat()).size);
    if (list.some((p) => /\.ncz$/i.test(p.name))) throw new Error("Compressed dumps cannot be installed yet. Dump it again as NSP.");
    const nca = list.filter((p) => CONTENT.test(p.name)), metas = nca.filter((p) => /\.cnmt\.nca$/i.test(p.name));
    const tik = list.filter((p) => /\.tik$/i.test(p.name)), cert = list.filter((p) => /\.cert$/i.test(p.name));
    if (list.some((p) => /\.nca$/i.test(p.name) && !CONTENT.test(p.name))) throw new Error("Its files have other names than the console needs. Dump it again.");
    if (!metas.length) throw new Error("It has no content list (.cnmt.nca), so the console cannot install it.");
    if (metas.length > 1 || tik.length > 1) throw new Error("It holds several titles. Dump the game, its update and its DLC as separate files.");
    if (new Set(nca.map(idOf)).size !== nca.length) throw new Error("It holds the same file twice.");
    if (tik.length && !cert.length) throw new Error("Its ticket has no certificate. Dump it again.");
    if ([...tik, ...cert].some((p) => p.size > 0x4000)) throw new Error("Its ticket is damaged. Dump it again.");
    // Titles bought in the eShop can have a ticket that works on the buyer's console only.
    const personal = tik.length === 1 && tik[0].size >= 0x2c0 && (await bytes(f, tik[0].at, 0x2c0))[0x281] === 1;
    return { warning: personal ? "Its ticket is for one console. It works only on the console that bought it." : !tik.length ? "It has no ticket. Dumps from a game card, or converted ones, can lack Nintendo's signature: the console may refuse this file or not start the game." : null, local, name: name.replace(/\.nsp$/i, ""), bytes: nca.reduce((n, p) => n + p.size, 0), meta: metas[0], contents: [metas[0], ...nca.filter((p) => p !== metas[0])], tik: tik[0] ?? null, cert: tik.length ? cert[0] : null };
  } finally { await f.close(); }
}

export interface InstallResult { id: string; app: string; version: number; type: number }
/** The connection is used for nothing else: when it ends, the helper deletes what it got. */
export async function installTitle(t: Nx2dClient, p: InstallPlan, storage: number, progress: (done: number) => void, signal: AbortSignal): Promise<InstallResult> {
  const f = await open(p.local, "r");
  try {
    // A cut in UTF-8 text is mended by the console's own limit of 127 bytes, so stay below it.
    await t.titleBegin(storage, p.bytes, [...p.name].slice(0, 40).join(""));
    let base = 0;
    for (const c of p.contents) {
      signal.throwIfAborted();
      const read = async function* (): AsyncGenerator<Buffer> {
        for (let at = 0; at < c.size;) { const n = Math.min(1 << 20, c.size - at); yield await bytes(f, c.at + at, n); at += n; }
      };
      await t.titleContent(idOf(c), c.size, read(), (n) => progress(base + n), signal);
      progress((base += c.size));
    }
    if (p.tik && p.cert) await t.titleTicket(await bytes(f, p.tik.at, p.tik.size), await bytes(f, p.cert.at, p.cert.size));
    signal.throwIfAborted();
    return await t.titleCommit(idOf(p.meta)); // short, and not cut off: the console finishes or undoes it
  } catch (e) {
    await t.titleAbort().catch(() => {}); // a closed connection has the same effect
    throw e;
  } finally { await f.close(); }
}
