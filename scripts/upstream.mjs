// Looks for changes in the projects that this app builds on (src/core/credits.ts).
//   node scripts/upstream.mjs                what changed upstream since the tracked state
//   node scripts/upstream.mjs --take KaiMods brings its newest files into vendor/, unchanged
//   node scripts/upstream.mjs --notice       writes NOTICE.md
// Needs a build (npx tsc). Set GITHUB_TOKEN if GitHub limits the number of requests.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { CREDITS, USES } from "../dist/core/credits.js";
const [cmd, arg] = process.argv.slice(2);
const api = async (path, raw) => {
  const r = await fetch(raw ? `https://raw.githubusercontent.com/${path}` : `https://api.github.com/repos/${path}`, { signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "nx2upload", ...(!raw && process.env.GITHUB_TOKEN && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${path}`);
  return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
};
const blob = (b) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
if (cmd === "--notice") {
  const line = (c) => `## ${c.name}\n\n${c.repo ? `https://github.com/${c.repo}\n` : ""}By ${c.by}. License: ${c.license ?? "none stated, so nothing of it is included here"}.\n${USES[c.use]}. ${c.what}\n${c.tracked ? `Written against: ${c.tracked.ref}\n` : ""}${c.vendored ? `Files: ${c.vendored.to}, license text next to them.\n` : ""}`;
  writeFileSync("NOTICE.md", `# Projects that nx2upload builds on\n\nMade from src/core/credits.ts with \`node scripts/upstream.mjs --notice\`. nx2upload itself is\nGPL-3.0-or-later.\n\n${CREDITS.map(line).join("\n")}`);
} else if (cmd === "--take") {
  const c = CREDITS.find((x) => x.name.toLowerCase() === arg?.toLowerCase() && x.vendored);
  if (!c) throw new Error(`Name one of: ${CREDITS.filter((x) => x.vendored).map((x) => x.name).join(", ")}`);
  const head = await api(`${c.repo}/commits/HEAD`), { from, to, files } = c.vendored;
  const got = await Promise.all([...files.map((f) => [`${from}/${f}`, `${to}/${f}`]), ...(files.includes("LICENSE") ? [] : [["LICENSE", `${to}/../LICENSE`]])].map(async ([a, b]) => [b, await api(`${c.repo}/${head.sha}/${a}`, true)]));
  for (const [path, data] of got) writeFileSync(path, data); // only once all of them have arrived
  console.log(`${c.name} is at ${head.sha} (${head.commit.committer.date.slice(0, 10)}). Now:\n 1. put that commit and date into src/core/credits.ts\n 2. read the change: git diff ${to}\n 3. ${c.name === "KaiMods" ? "node scripts/engine.mjs, then the comparison with KaiMods' own build (docs/PORTING.md)" : "make -C plugin, then try it on a console"}`);
} else {
  let changed = false;
  await Promise.all(CREDITS.filter((c) => c.repo && c.tracked).map(async (c) => {
    try {
      const d = await api(`${c.repo}/compare/${c.tracked.ref}...HEAD`), paths = c.vendored ? c.vendored.files.map((f) => `${c.vendored.from}/${f}`) : c.watch;
      const hit = (d.files ?? []).map((f) => f.filename).filter((f) => !paths || paths.some((p) => f === p || f.startsWith(p + "/")));
      let own = "";
      if (c.vendored) { const t = await api(`${c.repo}/git/trees/${c.tracked.ref}?recursive=1`), sha = new Map(t.tree.map((x) => [x.path, x.sha])), mine = c.vendored.files.filter((f) => blob(readFileSync(`${c.vendored.to}/${f}`)) !== sha.get(`${c.vendored.from}/${f}`)); own = mine.length ? ` CHANGED HERE: ${mine.join(", ")}` : " Our copy is unchanged."; }
      if (hit.length) changed = true;
      console.log(`${hit.length ? "!" : "="} ${c.name}: ${d.ahead_by} commits since ${c.tracked.ref.slice(0, 12)}${hit.length ? `, touching ${hit.slice(0, 12).join(", ")}` : ", none that matter here"}.${own}`);
    } catch (e) { console.log(`? ${c.name}: ${e.message}`); }
  }));
  if (changed) process.exitCode = 3;
}
