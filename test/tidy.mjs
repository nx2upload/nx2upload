// The folder of a test goes away with the test. They are large: a hundred runs filled a disk.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
export function tidy(dir) {
  if (!/^nx2[a-z]+-\w{6}$/.test(path.basename(dir)) || process.env.KEEP) return;
  // What Electron wrote after an earlier run had ended. An hour: another run may be at work.
  const kind = path.basename(dir).slice(0, -6), at = path.dirname(dir);
  for (const n of fs.readdirSync(at)) if (n.startsWith(kind) && n.length === kind.length + 6) try { if (Date.now() - fs.statSync(path.join(at, n)).mtimeMs > 3_600_000) fs.rmSync(path.join(at, n), { recursive: true, force: true }); } catch { /* not ours to worry about */ }
  for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => process.exit(1)); // also when it is stopped from outside
  process.on("exit", () => { try { process.chdir(os.tmpdir()); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { console.log("left behind:", dir, e.code); } });
}
