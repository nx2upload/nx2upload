// Unpacks chosen files of an archive. Names come from the archive, so each part is checked,
// links are skipped, and sizes are limited.
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { safeLocalName } from "./files.js";

const MAX_FILES = 20_000;
const MAX_BYTES = 4 * 1024 ** 3;

/** map: archive path to a relative target path, or null to leave the file out. */
export async function unzip(archive: string, dir: string, map: (name: string) => string | null, signal?: AbortSignal): Promise<Array<{ rel: string; local: string; size: number }>> {
  const zip = await yauzl.openPromise(archive, { strictFileNames: false, validateEntrySizes: true });
  const out: Array<{ rel: string; local: string; size: number }> = [];
  const seen = new Set<string>();
  let total = 0;
  try {
    for await (const e of zip.eachEntry()) {
      signal?.throwIfAborted();
      const type = (e.externalFileAttributes >>> 16) & 0xf000;
      if (e.fileName.endsWith("/") || (type !== 0 && type !== 0x8000)) continue;
      const rel = map(e.fileName);
      if (rel === null) continue;
      const parts = rel.split("/");
      if (parts.some((p) => safeLocalName(p) !== p)) throw new Error(`the archive has a file name that the SD card cannot hold: ${e.fileName}`);
      if (seen.has(rel.toLowerCase())) throw new Error(`the archive has the same file twice: ${e.fileName}`);
      seen.add(rel.toLowerCase());
      total += e.uncompressedSize;
      if (out.length >= MAX_FILES || total > MAX_BYTES) throw new Error("the archive is too large");
      const local = join(dir, ...parts);
      await mkdir(dirname(local), { recursive: true });
      await pipeline(await zip.openReadStreamPromise(e), createWriteStream(local, { flags: "wx" }), { signal });
      out.push({ rel, local, size: e.uncompressedSize });
    }
  } finally { zip.close(); }
  return out;
}
