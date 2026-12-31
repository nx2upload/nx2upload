// Runs what the window asks for, and notes it in the log. The same for every kind of window.
import { explain } from "../core/explain.js";
import { errorOf, log } from "../core/log.js";

/** Calls that would fill the log, and calls whose arguments are secret or whole texts. */
const QUIET = new Set(["getState", "storeIcon", "captureThumb", "captureStill", "nroLast", "libraryLast", "logTail"]), PRIVATE = new Set(["sw2Password", "agentToken", "agentInfo", "saveText", "writeText"]);

export async function answerCall(api: object, method: unknown, args: unknown): Promise<{ ok: unknown } | { error: string; name: string }> {
  if (typeof method !== "string" || !Object.hasOwn(api, method) || !Array.isArray(args)) throw new Error("unknown call");
  const t0 = Date.now(), quiet = QUIET.has(method);
  const say = (end: Record<string, unknown>): void => log(`app ${method}`, { ...(PRIVATE.has(method) ? {} : { args }), ms: Date.now() - t0, ...end });
  if (!quiet && !PRIVATE.has(method)) log(`app ${method} starts`, { args });
  try { const ok = await (api as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](...(args as unknown[])); if (!quiet) say({ done: true }); return { ok }; } catch (e) { say(errorOf(e)); return { error: explain(e), name: (e as Error).name }; }
}
