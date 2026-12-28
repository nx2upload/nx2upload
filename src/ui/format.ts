// Lays out JSON without changing any value: the text is only spaced anew. Parsing and printing it
// would round long numbers (title IDs) and drop repeated keys.
const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g;

export function formatJson(text: string): string {
  const bom = text.startsWith("\ufeff") ? "\ufeff" : "", body = text.slice(bom.length), eol = body.includes("\r\n") ? "\r\n" : "\n";
  try { JSON.parse(body); } catch (e) { throw new Error(`This is not valid JSON: ${where(body, (e as Error).message)}`); }
  const t = body.match(TOKEN) ?? [];
  let out = "", depth = 0;
  const line = (): void => { out += "\n" + "  ".repeat(depth); };
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (x === "{" || x === "[") {
      out += x;
      if (t[i + 1] === "}" || t[i + 1] === "]") out += t[++i]; else { depth++; line(); }
    } else if (x === "}" || x === "]") { depth--; line(); out += x; }
    else if (x === ",") { out += x; line(); }
    else out += x === ":" ? ": " : x;
  }
  return bom + out.replaceAll("\n", eol) + eol;
}
function where(text: string, message: string): string {
  const m = /position (\d+)/.exec(message);
  if (!m) return message;
  const before = text.slice(0, Number(m[1])).split("\n");
  return `see line ${before.length}, column ${before.at(-1)!.length + 1}.`;
}
export const canFormat = (name: string): boolean => /\.json$/i.test(name);
export const canRead = (name: string): boolean => /\.(md|markdown)$/i.test(name) || /^readme$/i.test(name);
