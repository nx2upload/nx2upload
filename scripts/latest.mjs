// Brings the newest version of every project that comes with this app into the source tree. Each build
// on GitHub runs it first, so that all of its parts have the same versions:
//   node scripts/latest.mjs            fetch, and write down the versions
//   node scripts/latest.mjs --readme   only write the versions into README.md
// "release" takes the newest release, pre-releases included, and "commit" the newest state of the main branch.
// "hold" stays at one commit, for a newer version that this app has to be changed for first.
// Needs git's tar, unzip, clang and wasm-ld. Set GITHUB_TOKEN if GitHub limits the number of requests.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const LIST = "src/core/generated/bundled.ts", PARTS = [
  // 2.3.0 opens folders and uses memory in a new way: fast/sw2.cpp has to follow, and it has to run on a console first.
  { name: "SW2Transfer", repo: "Rodpad/SW2Transfer", by: "commit", hold: "d3b65870737e9301215b0987e76cb411974c064d" }, // 2.2.2
  { name: "nx2-flow", repo: "Olmectron/nx2-flow", by: "release" },
  { name: "KaiCheat", repo: "Bryce4643/KaiCheat", by: "release" },
  { name: "KaiMods", repo: "jasdhfafdsf-web/KaiMods", by: "release" },
  { name: "libkaihen", repo: "SeanHeuc/kaihen", by: "release" },
  { name: "libounce", repo: "ouncebrew/libounce", by: "release" },
  { name: "wolfSSL", repo: "wolfSSL/wolfssl", by: "release" },
  { name: "wolfSSH", repo: "wolfSSL/wolfssh", by: "release" },
  { name: "stb_truetype", repo: "nothings/stb", by: "commit" },
];
const saved = () => JSON.parse(readFileSync(LIST, "utf8").split("\n").slice(2).join("\n").replace(/;\s*$/, ""));
const table = (v) => ["| Software | Version | Date |", "|---|---|---|", ...PARTS.map(({ name, repo }) => { const x = v[name]; return `| [${name}](https://github.com/${repo}) | [${x.version}](https://github.com/${repo}/tree/${x.ref}) | ${x.date} |`; })].join("\n");
const readme = (v) => { const s = readFileSync("README.md", "utf8"), out = s.replace(/(<!-- versions -->\n)[\s\S]*?(\n<!-- \/versions -->)/, (_, a, b) => a + table(v) + b); if (!out.includes("<!-- /versions -->")) throw new Error("README.md has no place for the versions"); writeFileSync("README.md", out); };
if (process.argv[2] === "--readme") { readme(saved()); process.exit(0); }
if (process.argv[2] === "--table") { console.log(table(saved())); process.exit(0); }

const get = async (url, json) => {
  for (let n = 1; ; n++) try {
    const r = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { "User-Agent": "nx2upload", ...(process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com/") && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) } });
    if (!r.ok) throw new Error(`${r.status} from ${url}`);
    return json ? await r.json() : Buffer.from(await r.arrayBuffer());
  } catch (e) { if (n === 3) throw e; await new Promise((r) => setTimeout(r, 3000 * n)); }
};
const api = (p) => get(`https://api.github.com/repos/${p}`, true);
const tmp = mkdtempSync(join(tmpdir(), "nx2-latest-"));
try {
  const at = {}, src = {}, asset = {};
  await Promise.all(PARTS.map(async ({ name, repo, by, hold }) => {
    let tag = hold ?? "HEAD", rel = null;
    if (by === "release" && !hold) { rel = (await api(`${repo}/releases?per_page=30`)).filter((r) => !r.draft).sort((a, b) => (a.published_at < b.published_at ? 1 : -1))[0]; if (!rel) throw new Error(`${name} has no release`); tag = rel.tag_name; }
    const c = await api(`${repo}/commits/${encodeURIComponent(tag)}`);
    at[name] = { version: rel ? tag.replace(/^v(?=\d)/, "").replace(/-stable$/, "") : c.sha.slice(0, 7), ref: c.sha, date: (rel?.published_at ?? c.commit.committer.date).slice(0, 10) };
    if (name === "libounce") return; // the console job installs it
    const file = join(tmp, `${name}.tar.gz`), dir = join(tmp, name);
    writeFileSync(file, await get(`https://codeload.github.com/${repo}/tar.gz/${c.sha}`)); mkdirSync(dir);
    execFileSync("tar", ["xzf", file, "-C", dir, "--strip-components=1"]);
    src[name] = dir; asset[name] = rel?.assets ?? [];
  }));
  const text = (name, f) => readFileSync(join(src[name], f), "utf8"), copy = (name, from, to) => { if (!existsSync(join(src[name], from))) throw new Error(`${name} has no ${from} any more`); mkdirSync(dirname(to), { recursive: true }); cpSync(join(src[name], from), to, { recursive: true }); };
  const fresh = (dir) => rmSync(dir, { recursive: true, force: true }), files = (dir, like) => readdirSync(dir).filter((f) => like.test(f));

  // SW2Transfer: its server, web page and command line
  fresh("vendor/sw2transfer");
  for (const f of ["LICENSE", "README.md", "source", "romfs/web/index.html", "romfs/web/favicon.png", "tools/sw2xfer.py"]) copy("SW2Transfer", f, `vendor/sw2transfer/${f}`);
  const sw2 = /^APP_VERSION\s*:=\s*(\S+)/m.exec(text("SW2Transfer", "Makefile"))?.[1];
  if (!sw2) throw new Error("SW2Transfer's version was not found");
  writeFileSync("vendor/sw2transfer/VERSION", `${sw2}\n`); at.SW2Transfer.version = `${sw2} (${at.SW2Transfer.version})`;

  // KaiMods, and the engine made from it
  fresh("vendor/kaimods/source");
  for (const f of files(join(src.KaiMods, "source"), /^(convert|gamefiles|ini|log|mods|util)\.[ch]$/)) copy("KaiMods", `source/${f}`, `vendor/kaimods/source/${f}`);
  copy("KaiMods", "LICENSE", "vendor/kaimods/LICENSE");
  execFileSync("node", ["scripts/engine.mjs"], { stdio: "inherit" });

  fresh("vendor/libkaihen"); for (const f of ["LICENSE", "include", "source"]) copy("libkaihen", `libkaihen/${f}`, `vendor/libkaihen/${f}`);
  copy("stb_truetype", "stb_truetype.h", "vendor/stb/stb_truetype.h");

  // wolfSSL and wolfSSH: the parts that are used, by the names that are here, with all headers
  for (const [name, dir, code, heads] of [["wolfSSL", "vendor/wolfssl", "wolfcrypt/src", ["wolfssl", "wolfssl/wolfcrypt"]], ["wolfSSL", "vendor/wolfssl", "src", ["wolfssl/openssl"]], ["wolfSSH", "vendor/wolfssh", "src", ["wolfssh"]]]) {
    const mine = files(`${dir}/${code}`, /\.c$/), all = new Set([...mine, ...files(join(src[name], code), /^(asn|ssl|pk|x509)_.*\.c$/)]);
    fresh(`${dir}/${code}`);
    for (const f of all) copy(name, `${code}/${f}`, `${dir}/${code}/${f}`);
    for (const h of heads) { for (const f of files(join(src[name], h), /\.h$/)) copy(name, `${h}/${f}`, `${dir}/${h}/${f}`); }
    for (const f of files(src[name], /^(COPYING|LICENSING)$/)) copy(name, f, `${dir}/${f}`);
  }

  // nx2-flow's game loader, as released
  const flow = asset["nx2-flow"].find((a) => /^nx2-flow-[\d.]+\.zip$/.test(a.name));
  if (!flow) throw new Error("nx2-flow's release has no nx2-flow-….zip");
  const zip = await get(flow.browser_download_url), sha = createHash("sha256").update(zip).digest("hex");
  if (flow.digest && flow.digest !== `sha256:${sha}`) throw new Error("nx2-flow's download is damaged");
  writeFileSync(join(tmp, "flow.zip"), zip);
  const take = (f) => execFileSync("unzip", ["-p", join(tmp, "flow.zip"), f], { maxBuffer: 64 << 20 }), nro = take("switch/nx2-flow/nx2-game.nro");
  if (nro.toString("latin1", 16, 20) !== "NRO0") throw new Error("nx2-flow's game loader is not an NRO");
  writeFileSync("plugin/nx2-game.nro", nro);
  writeFileSync("plugin/nx2-game-LICENSES.txt", `nx2-game.nro is the game loader of nx2-flow ${at["nx2-flow"].version} by Olmectron, unchanged. MIT; its USB drive reader is\nGPL-2.0-or-later. Source: https://github.com/Olmectron/nx2-flow, commit ${at["nx2-flow"].ref},\nfolders loader/ and menu/source/usb/. SHA-256 ${createHash("sha256").update(nro).digest("hex")}\n\nThe licences that come with that release:\n\n${take("switch/nx2-flow/licenses.txt")}`);

  // KaiCheat: its source comes along, and the console job makes the module from it
  const v = at.KaiCheat.version, old = readFileSync("plugin/kaicheat/LICENSES.txt", "utf8"), rest = old.slice(old.indexOf("======== libounce-ISC.txt"));
  for (const f of files("plugin/kaicheat", /-source\.tar\.gz$/)) rmSync(`plugin/kaicheat/${f}`);
  cpSync(join(tmp, "KaiCheat.tar.gz"), `plugin/kaicheat/KaiCheat-${v}-source.tar.gz`);
  writeFileSync("plugin/kaicheat/LICENSES.txt", `KaiCheat ${v}, copyright its authors (github.com/Bryce4643/KaiCheat), is licensed under GPL-2.0-only, below.\nIt contains parts under the other licenses that follow: headers of kaiHEN (ISC), libounce (ISC), Noto Sans (OFL 1.1), Material Icons (Apache 2.0).\n\n======== LICENSE\n\n${text("KaiCheat", "LICENSE").trimEnd()}\n\n\n${rest}`);
  writeFileSync("plugin/kaicheat/README.txt", `KaiCheat ${v} by Bryce4643, GPL-2.0-only. https://github.com/Bryce4643/KaiCheat\n\nsubsdk9 is KaiCheat's module, unchanged. nx2upload copies it into a game when you ask for it. It is a\nseparate program: none of its code is part of nx2upload, which is GPL-3.0-or-later.\n\nKaiCheat-${v}-source.tar.gz is its complete source (commit ${at.KaiCheat.ref}).\n"make" in it, with devkitPro and libounce, gives this file. LICENSES.txt has the licenses.\n`);

  writeFileSync(LIST, `// Made by scripts/latest.mjs: the versions of what comes with this app. Do not edit.\nexport const BUNDLED: Record<string, { version: string; ref: string; date: string }> =\n${JSON.stringify(Object.fromEntries(PARTS.map((p) => [p.name, at[p.name]])), null, 2)};\n`);
  readme(at);
  console.log(table(at));
} finally { rmSync(tmp, { recursive: true, force: true }); }
