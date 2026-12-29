// The language of the window. The translations are in src/locales, one file for each language; the build puts
// $t() and $x() around the texts (scripts/strings.mjs), so the code itself is written in English.
import { createElement, Fragment, ReactNode } from "react";
import type { AppState } from "../desktop/api.js";
import de from "../locales/de.json";
import es from "../locales/es.json";
import ja from "../locales/ja.json";
import ko from "../locales/ko.json";
import zh from "../locales/zh.json";

export type Lang = "en" | "de" | "es" | "ja" | "ko" | "zh";
/** Each language: its short sign in the bar, and its name in its own words. */
export const LANGS: ReadonlyArray<readonly [Lang, string, string]> = [["en", "EN", "English"], ["de", "DE", "Deutsch"], ["es", "ES", "Español"], ["ja", "JP", "日本語"], ["ko", "KR", "한국어"], ["zh", "CN", "简体中文"]];
const FILES: Record<Lang, Record<string, string>> = { en: {}, de, es, ja, ko, zh };
const known = (l: string | null | undefined): Lang | undefined => LANGS.find(([k]) => k === l?.slice(0, 2).toLowerCase())?.[0];
/** What the user chose, or else the first language of the computer. One that has no translation gives English. */
export const LANG: Lang = known(localStorage.getItem("language")) ?? known(window.nx2.language || navigator.language) ?? "en";
document.documentElement.lang = LANG === "zh" ? "zh-Hans" : LANG;
const words = FILES[LANG];

const fill = (t: string, a: unknown[]): string => t.replace(/\{(\d+)\}/g, (_, i: string) => String(a[Number(i)] ?? ""));
/** A text with its {0}, {1} filled in. */
export const $t = (key: string, ...a: unknown[]): string => fill(words[key] || key, a);
/** The same between tags, where what is filled in can be a part of the page. */
export const $x = (key: string, ...a: ReactNode[]): ReactNode => createElement(Fragment, null, ...(words[key] || key).split(/(\{\d+\})/).map((p) => { const m = /^\{(\d+)\}$/.exec(p); return m ? a[Number(m[1])] : p; }));

// A finished text from the rest of the app, such as an error: found by itself, or by the text around its names and numbers.
let shapes: Array<{ key: string; at: RegExp; order: number[]; plain: number }> | null = null;
const seen = new Map<string, string>(), source = new Map<string, string>();
/** The English text of what tr() gave, for code that looks at it. */
export const english = (t: string): string => source.get(t) ?? t;
export function tr(t: string): string {
  if (LANG === "en" || !t || t.length > 2000) return t;
  if (words[t]) { source.set(words[t], t); return words[t]; }
  const had = seen.get(t);
  if (had !== undefined) return had;
  shapes ??= Object.keys(words).filter((k) => words[k] && /\{\d+\}/.test(k)).map((key) => ({ key, plain: key.replace(/\{\d+\}/g, "").replace(/[^A-Za-z]/g, "").length, order: [...key.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])),
    at: new RegExp(`^${key.split(/\{\d+\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`) })).filter((x) => x.plain >= 8).sort((a, b) => b.plain - a.plain);
  let out = t;
  for (const s of shapes) { const m = s.at.exec(t); if (!m) continue; const a: string[] = []; s.order.forEach((n, i) => { a[n] = m[i + 1] === t ? t : tr(m[i + 1]); }); out = fill(words[s.key], a); break; }
  if (seen.size > 2000) { seen.clear(); source.clear(); }
  if (out !== t) source.set(out, t);
  seen.set(t, out);
  return out;
}
// The parts of the app's state that hold such texts. Names, paths and all else stay as they are.
const FIELDS = new Set(["error", "note", "reason", "detail", "what", "why", "warning"]);
export function trState<T>(v: T, depth = 0): T {
  if (LANG === "en" || depth > 6 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return (v.length && typeof v[0] === "object" ? v.map((x) => trState(x as unknown, depth + 1)) : v) as T;
  if (Object.getPrototypeOf(v) !== Object.prototype) return v;
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) o[k] = typeof x === "string" ? (FIELDS.has(k) ? tr(x) : x) : trState(x, depth + 1);
  return o as T;
}
export const onState = (f: (s: AppState) => void): (() => void) => window.nx2.onState((s) => f(trState(s)));

/** The window opens again in this language. */
function speak(l: Lang): void { if (l === LANG) return; localStorage.setItem("language", l); location.reload(); }
/** All languages in one row, for the bar of the Home page. */
export function Languages() {
  return <div className="langs" role="group" aria-label="Language">{LANGS.map(([l, sign, name]) => <button key={l} lang={l} title={name} aria-label={name} aria-pressed={l === LANG} onClick={() => speak(l)}>{sign}</button>)}</div>;
}
