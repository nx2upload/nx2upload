// Opens a homebrew app on the console. A background plugin cannot start homebrew, but the console app
// can: it looks for this file twice a second while it is on the screen. It deletes the file when it
// takes the request, or puts "!" and a reason in it. A request that nobody took is withdrawn, so
// nothing opens later by surprise.
import { assertSdPath, EntryType, Transport } from "../transport/types.js";
import { readSmall, writeSmall } from "./files.js";

export const REQUEST = "/switch/nx2upload/data/open.txt";
export type Opened = { state: "opened" } | { state: "closed" } | { state: "refused"; why: string };
export async function openOnConsole(t: Transport, path: string, wait = 6000): Promise<Opened> {
  assertSdPath(path);
  if (!/\.nro$/i.test(path) || /[\r\n"]/.test(path) || Buffer.byteLength(path) > 600) throw new Error("This file cannot be opened on the console.");
  if ((await t.stat(path)).type !== EntryType.File) throw new Error(`${path} is no longer on the SD card.`);
  await writeSmall(t, REQUEST, Buffer.from(`${path}\n`));
  const answer = async (): Promise<Opened | null> => {
    const s = await t.stat(REQUEST);
    if (s.type !== EntryType.File) return { state: "opened" };
    const text = s.size ? (await readSmall(t, REQUEST, 4096).catch((e: Error) => { if (!t.alive) throw e; return Buffer.alloc(0); })).toString("utf8") : "";
    return text.startsWith("!") ? { state: "refused", why: text.slice(1).trim() } : null;
  };
  let r: Opened | null = null;
  for (const end = Date.now() + wait; !r && Date.now() < end;) { await new Promise((f) => setTimeout(f, 300)); r = await answer(); }
  if (r?.state === "opened") return r;
  r ??= await answer(); // taken at the last moment
  if (r?.state !== "opened") await t.del(REQUEST).catch((e: Error) => { if (!t.alive) throw e; });
  return r ?? { state: "closed" };
}
