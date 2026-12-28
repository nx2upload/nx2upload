// What the library showed last time, kept on this computer for each console. It is only a first
// picture: the card is read again each time, and nothing but the Library page and search uses this.
import { LibraryItem, NroMeta } from "./library.js";
import { JsonStore } from "./store.js";

interface Kept { folders: string; at: number; items: LibraryItem[]; meta: Record<string, NroMeta> }
const key = (path: string, size: number): string => `${path}|${size}`;

export class LibraryCache {
  private readonly store: JsonStore<Record<string, Kept>>;
  private all: Record<string, Kept> | null = null;
  private timer: NodeJS.Timeout | null = null;
  constructor(dataDir: string) { this.store = new JsonStore(dataDir, "library.json", {}); }
  private data(): Record<string, Kept> {
    if (!this.all) { const v: unknown = this.store.load(); this.all = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Kept>) : {}; }
    return this.all;
  }
  private of(host: string): Kept | null { const k = Object.hasOwn(this.data(), host) ? this.data()[host] : null; return k && Array.isArray(k.items) && k.meta && typeof k.meta === "object" ? k : null; }
  /** Icons arrive one by one, so writing waits a moment. A cache that cannot be written is no error. */
  private later(): void { this.timer ??= setTimeout(() => { this.timer = null; this.flush(); }, 800); }
  flush(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; if (this.all) try { this.store.save(this.all); } catch { /* read again next time */ } }

  get(host: string, folders: string[]): { items: LibraryItem[]; at: number } | null { const k = this.of(host); return k && k.folders === folders.join("\n") ? { items: k.items, at: k.at } : null; }
  put(host: string, folders: string[], items: LibraryItem[]): void {
    const old = this.of(host)?.meta ?? {}, meta: Record<string, NroMeta> = {};
    for (const i of items) { const k = key(i.path, i.size); if (Object.hasOwn(old, k)) meta[k] = old[k]!; } // forgets what is gone
    this.data()[host] = { folders: folders.join("\n"), at: Date.now(), items, meta };
    this.later();
  }
  meta(host: string, path: string, size: number): NroMeta | null { const m = this.of(host)?.meta; return m && Object.hasOwn(m, key(path, size)) ? m[key(path, size)]! : null; }
  putMeta(host: string, path: string, size: number, m: NroMeta | null): void {
    const k = this.of(host);
    if (!k || !m || JSON.stringify(k.meta[key(path, size)]) === JSON.stringify(m)) return;
    k.meta[key(path, size)] = m;
    this.later();
  }
  forget(host: string): void { delete this.data()[host]; this.flush(); }
}
