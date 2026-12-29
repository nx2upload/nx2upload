// Wraps every connection to a console. Two jobs, in one place that no feature can go around:
//  - the floor: what core/guard.ts forbids is refused here too, whatever the caller checked;
//  - the log: each command with its paths, duration and result.
import { checkChange } from "../core/guard.js";
import { errorOf, log } from "../core/log.js";
import { EntryType, type Transport } from "./types.js";

function floor(path: unknown, op: "write" | "remove", mkdir = false): void {
  const v = checkChange(path as string, op); // also refuses anything that is not a plain SD path
  // Creating a folder that must exist is harmless, so for folders only /Nintendo is closed.
  if (v.level === "deny" && !(mkdir && !/^\/nintendo(\/|$)/i.test(path as string))) throw new Error(`Refused: ${path as string}. ${v.reason}`);
}
const RULES: Record<string, (a: unknown[]) => void> = {
  put: (a) => floor(a[0], "write"), mkdir: (a) => floor(a[0], "write", true), del: (a) => floor(a[0], "remove"), discardPartial: (a) => floor(a[0], "write"),
  rename: (a) => { floor(a[0], "remove"); floor(a[1], "write"); }, copy: (a) => floor(a[1], "write"),
};
const QUIET = new Set(["info", "sysinfo"]); // asked every 15 seconds: only their errors are news
const brief = (r: unknown): unknown => (Array.isArray(r) ? `${r.length} entries` : Buffer.isBuffer(r) ? `${r.length} bytes` : r && typeof r === "object" ? r : r);
let count = 0;
const DATA = "/switch/nx2upload/data", BEFORE = "/config/nx2upload"; // before 0.1.3; the new helper moves it when it starts
const ours = (x: unknown): x is string => typeof x === "string" && (x === DATA || x.startsWith(DATA + "/"));


export function watched<T extends Transport>(t: T): T {
  let moved = false;
  /** Whether the helper's files are still where versions before 0.1.3 had them. */
  const old = async (): Promise<boolean> => {
    if (moved || (moved = (await t.stat(DATA)).type !== EntryType.Missing)) return false;
    return (await t.stat(BEFORE)).type === EntryType.Dir;
  };
  const id = ++count;
  return new Proxy(t, {
    get(target, key) {
      const v = Reflect.get(target, key, target) as unknown;
      if (typeof v !== "function" || typeof key !== "string") return v;
      return (...a: unknown[]): unknown => {
        const t0 = Date.now(), args = a.filter((x) => ["string", "number", "boolean"].includes(typeof x)), offset = (a.find((x) => x && typeof x === "object" && "offset" in x) as { offset?: number } | undefined)?.offset;
        const say = (end: Record<string, unknown>): void => log(`${target.kind}#${id} ${key}`, { args, ...(offset ? { offset } : {}), ms: Date.now() - t0, ...end });
        const failed = (e: unknown): never => { say(errorOf(e)); throw e; };
        let r: unknown;
        const run = (x: unknown[]): unknown => (v as (...x: unknown[]) => unknown).apply(target, x);
        try { RULES[key]?.(a); r = a.some(ours) ? old().then((o) => run(o ? a.map((x) => (ours(x) ? BEFORE + x.slice(DATA.length) : x)) : a)) : run(a); } catch (e) { if (RULES[key]) { say(errorOf(e)); return Promise.reject(e as Error); } return failed(e); }
        if (!(r instanceof Promise)) return r;
        if (key === "put" || key === "get") log(`${target.kind}#${id} ${key} starts`, { args, ...(offset ? { offset } : {}) });
        return r.then((x: unknown) => { if (!QUIET.has(key)) say({ result: brief(x) }); return x; }, failed);
      };
    },
    set: (target, key, v) => Reflect.set(target, key, v, target),
  });
}
