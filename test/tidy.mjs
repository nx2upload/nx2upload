// The folder of a test goes away with the test. They are large: a hundred runs filled a disk.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
export function tidy(dir) {
  if (!/^nx2[a-z]+-\w{6}$/.test(path.basename(dir)) || process.env.KEEP) return;
  for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => process.exit(1)); // also when it is stopped from outside
  process.on("exit", () => { try { process.chdir(os.tmpdir()); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { console.log("left behind:", dir, e.code); } });
}
