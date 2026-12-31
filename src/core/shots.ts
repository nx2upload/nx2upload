// Small pictures of captures, kept on this computer: the grid needs no whole screenshot, and the
// console is asked for each of them only once.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Capture } from "./captures.js";

export const SHOT_WIDTH = 480;
const MOST = 5000; // about 150 MB
const jpeg = (b: Buffer): boolean => b.length > 3 && b[0] === 0xff && b[1] === 0xd8;

export class SmallShots {
  private readonly dir: string;
  constructor(dataDir: string, private readonly shrink?: (b: Buffer, width: number) => Buffer | null, private readonly most = MOST) { this.dir = join(dataDir, "captures"); }
  /** The name holds the time to a hundredth of a second and the game, so it says which capture it is, wherever it is stored. */
  private file(c: Capture): string { return join(this.dir, `${createHash("sha256").update(`${c.name}:${c.size}`).digest("hex").slice(0, 32)}.jpg`); }
  async get(c: Capture): Promise<Buffer | null> {
    const f = this.file(c), b = await readFile(f).catch(() => null);
    if (!b || !jpeg(b)) return null;
    const now = new Date(); void utimes(f, now, now).catch(() => {}); // those not looked at for longest go first
    return b;
  }
  /** Returns the small picture; what cannot be made smaller comes back as it is and is not kept. */
  async put(c: Capture, whole: Buffer): Promise<Buffer> {
    const b = this.shrink?.(whole, SHOT_WIDTH);
    if (!b || !jpeg(b)) return whole;
    const f = this.file(c), part = `${f}.${process.hrtime.bigint()}.part`;
    try { await mkdir(this.dir, { recursive: true }); await writeFile(part, b); await rename(part, f); } catch { await rm(part, { force: true }).catch(() => {}); } // a full disk only costs the time next time
    return b;
  }
  async drop(l: Capture[]): Promise<void> { for (const c of l) await rm(this.file(c), { force: true }).catch(() => {}); }
  /** Keeps the folder from growing without end. */
  async tidy(): Promise<void> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    for (const n of names.filter((x) => x.endsWith(".part"))) await rm(join(this.dir, n), { force: true }).catch(() => {});
    const l = names.filter((x) => x.endsWith(".jpg"));
    if (l.length <= this.most) return;
    const at = await Promise.all(l.map(async (n) => ({ n, t: (await stat(join(this.dir, n)).catch(() => null))?.mtimeMs ?? 0 })));
    for (const x of at.sort((a, b) => a.t - b.t).slice(0, l.length - this.most)) await rm(join(this.dir, x.n), { force: true }).catch(() => {});
  }
}
