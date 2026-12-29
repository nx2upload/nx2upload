// Looks for changes in the projects that this app was written against (src/core/credits.ts).
// What comes with the app is always the newest: see latest.mjs.
//   node scripts/upstream.mjs                what changed upstream since the tracked state
//   node scripts/upstream.mjs --notice       writes NOTICE.md
// Needs a build (npx tsc). Set GITHUB_TOKEN if GitHub limits the number of requests.
import { writeFileSync } from "node:fs";
import { bundled, CREDITS, USES } from "../dist/core/credits.js";
const [cmd] = process.argv.slice(2);
const api = async (path, raw) => {
  const r = await fetch(raw ? `https://raw.githubusercontent.com/${path}` : `https://api.github.com/repos/${path}`, { signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "nx2upload", ...(!raw && process.env.GITHUB_TOKEN && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${path}`);
  return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
};
if (cmd === "--notice") {
  const line = (c) => `## ${c.name}\n\n${c.repo ? `https://github.com/${c.repo}\n` : ""}By ${c.by}. License: ${c.license ?? "none stated, so nothing of it is included here"}.\n${USES[c.use]}. ${c.what}\n${bundled(c.name) ? `Version here: ${bundled(c.name).version}, commit ${bundled(c.name).ref}\n` : c.tracked ? `Written against: ${c.tracked.ref}\n` : ""}`;
  writeFileSync("NOTICE.md", `# Projects that nx2upload builds on\n\nMade from src/core/credits.ts with \`node scripts/upstream.mjs --notice\`. nx2upload itself is\nGPL-3.0-or-later.\n\n${CREDITS.map(line).join("\n")}`);
} else {
  let changed = false;
  await Promise.all(CREDITS.filter((c) => c.repo && c.tracked).map(async (c) => {
    try {
      const d = await api(`${c.repo}/compare/${c.tracked.ref}...HEAD`), paths = c.watch;
      const hit = (d.files ?? []).map((f) => f.filename).filter((f) => !paths || paths.some((p) => f === p || f.startsWith(p + "/")));
      if (hit.length) changed = true;
      console.log(`${hit.length ? "!" : "="} ${c.name}: ${d.ahead_by} commits since ${c.tracked.ref.slice(0, 12)}${hit.length ? `, touching ${hit.slice(0, 12).join(", ")}` : ", none that matter here"}.`);
    } catch (e) { console.log(`? ${c.name}: ${e.message}`); }
  }));
  if (changed) process.exitCode = 3;
}
