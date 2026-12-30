// Small updates of copies that are one file. node test/blocks.mjs, after "npm run build": made-up files, no network.
// node test/blocks.mjs <new file> <old file>: how much an update from the old release loads, and that it ends in the new file.
import { createHash, randomBytes } from "node:crypto"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url";
const D = path.resolve(import.meta.dirname, ".."), at = (f) => pathToFileURL(`${D}/dist/core/${f}.js`).href, { packBlocks, readBlocks, plan, join } = await import(at("blocks")), { Updater, wanted } = await import(at("update"));
let bad = 0; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, c ? "" : x); if (!c) bad++; }, sha = (b) => createHash("sha256").update(b).digest("hex"), T = fs.mkdtempSync(path.join(os.tmpdir(), "nx2blocks-"));
if (process.argv[3]) {
  const [now, old] = process.argv.slice(2).map((f) => fs.readFileSync(f)), list = await packBlocks(now), l = await readBlocks(list, now.length, sha(now)), p = await plan(old, l);
  await join(old, l, p, T + "/x", async (a, n) => now.subarray(a, a + n)); ok("the parts make the new file", sha(fs.readFileSync(T + "/x")) === sha(now));
  console.log(`${path.basename(process.argv[2])}: ${((p.bytes + list.length) / 1e6).toFixed(1)} of ${(now.length / 1e6).toFixed(1)} MB in ${p.load.length} parts`);
} else {
  const old = randomBytes(6e6), now = Buffer.concat([old.subarray(0, 1e6), randomBytes(200_000), old.subarray(1_050_000, 4e6), Buffer.from("x"), old.subarray(4e6), randomBytes(9000)]);
  for (const [kind, arch] of [["appimage", "x64"], ["appimage", "arm64"], ["portable", "x64"]]) {
    const go = async (name, { list = null, status = 206, spoil = false, from = old } = {}) => {
      const exe = path.join(fs.mkdtempSync(T + "/c-"), "nx2upload"), copy = { kind, exe }, f = `nx2upload-9.9.9${wanted(copy, arch)}`, b = list ?? (await packBlocks(now)), url = (n) => `https://github.com/nx2upload/nx2upload/releases/download/v9.9.9/${n}`; fs.writeFileSync(exe, from);
      let bytes = 0, whole = 0; const end = { quit: 0 };
      const u = new Updater({ version: "0.0.1", arch, copy, shell: null, stay: true, changed() {}, busy: () => false, quit: () => { end.quit++; }, fetcher: async (a, o) => { a = String(a);
        if (a.includes("api.github.com")) return new Response(JSON.stringify([{ tag_name: "v9.9.9", draft: false, prerelease: false, body: "", assets: [[f, now], [f + ".blocks", b]].map(([n, d]) => ({ name: n, size: d.length, digest: `sha256:${sha(d)}`, browser_download_url: url(n) })) }]));
        if (a.endsWith(".blocks")) return new Response(b); const r = /^bytes=(\d+)-(\d+)$/.exec(o.headers.range ?? ""); if (!r) { whole++; return new Response("no", { status: 500 }); }
        const part = Buffer.from(now.subarray(+r[1], +r[2] + 1)); bytes += part.length; if (spoil) part[0] ^= 1; return new Response(part, { status }); } });
      await u.check(); await u.install(); const is = fs.readFileSync(exe); return { is, bytes, whole, quit: end.quit, left: fs.readdirSync(path.dirname(exe)).length, x: `${name} ${bytes} ${whole} ${JSON.stringify(u.state)}`, exe };
    };
    const g = await go("good"); ok(`${kind} ${arch}: only the new parts are loaded`, g.is.equals(now) && g.bytes < 700_000 && !g.whole && g.quit === 1 && g.left === 1, g.x); if (kind === "appimage" && process.platform !== "win32") ok("it can be started", (fs.statSync(g.exe).mode & 0o111) === 0o111);
    for (const [n, o] of [["a damaged part", { spoil: true }], ["a server without parts", { status: 200 }], ["a list of another file", { list: await packBlocks(old) }], ["a list that is damaged", { list: randomBytes(500) }], ["a copy with nothing in common", { from: randomBytes(5e6) }]]) { const r = await go(n, o); ok(`${n}: the whole download follows, and this copy stays`, r.is.equals(o.from ?? old) && r.whole === 1 && !r.quit && r.left === 1, r.x); }
  }
}
fs.rmSync(T, { recursive: true, force: true }); console.log(bad ? `blocks BAD ${bad}` : "blocks ALL OK"); process.exit(bad ? 1 : 0);
