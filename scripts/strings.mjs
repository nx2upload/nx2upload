// The texts of the window and their translations.
//
// The code holds the English text. Each file in src/locales has one language: {"English text": "translation"}.
// {0}, {1} stand for a name or a number, and may change places. A text without a translation stays English.
//   npm run strings          says what is missing or no longer used; ends with an error when a file is broken
//   npm run strings -- add   also adds the missing texts to every file, with an empty translation
// The build (scripts/bundle.mjs) puts the lookup into the window's code by itself: see transform().
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), ".."), DIR = join(ROOT, "src/locales");
export const LANGS = ["de", "es", "ja", "ko", "zh"];
const json = (f) => JSON.parse(readFileSync(join(DIR, f), "utf8"));
/** Looks like a text, and is none: the names of keys, commands and so on. */
const ignored = () => new Set(json("ignore.json"));

const ATTRS = new Set(["className", "style", "href", "src", "id", "htmlFor", "type", "key", "role", "viewBox", "d", "n", "k", "icon", "fill", "translate", "autoComplete", "allow", "rel", "target"]);
const CALLS = new Set(["querySelector", "querySelectorAll", "closest", "getItem", "setItem", "includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "split", "replace", "replaceAll", "test", "match", "addEventListener", "removeEventListener", "setAttribute", "useKept", "keep", "takeKept", "getElementById", "setData", "getData", "localeCompare", "RegExp", "dispatchEvent", "createElement"]);
const COMPARE = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.InKeyword]);
/** A place where a string is not shown. */
function hidden(n) {
  for (let c = n, p = n.parent; p; c = p, p = p.parent) {
    if (ts.isImportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isTaggedTemplateExpression(p)) return true;
    if (ts.isBinaryExpression(p) && COMPARE.has(p.operatorToken.kind)) return true;
    if (ts.isCaseClause(p) && p.expression === c) return true;
    if ((ts.isPropertyAssignment(p) || ts.isEnumMember(p)) && p.name === c) return true;
    if (ts.isElementAccessExpression(p) && p.argumentExpression === c) return true;
    if (ts.isConditionalExpression(p) && p.condition === c) return true;
    if (ts.isJsxAttribute(p)) return ATTRS.has(p.name.getText());
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) { const f = ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : p.expression.getText(); return CALLS.has(f) || (f === "call" && p.arguments?.[0] === c); }
    if ((ts.isJsxExpression(p) && !ts.isJsxAttribute(p.parent)) || ts.isArrowFunction(p) || ts.isBlock(p)) return false;
  }
  return false;
}
/** One small word can also be the name of a page, an icon or a choice. It is a text only as a part of a longer one: in a template, or between tags. */
const id = (t) => /^[a-z]+$/.test(t);
function part(n) {
  for (let c = n, p = n.parent; p; c = p, p = p.parent) {
    if (ts.isTemplateSpan(p)) return true;
    if (ts.isJsxExpression(p)) return !ts.isJsxAttribute(p.parent);
    if (!(ts.isConditionalExpression(p) && p.condition !== c) && !ts.isParenthesizedExpression(p) && !(ts.isBinaryExpression(p) && !COMPARE.has(p.operatorToken.kind))) return false;
  }
  return false;
}
const letters = (t) => /\p{L}{2}/u.test(t.replace(/\{\d+\}/g, ""));
const looks = (t) => letters(t) && (/[A-Za-z][,.:;!?…]? |^[ ,(]/.test(t.replace(/\{\d+\}/g, "x")) || /^[A-Z][a-z]+(…|\.)?$/.test(t));
const entity = (t) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, "\u00a0").replace(/&quot;/g, "\"");
/** Text between tags as the page shows it: line breaks and what surrounds them are gone. */
const jsxText = (t) => { const l = t.split(/\r?\n/), n = l.length; return entity(l.map((x, i) => { if (i) x = x.trimStart(); if (i < n - 1) x = x.trimEnd(); return x; }).filter((x) => x !== "").join(" ")); };
const hasJsx = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n) || !!ts.forEachChild(n, (c) => hasJsx(c) || undefined);
const template = (n) => n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join("");

/** Walks one file. text(key, place) says whether this text is translated; the result is the file with the lookups. */
export function walk(name, src, text) {
  const sf = ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS), S = JSON.stringify;
  const plain = (n) => { let out = "", at = n.getStart(sf); ts.forEachChild(n, (c) => { const from = c.getStart(sf); if (from < at) return; out += src.slice(at, from) + emit(c); at = c.end; }); return out + src.slice(at, n.end); };
  const children = (list) => {
    let out = "";
    for (let i = 0; i < list.length;) {
      const run = [];
      let j = i;
      for (; j < list.length; j++) { const c = list[j]; if (!ts.isJsxText(c) && !(ts.isJsxExpression(c) && c.expression && !hasJsx(c.expression))) break; run.push(c); }
      if (!run.length) { const c = list[i++]; out += emit(c); continue; }
      let key = "", args = [];
      for (const c of run) { if (ts.isJsxText(c)) key += jsxText(c.text); else if (ts.isStringLiteral(c.expression) && !letters(c.expression.text)) key += c.expression.text; else { key += `{${args.length}}`; args.push(c.expression); } }
      const t = key.trim(), a = key.slice(0, key.length - key.trimStart().length), b = key.trim() ? key.slice(key.trimEnd().length) : "";
      if (letters(t) && run.some((c) => ts.isJsxText(c) && letters(c.text)) && text(t, run[0])) out += (a && `{${S(a)}}`) + (args.length ? `{$x(${[S(t), ...args.map(emit)].join(", ")})}` : `{$t(${S(t)})}`) + (b && `{${S(b)}}`);
      else out += run.map((c) => (ts.isJsxText(c) ? src.slice(c.pos, c.end) : emit(c))).join("");
      i = j;
    }
    return out;
  };
  const emit = (n) => {
    if (ts.isJsxElement(n)) return emit(n.openingElement) + children(n.children) + emit(n.closingElement);
    if (ts.isJsxFragment(n)) return emit(n.openingFragment) + children(n.children) + emit(n.closingFragment);
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && letters(n.text) && !hidden(n) && (!id(n.text) || part(n)) && text(n.text, n)) return ts.isJsxAttribute(n.parent) ? `{$t(${S(n.text)})}` : `$t(${S(n.text)})`;
    if (ts.isTemplateExpression(n) && !hidden(n) && letters(template(n)) && text(template(n), n)) return `$t(${[S(template(n)), ...n.templateSpans.map((s) => emit(s.expression))].join(", ")})`;
    return plain(n);
  };
  return src.slice(0, sf.getStart(sf)) + plain(sf);
}
/** For the build: the file with $t() and $x() (src/ui/i18n.tsx) around every text that some language has. */
export function transform(name, src) {
  known ??= new Set(LANGS.flatMap((l) => Object.keys(json(`${l}.json`))));
  return `import { $t, $x } from "./i18n.js"; ${walk(name, src, (t) => known.has(t))}`;
}
let known;

// The rest of the app sends finished texts to the window: errors, and these fields of its state. The window
// finds their translation by the text (tr() in i18n.tsx).
const FIELDS = new Set(["blocked", "error", "note", "reason", "detail", "what", "why", "warning"]);
function sent(name, src, text) {
  const sf = ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true);
  const put = (n) => { if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (looks(n.text) && n.text.includes(" ")) text(n.text, n); } else if (ts.isTemplateExpression(n)) { if (looks(template(n))) text(template(n), n); } else if (ts.isConditionalExpression(n)) { put(n.whenTrue); put(n.whenFalse); } else if (ts.isBinaryExpression(n)) { put(n.left); put(n.right); } else if (ts.isParenthesizedExpression(n)) put(n.expression); };
  (function see(n) {
    if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText()) && n.arguments) n.arguments.forEach(put);
    if (ts.isPropertyAssignment(n) && FIELDS.has(n.name.getText())) put(n.initializer);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && FIELDS.has(n.left.name.text)) put(n.right);
    ts.forEachChild(n, see);
  })(sf);
}
/** Every text: Map of the text to where it is. */
export function collect() {
  const all = new Map(), skip = ignored(), files = (d, x) => readdirSync(join(ROOT, d)).filter((f) => x.test(f)).map((f) => `${d}/${f}`);
  const add = (f) => (t, n) => { if (!skip.has(t) && !all.has(t)) all.set(t, `${f}:${n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1}`); return false; };
  for (const f of files("src/ui", /\.tsx?$/)) { const put = add(f); walk(f, readFileSync(join(ROOT, f), "utf8"), (t, n) => (ts.isJsxText(n) || ts.isJsxExpression(n) || looks(t) || shownWord(n) ? put(t, n) : false)); }
  for (const f of ["src/core", "src/desktop", "src/transport"].flatMap((d) => files(d, /\.ts$/))) sent(f, readFileSync(join(ROOT, f), "utf8"), add(f));
  return all;
}
/** One small word counts where it is a part of a text: {n === 1 ? "file" : "files"}. */
const shownWord = (n) => { for (let p = n.parent; p; p = p.parent) { if (ts.isJsxAttribute(p)) return false; if (ts.isTemplateSpan(p) || ts.isJsxExpression(p)) return /^[a-z]+( .*)?$/.test(n.text ?? ""); if (!ts.isConditionalExpression(p) && !ts.isParenthesizedExpression(p) && !ts.isBinaryExpression(p)) return false; } return false; };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = collect(), add = process.argv.includes("add"), holes = (t) => (t.match(/\{\d+\}/g) ?? []).sort().join();
  let bad = 0;
  if (process.argv.includes("list")) { for (const [t, at] of all) console.log(`${at}\t${JSON.stringify(t)}`); process.exit(0); }
  for (const l of LANGS) {
    const have = json(`${l}.json`), missing = [...all.keys()].filter((t) => !have[t]), old = Object.keys(have).filter((t) => !all.has(t)), wrong = Object.entries(have).filter(([t, x]) => x && holes(t) !== holes(x));
    console.log(`${l}: ${Object.values(have).filter(Boolean).length} translated, ${missing.length} missing, ${old.length} no longer used`);
    for (const t of missing.slice(0, 20)) console.log(`  missing: ${JSON.stringify(t)} (${all.get(t)})`);
    for (const [t] of wrong) { bad++; console.log(`  the {0} do not match: ${JSON.stringify(t)}`); }
    if (add) writeFileSync(join(DIR, `${l}.json`), JSON.stringify(Object.fromEntries([...all.keys()].map((t) => [t, have[t] ?? ""])), null, 1) + "\n");
  }
  process.exit(bad ? 1 : 0);
}
