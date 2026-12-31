// node:zlib for the phone, whose Node has no crc32 yet. scripts/android.mjs puts this in its place.
import zlib from "node:zlib";
export const { brotliCompress, brotliDecompress, deflateRawSync, deflateSync, inflateRawSync } = zlib;

/** Eight bytes at a time: every file that is sent or fetched goes through this. */
const T = Array.from({ length: 8 }, () => new Int32Array(256));
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; T[0][i] = c; }
for (let k = 1; k < 8; k++) for (let i = 0; i < 256; i++) T[k][i] = (T[k - 1][i] >>> 8) ^ T[0][T[k - 1][i] & 255];
const [t0, t1, t2, t3, t4, t5, t6, t7] = T;
export function slowCrc32(data: Uint8Array | string, value = 0): number {
  const b = typeof data === "string" ? Buffer.from(data) : data, n = b.length, whole = n - (n % 8);
  let c = ~value, i = 0;
  for (; i < whole; i += 8) {
    c ^= b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
    c = t7[c & 255] ^ t6[(c >>> 8) & 255] ^ t5[(c >>> 16) & 255] ^ t4[c >>> 24] ^ t3[b[i + 4]] ^ t2[b[i + 5]] ^ t1[b[i + 6]] ^ t0[b[i + 7]];
  }
  for (; i < n; i++) c = (c >>> 8) ^ t0[(c ^ b[i]) & 255];
  return ~c >>> 0;
}
export const crc32: typeof zlib.crc32 = (zlib as { crc32?: typeof zlib.crc32 }).crc32 ?? (slowCrc32 as typeof zlib.crc32);
