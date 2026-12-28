// Shows Markdown from the SD card. It builds elements, never HTML from the file, and loads nothing:
// pictures become their description, and links open in the browser only when clicked.
import type { ReactNode } from "react";

type Open = (url: string) => void;
// Every repeat has a limit, so that no file can keep the window busy.
const PIC = String.raw`!\[([^\]\n]{0,300})\]\([^()\n]{0,500}\)`;
const INLINE = new RegExp([
  String.raw`(?<!${"`"})(${"`"}{1,3})(?!${"`"})([^\n]{1,1000}?)(?<!${"`"})\1(?!${"`"})`, PIC,
  String.raw`\[((?:!\[[^\]\n]{0,300}\]\([^()\n]{0,500}\)|[^\]\[]){1,500})\]\(<?([^)\s>]{1,2000})>?(?:[ \t][^)\n]{0,300})?\)`,
  String.raw`\*\*(?=[^\s*])([^\n]{1,600}?)(?<=[^\s*]|[^*]\*)\*\*(?!\*)`, String.raw`(?<!\w)__(?=[^\s_])([^\n]{1,600}?)(?<=[^\s_])__(?!\w)`, String.raw`~~([^~\n]{1,600})~~`,
  String.raw`\*(?=[^\s*])([^*]{1,600})(?<=\S)\*`, String.raw`(?<!\w)_(?=[^\s_])([^_]{1,600})(?<=\S)_(?!\w)`,
  String.raw`<(https?:\/\/[^>\s]{1,2000})>`, String.raw`(https?:\/\/[^\s<>()]{1,2000}[^\s<>().,;:!?'"])`].join("|"));
const LONG = 20_000;

function inline(text: string, open: Open, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text, key = 0;
  const put = (s: string): void => { if (s) out.push(s.replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, "$1")); };
  const link = (url: string, body: ReactNode): ReactNode => /^https?:\/\//i.test(url) ? <button key={key++} type="button" className="link" title={url} onClick={() => open(url)}>{body}</button> : <span key={key++} title={url}>{body}</span>;
  while (rest) {
    const m = depth < 6 && rest.length < LONG ? INLINE.exec(rest) : null;
    if (!m) { put(rest); break; }
    if (rest[m.index - 1] === "\\") { put(rest.slice(0, m.index - 1)); out.push(rest[m.index]); rest = rest.slice(m.index + 1); continue; }
    put(rest.slice(0, m.index));
    const sub = (s: string): ReactNode[] => inline(s, open, depth + 1);
    if (m[1]) out.push(<code key={key++}>{m[2].trim()}</code>);
    else if (m[3] !== undefined) out.push(m[3] && <span key={key++} className="dim">[{m[3]}]</span>);
    else if (m[4] !== undefined) out.push(link(m[5], sub(m[4])));
    else if (m[6] ?? m[7]) out.push(<strong key={key++}>{sub((m[6] ?? m[7])!)}</strong>);
    else if (m[8]) out.push(<s key={key++}>{sub(m[8])}</s>);
    else if (m[9] ?? m[10]) out.push(<em key={key++}>{sub((m[9] ?? m[10])!)}</em>);
    else out.push(link((m[11] ?? m[12])!, (m[11] ?? m[12])!));
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: "\u00a0", copy: "\u00a9" };
/** HTML inside Markdown: keeps the text, drops the tags. */
const plain = (s: string): string => s.split(/(`[^`]*`)/).map((x, i) => i % 2 ? x : x.replace(/<br\s*\/?>/gi, " ").replace(/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi, "").replace(/&(amp|lt|gt|quot|nbsp|copy);/g, (_, n: string) => ENTITY[n])).join("");
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/, RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/, HEAD = /^ {0,3}(#{1,6})\s+(.*)$/, FENCE = /^\s*(`{3,}|~{3,})/;
const cells = (l: string): string[] => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());

function blocks(lines: string[], open: Open, depth = 0): ReactNode[] {
  const out: ReactNode[] = [], text = (s: string): ReactNode[] => inline(plain(s), open);
  for (let i = 0; i < lines.length; ) {
    const l = lines[i], key = i, fence = FENCE.exec(l);
    if (!l.trim()) { i++; continue; }
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !(lines[i].trim().startsWith(fence[1]) && /^[`~]+$/.test(lines[i].trim())); i++) body.push(lines[i]);
      i++;
      out.push(<pre key={key}>{body.join("\n")}</pre>);
      continue;
    }
    const h = HEAD.exec(l);
    if (h) { const T = `h${Math.min(6, h[1].length + 1)}` as "h2"; out.push(<T key={key}>{text(h[2].trimEnd().replace(/ #{1,6}$/, "").trimEnd())}</T>); i++; continue; }
    if (RULE.test(l)) { out.push(<hr key={key} />); i++; continue; }
    if (/^\s*>/.test(l) && depth < 8) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*> ?/, ""));
      out.push(<blockquote key={key}>{blocks(body, open, depth + 1)}</blockquote>);
      continue;
    }
    if (l.includes("|") && /^[\s|:-]+$/.test(lines[i + 1] ?? "") && lines[i + 1].includes("-")) {
      const head = cells(l), rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
      out.push(<div key={key} className="wide-table"><table><thead><tr>{head.map((c, k) => <th key={k}>{text(c)}</th>)}</tr></thead><tbody>{rows.map((r, n) => <tr key={n}>{head.map((_, k) => <td key={k}>{text(r[k] ?? "")}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    const item = ITEM.exec(l);
    if (item && depth < 8) {
      const at = item[1].length, numbered = /\d/.test(item[2]), items: string[][] = [];
      for (; i < lines.length; i++) {
        const m = ITEM.exec(lines[i]), pad = /^\s*/.exec(lines[i])![0].length;
        if (m && pad <= at + 1 && /\d/.test(m[2]) === numbered) items.push([m[3]]);
        else if (!lines[i].trim()) { const next = lines[i + 1] ?? ""; if (!next.trim() || (/^\s*/.exec(next)![0].length <= at && !ITEM.test(next))) break; items.at(-1)!.push(""); }
        else if (pad > at) items.at(-1)!.push(lines[i].slice(Math.min(pad, at + 2)));
        else if (m || HEAD.test(lines[i]) || FENCE.test(lines[i]) || !items.at(-1)!.at(-1)) break;
        else items.at(-1)!.push(lines[i]);
      }
      const L = numbered ? "ol" : "ul";
      out.push(<L key={key} {...(numbered ? { start: Number.parseInt(item[2], 10) } : {})}>{items.map((b, n) => { const box = /^\[([ xX])\]\s+/.exec(b[0]); if (box) b = [b[0].slice(box[0].length), ...b.slice(1)]; return <li key={n}>{box && (box[1] === " " ? "\u2610 " : "\u2611 ")}{b.length === 1 ? text(b[0]) : blocks(b, open, depth + 1)}</li>; })}</L>);
      continue;
    }
    const para = [l];
    for (i++; i < lines.length && lines[i].trim() && !HEAD.test(lines[i]) && !FENCE.test(lines[i]) && !RULE.test(lines[i]) && !/^\s*>/.test(lines[i]) && !ITEM.test(lines[i]); i++) {
      if (/^\s*=+\s*$/.test(lines[i])) break;
      para.push(lines[i]);
    }
    const under = i < lines.length && (/^\s*=+\s*$/.test(lines[i]) || /^\s*-{2,}\s*$/.test(lines[i])) ? lines[i++].trim()[0] : "", body = text(para.join("\n"));
    if (under) out.push(under === "=" ? <h2 key={key}>{body}</h2> : <h3 key={key}>{body}</h3>);
    else if (body.some((x) => typeof x !== "string" ? x : x.trim())) out.push(<p key={key}>{body}</p>);
  }
  return out;
}
function comments(s: string): string {
  let out = "", at = 0;
  for (let a: number, b: number; (a = s.indexOf("<!--", at)) >= 0 && (b = s.indexOf("-->", a)) >= 0; at = b + 3) out += s.slice(at, a);
  return out + s.slice(at);
}
export function Markdown({ text, open }: { text: string; open: Open }) {
  return <div className="prose" tabIndex={0}>{blocks(comments(text.replace(/^\ufeff/, "")).replace(/\r\n?/g, "\n").replaceAll("\t", "    ").split("\n"), open)}</div>;
}
