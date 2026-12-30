// The picture inside a program that is still on a server. An NRO has it after its code, and an archive has a list of
// its files at the end, so a few small parts of the file are enough. A packed program has to be read whole: only small ones.
import { inflateRawSync } from "node:zlib";

const PACKED_MAX = 12 << 20, PROGRAM_MAX = 96 << 20, PICTURE_MAX = 1 << 20;
type Read = (from: number, size: number) => Promise<Buffer>;

async function nro(read: Read, size: number): Promise<Buffer | null> {
  const head = await read(0, 0x40);
  if (head.length < 0x40 || head.toString("latin1", 0x10, 0x14) !== "NRO0") return null;
  const at = head.readUInt32LE(0x18);
  if (at + 0x38 > size) return null;
  const a = await read(at, Math.min(size - at, 0x18000)); // the picture mostly follows at once
  if (a.toString("latin1", 0, 4) !== "ASET") return null;
  const off = Number(a.readBigUInt64LE(8)), n = Number(a.readBigUInt64LE(16));
  if (!n || n > PICTURE_MAX || at + off + n > size) return null;
  const b = off + n <= a.length ? a.subarray(off, off + n) : await read(at + off, n);
  return b[0] === 0xff && b[1] === 0xd8 ? Buffer.from(b) : null;
}

async function zip(read: Read, size: number, member: string): Promise<Buffer | null> {
  const from = Math.max(0, size - 65_557), tail = await read(from, size - from);
  let e = tail.length - 22;
  while (e >= 0 && tail.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) return null;
  const listSize = tail.readUInt32LE(e + 12), list = tail.readUInt32LE(e + 16);
  if (listSize > 8 << 20 || list + listSize > size) return null; // also the archives over 4 GB
  const l = list >= from ? tail.subarray(list - from, list - from + listSize) : await read(list, listSize);
  for (let p = 0; p + 46 <= l.length && l.readUInt32LE(p) === 0x02014b50; ) {
    const n = l.readUInt16LE(p + 28), name = l.toString("utf8", p + 46, p + 46 + n);
    if (name === member) {
      const method = l.readUInt16LE(p + 10), packed = l.readUInt32LE(p + 20), whole = l.readUInt32LE(p + 24), at = l.readUInt32LE(p + 42);
      const h = await read(at, 30);
      if (h.readUInt32LE(0) !== 0x04034b50) return null;
      const data = at + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
      if (method === 0) return nro((o, k) => read(data + o, k), whole);
      if (method !== 8 || packed > PACKED_MAX || whole > PROGRAM_MAX) return null;
      const b = inflateRawSync(await read(data, packed), { maxOutputLength: PROGRAM_MAX });
      return nro(async (o, k) => b.subarray(o, o + k), b.length);
    }
    p += 46 + n + l.readUInt16LE(p + 30) + l.readUInt16LE(p + 32);
  }
  return null;
}

/** null: there is none, or it takes too much to get it. Throws when the server cannot be read. */
export async function pictureInside(url: string, member: string | null, fetcher: typeof fetch): Promise<Buffer | null> {
  let size = 0;
  const read: Read = async (from, n) => {
    const r = await fetcher(url, { headers: { "user-agent": "nx2upload", range: `bytes=${from}-${from + n - 1}` }, signal: AbortSignal.timeout(60_000) });
    const all = Number(/\/(\d+)$/.exec(r.headers.get("content-range") ?? "")?.[1]);
    if (r.status !== 206 || !all || (r.url && !r.url.startsWith("https://"))) { await r.body?.cancel(); throw new Error(`the server answered ${r.status}`); }
    size = all;
    const b = Buffer.from(await r.arrayBuffer());
    if (b.length > n) throw new Error(`the server answered ${r.status}`);
    return b;
  };
  const first = await read(0, 0x40);
  try { return member ? await zip(read, size, member) : await nro(async (o, k) => (o === 0 && k <= first.length ? first : read(o, k)), size); }
  catch (e) { if (e instanceof RangeError || (e as { code?: string }).code?.startsWith("Z_") || (e as { code?: string }).code === "ERR_OUT_OF_RANGE") return null; throw e; } // a damaged file
}

/** The app's own picture among the files of its project: near the top, for this console first. Tiny ones belong to something else. */
export function projectPicture(files: Array<{ path: string; size?: number }>): string | null {
  const rank = (p: string): number => p.split("/").length * 2 - (/switch|ounce|nx/i.test(p) ? 10 : 0) + (/png$/i.test(p) ? 1 : 0);
  return files.filter((f) => /(^|\/)icon\.(jpe?g|png)$/i.test(f.path) && f.path.split("/").length <= 3 && (f.size ?? 0) >= 2000 && (f.size ?? 0) <= PICTURE_MAX).map((f) => f.path).sort((a, b) => rank(a) - rank(b))[0] ?? null;
}
