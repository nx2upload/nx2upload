// Plays the console's clips without copying them first: the window's video player asks for the parts it needs,
// and each part is read from the console then. Nothing is written to this computer or to the console.
import { randomUUID } from "node:crypto";
import { errorOf, log } from "../core/log.js";

export const CLIP_SCHEME = "nx2clip";
/** The helper gives the console's own clips in whole blocks of 256 KB, 16 at most. */
const PART = 8 * 0x40000;
type Read = (offset: number, length: number) => Promise<Buffer>;

export class Clips {
  private readonly open = new Map<string, { size: number; read: Read }>();
  /** The address works until a few other clips were opened. */
  add(size: number, read: Read): string {
    const id = randomUUID();
    this.open.set(id, { size, read });
    for (const old of [...this.open.keys()].slice(0, -8)) this.open.delete(old);
    return `${CLIP_SCHEME}://clip/${id}`;
  }
  /** For the ones that were opened for a still picture: they make no room by themselves. */
  close(url: string): void { try { this.open.delete(new URL(url).pathname.slice(1)); } catch { /* not an address of ours */ } }
  answer(url: string, range: string | null): Response {
    const c = this.open.get(new URL(url).pathname.slice(1));
    if (!c) return new Response(null, { status: 404 });
    const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? ""), tail = m && !m[1] && m[2] ? Number(m[2]) : 0;
    const from = tail ? Math.max(0, c.size - tail) : Number(m?.[1] || 0), to = Math.min(c.size - 1, !tail && m?.[2] ? Number(m[2]) : c.size - 1);
    if (from > to) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${c.size}` } });
    let at = from, stopped = false;
    const body = new ReadableStream<Uint8Array>({
      pull: async (out) => {
        try {
          const start = at - (at % PART), b = await c.read(start, Math.min(PART, c.size - start));
          if (stopped) return;
          const piece = b.subarray(at - start, to + 1 - start);
          if (!piece.length) throw new Error("the clip ended early");
          at += piece.length;
          out.enqueue(new Uint8Array(piece));
          if (at > to) out.close();
        } catch (e) { log("clip stopped", { at, ...errorOf(e) }); if (!stopped) out.error(e); }
      },
      cancel: () => { stopped = true; },
    }, { highWaterMark: 1 });
    return new Response(body, { status: m ? 206 : 200, headers: { "Content-Type": "video/mp4", "Access-Control-Allow-Origin": "*", // or the window may not copy a picture out of it
      "Accept-Ranges": "bytes", "Content-Length": String(to - from + 1), ...(m ? { "Content-Range": `bytes ${from}-${to}/${c.size}` } : {}) } });
  }
}
