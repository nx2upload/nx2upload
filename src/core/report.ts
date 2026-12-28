// A text for bug reports, without what identifies the user, the network or the console.
export function redact(text: string, known: string[]): string {
  let s = text;
  for (const k of [...known].filter((x) => x && x.length > 2).sort((a, b) => b.length - a.length)) s = s.replaceAll(k, "[removed]");
  return s
    .replace(/\b[0-9a-f]{64}\b/gi, "[key or checksum]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[address]")
    .replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, "[address]")
    .replace(/\bfe80:[0-9a-f:]+/gi, "[address]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[mail]")
    .replace(/([/\\](?:Users|home)[/\\])[^/\\\s"']+/gi, "$1[user]")
    .replace(/\bSHA256:[A-Za-z0-9+/=]{20,}/g, "[key]")
    .replace(/((?:token|password|passwd|secret|ssid|serial|nickname|psk)["']?\s*[=:]\s*)("[^"]*"|\S+)/gi, "$1[removed]");
}
