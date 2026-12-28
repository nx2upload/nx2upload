// Takes out of a log what tells who or where someone is: the account and computer name, the home
// folder, network addresses, console and user names, keys. What it leaves are names of games and files.
import { homedir, hostname, userInfo } from "node:os";

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = new Map<string, string>();
let wordsRe: RegExp | null = null;
const addresses = new Map<string, string>();

/** Names that must not appear from now on, for example those of the console's users. */
export function hide(names: Array<string | null | undefined>, as: string): void {
  let more = false;
  for (const n of names) if (n && n.trim().length > 1 && !words.has(n)) { words.set(n, as); more = true; }
  if (more) wordsRe = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...words.keys()].sort((a, b) => b.length - a.length).map(esc).join("|")})(?![\\p{L}\\p{N}])`, "gu");
}
const home = homedir();
const homes = [...new Set([JSON.stringify(home).slice(1, -1), home])].filter((h) => h.length > 3).map((h) => new RegExp(esc(h) + "(?![\\p{L}\\p{N}])", "gu"));
const name = (f: () => string): string => { try { return f(); } catch { return ""; } };
const host = name(hostname);
hide([host, host.replace(/\..*$/, "")], "<computer>");
hide([name(() => userInfo().username)], "<account>");

const address = (a: string): string => {
  if (/^(127\.|0\.0\.0\.0$)/.test(a) || a.split(".").some((x) => Number(x) > 255)) return a;
  if (!addresses.has(a)) addresses.set(a, `<address ${addresses.size + 1}>`);
  return addresses.get(a)!;
};

export function wipe(text: string): string {
  let t = text;
  for (const h of homes) t = t.replace(h, "~");
  t = t
    .replace(/(\/Volumes\/|\/(?:run\/)?media\/[^/"\n]+\/)[^/"\n]+/g, "$1<disk>")
    .replace(/((?:\/|\\)(?:Users|home)(?:\/|\\{1,2}))[^/\\"\s]+/g, "$1<account>")
    .replace(/(\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d )[^/"\n]+?(?=\.zip)/g, "$1<user>") // backups of saves carry the user's name
    .replace(/(https?:\/\/)[^/@\s"]+@/g, "$1")
    .replace(/(https?:\/\/[^\s"?#]+)\?[^\s"]*/g, "$1?…")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>")
    .replace(/SHA256:[A-Za-z0-9+/=]+/g, "<key>")
    .replace(/\b(?:ssh-\w+|ecdsa-\S+) [A-Za-z0-9+/=]{20,}(?: [^"\n]*)?/g, "<key>")
    .replace(/(?<![\w])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![\w])/gi, "<hardware address>")
    .replace(/(?<![\w:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}(?![\w:])|(?<![\w:])(?:fe80|f[cd][0-9a-f]{2}|2[0-9a-f]{3})(?::[0-9a-f]{1,4})*::[0-9a-f:]*(?![\w:])/gi, "<address>")
    .replace(/(?<![\w.])(?:\d{1,3}\.){3}(?:\d{1,3}|x)(?![\w]|\.\d)/g, address);
  t = t.replace(/((?:token|password|passwd|secret|ssid|serial|nickname|psk)["']?\s*[=:]\s*)("[^"]*"|[^\s,}]+)/gi, "$1<removed>");
  return wordsRe ? t.replace(wordsRe, (w) => words.get(w) ?? "<name>") : t;
}
