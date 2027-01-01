// The method that starts kaiHEN on this console (the "entry", or loader). nx2upload only
// shows what is installed and links out; it never writes an exploit save, because that
// write carries the brick risk and each method ships its own tool for it.
import type { NroMeta } from "./library.js";
import { EntryType, type Transport } from "../transport/types.js";

export interface EntryMethod {
  name: string;
  /** owner/name on GitHub, or "" when it lives elsewhere. */ repo: string;
  /** Where the user gets the latest version themselves. */ link: string;
  about: string;
  /** Files on the card that show this method is used here. */ card: string[];
}

export const ENTRY_METHODS: EntryMethod[] = [
  {
    name: "Civ-Autoloader",
    repo: "SeanHeuc/civ-autoloader",
    link: "https://github.com/SeanHeuc/civ-autoloader/releases/latest",
    about: "Starts kaiHEN from a Civilization VII save. Update it on the console with Civ-Autoloader-S2. This app never changes the Civ VII save.",
    card: ["/switch/Civ-Autoloader-S2.nro", "/switch/Civ-Autoloader-S1.nro"],
  },
  {
    name: "Jinkies",
    repo: "cpypwn/Jinkies",
    link: "https://github.com/cpypwn/Jinkies/releases/latest",
    about: "Starts kaiHEN from a Jinki: Resurrection save. Update it with its own installer. This app never changes the game save.",
    card: [],
  },
  {
    name: "ns2jb (SmileBASIC 4)",
    repo: "",
    link: "https://gitlab.com/so1anum/ns2jb",
    about: "Tethered: a computer runs it again after every restart, so nothing stays installed on the console to update.",
    card: [],
  },
];

export interface EntryFound { path: string; version: string | null }
export interface EntryInfo { method: EntryMethod; found: EntryFound[] }

/** Read-only: which known loaders are on the card, and the version in each one's NACP. */
export async function entryMethods(t: Transport, nro: (path: string, size: number) => Promise<NroMeta | null>): Promise<EntryInfo[]> {
  const out: EntryInfo[] = [];
  for (const method of ENTRY_METHODS) {
    const found: EntryFound[] = [];
    for (const path of method.card) {
      const st = await t.stat(path).catch(() => null);
      if (!st || st.type !== EntryType.File) continue;
      const m = await nro(path, st.size).catch(() => null);
      found.push({ path, version: m?.version || null });
    }
    out.push({ method, found });
  }
  return out;
}
