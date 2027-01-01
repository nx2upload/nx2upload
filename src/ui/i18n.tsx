// The language of the window. The translations are in src/locales, one file for each language; the build puts
// $t() and $x() around the texts (scripts/strings.mjs), so the code itself is written in English.
import { createElement, Fragment, ReactNode, useState } from "react";
import type { AppState } from "../desktop/api.js";
import de from "../locales/de.json";
import es from "../locales/es.json";
import ja from "../locales/ja.json";
import ko from "../locales/ko.json";
import zh from "../locales/zh.json";
import { device } from "../locales/device.js";

export type Lang = "en" | "de" | "es" | "ja" | "ko" | "zh";
/** Each language, with its name in its own words. */
export const LANGS: ReadonlyArray<readonly [Lang, string]> = [["en", "English"], ["de", "Deutsch"], ["es", "Español"], ["ja", "日本語"], ["ko", "한국어"], ["zh", "简体中文"]];
const FILES: Record<Lang, Record<string, string>> = { en: {}, de, es, ja, ko, zh };
const known = (l: string | null | undefined): Lang | undefined => LANGS.find(([k]) => k === l?.slice(0, 2).toLowerCase())?.[0];
/** What the user chose. undefined: the computer's language. */
const chosen = (): Lang | undefined => known(localStorage.getItem("language")), wanted = (): Lang => chosen() ?? known(window.nx2.language || navigator.language) ?? "en";
/** What the user chose, or else the first language of the computer. One that has no translation gives English. */
export const LANG: Lang = wanted();
/** For dates and numbers: the language with the country of the computer, when they go together. */
export const REGION = [window.nx2.language, navigator.language].find((l) => l?.toLowerCase().startsWith(LANG + "-")) ?? LANG;
document.documentElement.lang = LANG === "zh" ? "zh-Hans" : LANG;
const words = FILES[LANG];

const fits = window.nx2.platform === "android" ? (t: string): string => device(LANG, t) : (t: string): string => t;
const fill = (t: string, a: unknown[]): string => t.replace(/\{(\d+)\}/g, (_, i: string) => String(a[Number(i)] ?? ""));
/** A text with its {0}, {1} filled in. */
export const $t = (key: string, ...a: unknown[]): string => fill(fits(words[key] || key), a);
/** The same between tags, where what is filled in can be a part of the page. */
export const $x = (key: string, ...a: ReactNode[]): ReactNode => createElement(Fragment, null, ...fits(words[key] || key).split(/(\{\d+\})/).map((p) => { const m = /^\{(\d+)\}$/.exec(p); return m ? a[Number(m[1])] : p; }));

// A finished text from the rest of the app, such as an error: found by itself, or by the text around its names and numbers.
let shapes: Array<{ key: string; at: RegExp; order: number[]; plain: number }> | null = null;
const seen = new Map<string, string>(), source = new Map<string, string>();
/** The English text of what tr() gave, for code that looks at it. */
export const english = (t: string): string => source.get(t) ?? t;
export function tr(t: string): string {
  if (!t || t.length > 2000) return t;
  if (LANG === "en") { const o = fits(t); if (o !== t) source.set(o, t); return o; }
  if (words[t]) { const o = fits(words[t]); source.set(o, t); return o; }
  const had = seen.get(t);
  if (had !== undefined) return had;
  shapes ??= Object.keys(words).filter((k) => words[k] && /\{\d+\}/.test(k)).map((key) => ({ key, plain: key.replace(/\{\d+\}/g, "").replace(/[^A-Za-z]/g, "").length, order: [...key.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])),
    at: new RegExp(`^${key.split(/\{\d+\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`) })).filter((x) => x.plain >= 8).sort((a, b) => b.plain - a.plain);
  let out = t;
  for (const s of shapes) { const m = s.at.exec(t); if (!m) continue; const a: string[] = []; s.order.forEach((n, i) => { a[n] = m[i + 1] === t ? t : tr(m[i + 1]); }); out = fill(fits(words[s.key]), a); break; }
  if (seen.size > 2000) { seen.clear(); source.clear(); }
  if (out !== t) source.set(out, t);
  seen.set(t, out);
  return out;
}
// The parts of the app's state that hold such texts. Names, paths and all else stay as they are.
const FIELDS = new Set(["error", "note", "reason", "detail", "what", "why", "warning"]);
export function trState<T>(v: T, depth = 0): T {
  if ((LANG === "en" && window.nx2.platform !== "android") || depth > 6 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return (v.length && typeof v[0] === "object" ? v.map((x) => trState(x as unknown, depth + 1)) : v) as T;
  if (Object.getPrototypeOf(v) !== Object.prototype) return v;
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) o[k] = typeof x === "string" ? (FIELDS.has(k) ? tr(x) : x) : trState(x, depth + 1);
  return o as T;
}
export const onState = (f: (s: AppState) => void): (() => void) => window.nx2.onState((s) => f(trState(s)));

let changing = false;
/** Starts the window's script once more, in this language. Its page is made out of sight and takes the place of this
 *  one when it is complete (the end of app.tsx), so nothing flashes. */
function speak(l: string): void {
  if (l) localStorage.setItem("language", l); else localStorage.removeItem("language");
  if (wanted() === LANG || changing) return;
  changing = true;
  for (const k of window.nx2kept?.keys() ?? []) if (!k.startsWith("home.")) window.nx2kept!.delete(k); // may hold texts of this language
  window.nx2page = "settings";
  const script = document.createElement("script");
  script.src = "app.js";
  script.onload = () => script.remove();
  script.onerror = () => { changing = false; script.remove(); };
  document.body.append(script);
}
/** The choice of the language, for Settings. */
export function LanguageChoice({ id }: { id: string }) {
  const [v, set] = useState<string>(chosen() ?? "");
  return <select id={id} value={v} onChange={(e) => { set(e.target.value); speak(e.target.value); }}><option value="">{$t("Same as the system")}</option>{LANGS.map(([l, name]) => <option key={l} value={l} lang={l}>{name}</option>)}</select>;
}
