// What the app may change on the SD card. "deny" has no override. "confirm" needs an explicit
// yes from the user, naming the path. The helper enforces the deny rules on its side as well.
import { assertSdPath } from "../transport/types.js";

export type Verdict = { level: "ok" } | { level: "confirm" | "deny"; reason: string };
/** Everything of this app on the card, but the helper itself, which kaiHEN starts from /kaihen/plugins. */
const HOME = "/switch/nx2upload";
const KEEP = ["/kaihen", "/kaihen/bin", "/kaihen/plugins", "/switch", "/config", HOME, `${HOME}/data`, `${HOME}/data/trash`];
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + "/");

export function checkChange(path: string, op: "write" | "remove"): Verdict {
  assertSdPath(path);
  const p = path.toLowerCase();
  if (p === "/") return { level: "deny", reason: "The SD root cannot be changed as a whole." };
  if (under(p, "/nintendo")) return { level: "deny", reason: "/Nintendo holds the console's own encrypted content." };
  if (op === "remove" && KEEP.includes(p)) return { level: "deny", reason: `${path} is needed by kaiHEN or the helper.` };
  if (op === "write" && p === "/kaihen") return { level: "deny", reason: "/kaihen cannot be replaced as a whole." };
  if (under(p, "/kaihen")) return { level: "confirm", reason: "kaiHEN starts from this folder. A wrong file here can stop it from starting until you fix the SD card on a computer." };
  if (/^\/[^/]+\.(bin|nro)$/.test(p)) return { level: "confirm", reason: "Files in the SD root can be part of the entry point (bootstrap, hbmenu)." };
  if (op === "remove" && /^\/(jksv|switch\/checkpoint)(\/|$)/.test(p)) return { level: "confirm", reason: "This folder holds save backups." };
  return { level: "ok" };
}

export class NeedsConfirmation extends Error {
  override name = "NeedsConfirmation";
}
export function requireAllowed(path: string, op: "write" | "remove", confirmed: boolean): void {
  const v = checkChange(path, op);
  if (v.level === "deny") throw new Error(`${path}: ${v.reason}`);
  if (v.level === "confirm" && !confirmed) throw new NeedsConfirmation(`${path}: ${v.reason}`);
}
