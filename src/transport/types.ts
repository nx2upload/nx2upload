// Shared transport types. Paths are absolute and relative to the SD root. See docs/SAFETY.md.
import type { Readable, Writable } from "node:stream";

export enum EntryType { Missing = 0, File = 1, Dir = 2 }
export interface StatResult { size: number; type: EntryType }
/** In milliseconds. null: not known. */
export interface FileTimes { made: number | null; saved: number | null }
export interface DirEntry { name: string; size: number; type: EntryType }
export interface HashResult { crc32: number; size: number }
export type TransportKind = "nx2d" | "s2xfer" | "sw2" | "ftp";

export interface TransferOptions {
  offset?: number;
  onProgress?: (bytes: number) => void; // bytes moved by this call, without the offset
  signal?: AbortSignal;
  size?: number; // of the whole file, if known: lets get() use several connections
}

export interface Transport {
  readonly kind: TransportKind;
  /** hash: the console can checksum a file. parallel: it accepts more than one connection. */
  readonly caps: { hash: boolean; copy: boolean; parallel: boolean };
  readonly alive: boolean;
  connect(): Promise<void>;
  close(): Promise<void>;
  info(): Promise<{ freeBytes: number | null; text: string }>;
  stat(path: string): Promise<StatResult>;
  /** When it was made and last changed, as far as the console says. */
  times?(path: string): Promise<FileTimes>;
  list(path: string): Promise<DirEntry[]>;
  /** Streams a file from offset to its end. Does not end the sink. Resolves to the byte count. */
  get(path: string, sink: Writable, opts?: TransferOptions): Promise<number>;
  readRange(path: string, offset: number, length: number): Promise<Buffer>;
  /**
   * Sends exactly total - offset bytes. Resolves to the CRC-32 of the bytes sent. Where the
   * console reports its own CRC and count, a difference throws IntegrityError.
   * An interrupted put leaves a partial file whose size partialSize() returns.
   */
  put(path: string, source: Readable, total: number, opts?: TransferOptions): Promise<number>;
  partialSize(path: string): Promise<number>;
  discardPartial(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  del(path: string, recursive?: boolean): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  hash(path: string): Promise<HashResult>;
  copy(from: string, to: string): Promise<void>;
  /** When a file was put on the card, in milliseconds. Only the helper can tell. */
  created?(path: string): Promise<number | null>;
  /** Checksum worked out on the console, where it has SHA-256 and not CRC-32. */
  sha256?(path: string): Promise<string>;
}

export class IntegrityError extends Error {
  override name = "IntegrityError";
}
export class RemoteError extends Error {
  override name = "RemoteError";
  constructor(readonly status: number, message: string) { super(message); }
}
export class AbortedError extends Error {
  override name = "AbortedError";
  constructor() { super("cancelled"); }
}

/** Accepts plain absolute SD paths only, by the same rules as the console helper. */
export function assertSdPath(p: string): void {
  const bad = (why: string): never => { throw new Error(`unsafe SD path (${why}): ${JSON.stringify(p)}`); };
  if (typeof p !== "string" || !p.startsWith("/")) bad("must start with /");
  if (Buffer.byteLength(p) >= 768) bad("too long");
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f:\\*?"<>|]/.test(p)) bad("character not allowed on the SD card");
  if (p === "/") return;
  for (const s of p.slice(1).split("/")) {
    if (s === "" || s === "." || s === "..") bad("empty or relative part");
    if (/[. ]$/.test(s)) bad("a name cannot end with a dot or space");
  }
}

export const joinSd = (dir: string, name: string): string => (dir === "/" ? "/" : dir + "/") + name;
export const dirnameSd = (p: string): string => p.slice(0, p.lastIndexOf("/")) || "/";
export const basenameSd = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
