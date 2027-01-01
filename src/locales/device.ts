// The texts say "this computer". On a phone or tablet they say "this device".
const WORDS: Record<string, ReadonlyArray<readonly [RegExp, string]>> = {
  en: [[/\b([Tt])his computer\b/g, "$1his device"]],
  de: [[/\b([Dd])iesem (?:Computer|PC|Mac)\b/g, "$1iesem Gerät"], [/\b([Dd])iese[rns] Computer\b/g, "$1ieses Gerät"], [/\b([Dd])ieses Computers\b/g, "$1ieses Geräts"]],
  es: [[/\b([Ee])ste (?:equipo|ordenador)\b/g, "$1ste dispositivo"]],
  ja: [[/この(?:パソコン|コンピューター)/g, "このデバイス"]],
  ko: [[/이 컴퓨터/g, "이 기기"]],
  zh: [[/这台电脑|此电脑/g, "此设备"]],
};
export const device = (lang: string, t: string): string => (WORDS[lang] ?? []).reduce((s, [a, b]) => s.replace(a, b), t);
