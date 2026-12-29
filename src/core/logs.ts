// The live log: hands out what was added to a log file since the last look. The reader keeps its place
// (where it stopped, and the last bytes before that), so a log that was started over is noticed.
import { open } from "node:fs/promises";
import { wipe } from "./wipe.js";
import { EntryType, RemoteError, Transport } from "../transport/types.js";

export interface LogSource { id: string; name: string }
export interface LogPlace { at: number; mark: string }
/** text: whole lines. rest: a last line that may still grow. fresh: show this instead of what was there. */
export interface LogPart { text: string; rest: string; fresh: boolean; place: LogPlace; missing: boolean }
export const APP_LOG = "app";
const FIXED: Array<[string, string]> = [
  ["/switch/nx2upload/data/helper.log", "Helper"], ["/switch/nx2upload/data/app.log", "Companion"], ["/kaihen/plugin-status.txt", "kaiHEN plugins"],
  ["/kaihen/kaicheat/log.txt", "KaiCheat"], ["/kaihen/layeredfs/status.txt", "Mods (LayeredFS)"],
];
const PLAYED = /^\/nx2-flow\/([0-9a-f]{16})\/(log|crash)\.txt$/i;
const FIRST = 128 * 1024, STEP = 256 * 1024, MARK = 64;

/** The logs that are on the card now. name: what a game is called. */
export async function cardLogs(t: Transport, name: (id: string) => Promise<string>): Promise<LogSource[]> {
  const out: LogSource[] = [], is = async (p: string): Promise<boolean> => { try { return (await t.stat(p)).type === EntryType.File; } catch (e) { if (busy(e)) return true; throw e; } };
  for (const [id, n] of FIXED) if (await is(id)) out.push({ id, name: n });
  if ((await t.stat("/nx2-flow")).type === EntryType.Dir) for (const e of await t.list("/nx2-flow")) {
    if (e.type !== EntryType.Dir || !/^[0-9a-f]{16}$/i.test(e.name)) continue;
    for (const [f, what] of [["log", "played"], ["crash", "crash"]]) { const id = `/nx2-flow/${e.name}/${f}.txt`; if (await is(id)) out.push({ id, name: `${(await name(e.name)) || e.name} (${what})` }); }
  }
  return out;
}
export const isCardLog = (id: string): boolean => FIXED.some(([p]) => p === id) || PLAYED.test(id);

export async function tail(size: number, read: (at: number, n: number) => Promise<Buffer>, last: LogPlace | null): Promise<LogPart> {
  const mark = Buffer.from(last?.mark ?? "", "base64");
  let from = last?.at ?? 0, b: Buffer = Buffer.alloc(0), fresh = !last;
  if (last && last.at <= size && mark.length <= last.at) {
    const start = last.at - mark.length, got = size > start ? await read(start, Math.min(STEP + mark.length, size - start)) : b;
    if (got.subarray(0, mark.length).equals(mark)) b = got.subarray(mark.length); else fresh = true;
  } else fresh = true;
  if (fresh) {
    from = Math.max(0, size - FIRST);
    b = size ? await read(from, size - from) : Buffer.alloc(0);
    const cut = from ? b.indexOf(10) + 1 : 0; // the first line may be half of one
    from += cut; b = b.subarray(cut);
  }
  let end = b.lastIndexOf(10) + 1;
  if (!end && b.length >= STEP) end = b.length; // one endless line
  const done = b.subarray(0, end), before = fresh ? done : Buffer.concat([mark, done]);
  return { text: wipe(done.toString("utf8")), rest: wipe(b.subarray(end).toString("utf8")), fresh, missing: false, place: { at: from + end, mark: before.subarray(-MARK).toString("base64") } };
}
export async function cardTail(t: Transport, id: string, last: LogPlace | null): Promise<LogPart> {
  if (!isCardLog(id)) throw new Error("This is not a log.");
  for (let n = 0; ; n++) try { return await cardTailOnce(t, id, last); } catch (e) { if (!busy(e) || n >= 5) throw e; await new Promise((r) => setTimeout(r, 100)); }
}
/** The console is writing to the file at this moment. Its code for that is EBUSY. */
const busy = (e: unknown): boolean => e instanceof RemoteError && e.status === 16;
async function cardTailOnce(t: Transport, id: string, last: LogPlace | null): Promise<LogPart> {
  const s = await t.stat(id);
  if (s.type !== EntryType.File) return { text: "", rest: "", fresh: true, missing: true, place: { at: 0, mark: "" } };
  return tail(s.size, (at, n) => t.readRange(id, at, n), last);
}
export async function fileTail(path: string, last: LogPlace | null): Promise<LogPart> {
  const f = await open(path, "r");
  try { return await tail((await f.stat()).size, async (at, n) => { const b = Buffer.alloc(n), r = await f.read(b, 0, n, at); return b.subarray(0, r.bytesRead); }, last); } finally { await f.close(); }
}
