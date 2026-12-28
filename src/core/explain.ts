// Turns the errors of the network and the file system into a sentence with a next step. The code
// stays in brackets, for a problem report. Everything else passes through unchanged.
const RULES: Array<[RegExp, string]> = [
  [/ECONNREFUSED/, "The console is there, but nothing answers on that port. Open the transfer app on the console, or restart kaiHEN if you use a plugin"],
  [/ECONNRESET|EPIPE|socket hang up|other side closed|ECONNABORTED/i, "The console closed the connection. Check that the transfer app is still open and the console is awake"],
  [/ETIMEDOUT|ESOCKETTIMEDOUT/, "The console did not answer in time. Check that it is awake and on the same network"],
  [/EHOSTUNREACH|EHOSTDOWN|ENETUNREACH/, "The console cannot be reached. Check its address and Wi-Fi, and turn off a VPN. On a Mac, also allow this app under Privacy & Security, Local Network"],
  [/ENOTFOUND|EAI_AGAIN/, "That name was not found. Check the internet connection, or use the console's IP address"],
  [/ENOSPC/, "This computer's disk is full. Make room, then try again"],
  [/EACCES|EPERM/, "This computer refused access to the file or folder. Check its permissions, or choose another folder"],
  [/ENOENT/, "The file or folder is no longer on this computer"],
  [/EMFILE|ENFILE/, "Too many files are open on this computer. Close other programs, then try again"],
];
export function explain(e: unknown): string {
  const raw = (e instanceof Error ? e.message : String(e)) || "Something went wrong", code = (e as NodeJS.ErrnoException | null)?.code;
  const all = `${typeof code === "string" ? code : ""} ${raw}`, hit = RULES.find(([re]) => re.test(all));
  // A message that already explains itself keeps its words, even when it quotes a code.
  if (!hit || (/[.!?]\s*$/.test(raw) && raw.includes(" ") && !/^(connect|read|write|E[A-Z]+:)/.test(raw))) return raw;
  return `${hit[1]}. (${hit[0].exec(all)![0]})`;
}
