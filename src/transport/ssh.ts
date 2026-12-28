// The key pair that ssh, scp and SFTP programs on this computer use for the helper's own SSH server.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import ssh2 from "ssh2";

/** Makes an Ed25519 key pair at this path and returns the public key. Never replaces a file. */
export async function makeKey(path: string): Promise<string> {
  const k = ssh2.utils.generateKeyPairSync("ed25519", { comment: "nx2upload" });
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, k.private, { mode: 0o600, flag: "wx" });
  await writeFile(`${path}.pub`, `${k.public}\n`, { flag: "wx" });
  return k.public;
}
