// Companion updates apps from GitHub without a computer. GitHub is played by a server of this computer.
// npm run test:updates, after "make -C plugin host". FONT: any .ttf file. Needs openssl.
import { createHash } from "node:crypto"; import fs from "node:fs"; import https from "node:https"; import os from "node:os"; import path from "node:path"; import { execFileSync, spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
const D = fileURLToPath(new URL("../", import.meta.url)), SHOTS = process.env.SHOTS; process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "nx2updates-")));
let bad = 0, port = 28871; const ok = (n, c, x = "") => { console.log(c ? "ok  " : "FAIL", n, c ? "" : x); if (!c) bad++; };
const limit = setTimeout(() => { console.log("FAIL took too long"); process.exit(1); }, 100_000), sha = (b) => createHash("sha256").update(b).digest("hex");
const cert = (name, hosts) => { execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "30", "-subj", `/CN=${hosts[0]}`, "-addext", `subjectAltName=${hosts.map((h) => `DNS:${h}`).join(",")}`, "-keyout", `${name}.key`, "-out", `${name}.pem`], { stdio: "ignore" }); return { key: fs.readFileSync(`${name}.key`), cert: fs.readFileSync(`${name}.pem`) }; };
const good = cert("good", ["github.com", "api.github.com", "release-assets.githubusercontent.com"]), wrong = cert("wrong", ["example.com"]);
const nro = (text, s2 = true, size = 300_000) => { const b = Buffer.alloc(size, text); b.fill(0, 0, 0x1000); b.write("NRO0", 0x10); b.writeUInt32LE(size, 0x18); if (s2) b.write("OUN0", 0x200); return b; };
const files = {}, asked = []; let slow = false;
const release = (tag, l) => ({ tag_name: tag, body: 'A "quoted" note, {braces} and [lists] \\ é', author: { name: "x" }, assets: l.map(([name, data, digest = `sha256:${sha(data)}`]) => { files[`/dl/${tag}/${name}`] = data; return { uploader: { name: "nobody" }, name, size: data.length, digest, browser_download_url: `https://github.com/dl/${tag}/${name}` }; }) });
const NEW = nro("new "), RELEASES = {
  "a/good": release("v1.10.0", [["readme.txt", Buffer.from("x")], ["Good.nro", NEW]]), "a/same": release("2.0", [["same.nro", nro("same")]]), "a/damaged": release("3.0", [["damaged.nro", nro("what came"), `sha256:${sha("another")}`]]),
  "a/old": release("4.0", [["old.nro", nro("switch 1", false)]]), "a/zipped": release("5.0", [["zipped.zip", Buffer.from("PK")]]), "nx2upload/nx2upload": release("v0.1.4", [["nx2upload-0.1.4-linux.deb", Buffer.from("x")], ["nx2upload-0.1.4-switch2-companion.nro", nro("me")]]) };
const PRE = { "a/early": release("v2.0-beta", [["early.nro", nro("early")]]) }; // a project without a release that is not a pre-release
const answer = (q, r) => { const h = q.headers.host, u = q.url; asked.push(h + u);
  if (h === "api.github.com") { const early = PRE[/^\/repos\/(.+)\/releases\?per_page=1$/.exec(u)?.[1]], x = RELEASES[/^\/repos\/(.+)\/releases\/latest$/.exec(u)?.[1]] ?? (early && [early]); r.writeHead(x ? 200 : 404); const t = JSON.stringify(x ?? {}); r.write(t.slice(0, 100)); return void r.end(t.slice(100)); } // in chunks
  if (h === "github.com") { r.writeHead(302, { "content-security-policy": "x".repeat(6000), location: `https://release-assets.githubusercontent.com${u}?sig=${"s".repeat(800)}` }); return void r.end(); }
  const b = files[u.split("?")[0]]; if (!b) { r.writeHead(404); return void r.end(); } r.writeHead(200, { "content-length": b.length });
  if (!slow) return void r.end(b); r.write(b.subarray(0, 50_000)); }; // and then nothing more
const serve = async (c) => { const s = https.createServer(c, answer); await new Promise((r) => s.listen(0, "127.0.0.1", r)); return s; };
const web = await serve(good), other = await serve(wrong);
const put = (p, d) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); }, app = (r, n) => fs.readFileSync(`${r}/switch/${n}/${n}.nro`);
// name: [repo, version]
const card = (name, apps) => { const R = `${process.cwd()}/${name}`; put(R + "/kaihen/plugins/nx2upload/nx2upload.nso", "x"); put(R + "/switch/nx2upload/data/token", "c".repeat(64)); put(R + "/switch/nx2upload/nx2upload.nro", nro("old me"));
  const l = {}; for (const [n, [repo, version]] of Object.entries(apps)) { put(`${R}/switch/${n}/${n}.nro`, nro("old ")); l[`github.com/${repo}#${n}`] = { title: `App ${n}`, version, sha256: sha(nro("old ")), exe: `/switch/${n}/${n}.nro`, files: [`/switch/${n}/${n}.nro`], installedAt: 5, source: "s", skipped: [] }; }
  put(R + "/switch/nx2upload/data/installed.json", JSON.stringify({ version: 1, apps: l }, null, 1)); return R; };
const recs = (R) => JSON.parse(fs.readFileSync(R + "/switch/nx2upload/data/installed.json", "utf8")).apps;
const run = async (R, script, env = {}, name = "") => { const out = `${process.cwd()}/out-${port}`; fs.mkdirSync(out); const p = spawn(D + "plugin/build/nx2app-host", [R, process.env.FONT, out, script], { env: { ...process.env, APP_VERSION: "0.1.4", PORT: String(port++), USB_PORT: String(port++), WEB_PORT: String(web.address().port), WEB_ROOT: String(good.cert), ...env } });
  let t = ""; for (const s of [p.stdout, p.stderr]) s.on("data", (b) => { t += b; }); const code = await new Promise((r) => p.on("exit", r)), log = (() => { try { return fs.readFileSync(R + "/switch/nx2upload/data/app.log", "utf8"); } catch { return ""; } })();
  if (SHOTS && name) for (const f of fs.readdirSync(out)) fs.copyFileSync(`${out}/${f}`, `${SHOTS}/${name}-${f}`); return { code, t, log }; };
// To the Apps page, look, agree to going online, wait. Then a updates all.
const LOOK = "wRR-a", old = nro("old ");
const said = (r) => r.log.split("\n").filter((l) => /says|cannot/.test(l)).join(" | ") + r.t.slice(-600);
await Promise.all([
  async () => { const R = card("all", { good: ["a/good", "1.9.3"], same: ["a/same", "2.0"], zipped: ["a/zipped", "4.9"], gone: ["a/gone", "1.0"] }), before = asked.length, r = await run(R, LOOK + "wwswaww.s", {}, "updates");
    ok("the newer one is offered, the rest is explained", /1 update\. App good v1\.10\.0\. 1 more can be updated from nx2upload on your computer\. 1 could not be compared/.test(r.log), said(r));
    ok("it is replaced, and the list says so", app(R, "good").equals(NEW) && recs(R)["github.com/a/good#good"].version === "1.10.0" && recs(R)["github.com/a/good#good"].sha256 === sha(NEW) && recs(R)["github.com/a/good#good"].source === "s", said(r));
    ok("nothing else changes and nothing is left over", ["same", "zipped", "gone"].every((n) => app(R, n).equals(old)) && recs(R)["github.com/a/same#same"].version === "2.0" && fs.readdirSync(R + "/switch/good").join() === "good.nro" && !fs.readdirSync(R + "/switch/nx2upload/data").some((f) => /\.new$/.test(f)) && r.code === 0, r.t.slice(-900));
    ok("nobody is asked before the user agrees", (await run(card("ask", { good: ["a/good", "1.9.3"] }), "wRR-ww")).code === 0 && asked.length > before); },
  async () => { const R = card("damaged", { damaged: ["a/damaged", "2.0"] }), r = await run(R, LOOK + "wwaww"); ok("a wrong checksum changes nothing", /does not match GitHub's checksum/.test(r.log) && app(R, "damaged").equals(old) && recs(R)["github.com/a/damaged#damaged"].version === "2.0", said(r)); },
  async () => { const R = card("early", { early: ["a/early", "1.0"] }), r = await run(R, LOOK + "wwaww"); ok("a project with pre-releases only", app(R, "early").equals(nro("early")), said(r)); },
  async () => { const R = card("others", { same: ["a/same", "2.0"] }); put(R + "/switch/other/other.nro", nro("other")); const r = await run(R, LOOK + "ww"); ok("apps that are not in the list are not called up to date", /Nothing to update here/.test(r.log) && /1 other app was not looked up/.test(r.log), said(r)); },
  async () => { const R = card("old", { old: ["a/old", "2.0"] }), r = await run(R, LOOK + "wwaww"); ok("a Switch 1 build is refused", /for Switch 1/.test(r.log) && app(R, "old").equals(old), said(r)); },
  async () => { const R = card("self", {}), r = await run(R, LOOK + "wwaww", { APP_VERSION: "0.1.3" }); ok("Companion updates itself", fs.readFileSync(R + "/switch/nx2upload/nx2upload.nro").equals(nro("me")), said(r)); },
  async () => { const R = card("fake", { good: ["a/good", "1.9.3"] }), r = await run(R, LOOK + "ww", { WEB_PORT: String(other.address().port), WEB_ROOT: String(wrong.cert) }), q = await run(card("fake2", { good: ["a/good", "1.9.3"] }), LOOK + "ww", { WEB_ROOT: String(wrong.cert) }), z = await run(card("fake3", { good: ["a/good", "1.9.3"] }), LOOK + "ww", { WEB_PORT: "1" });
    ok("somebody else's certificate, and an unknown one, are refused", /not GitHub/.test(r.log) && /not GitHub/.test(q.log), said(r) + said(q)); ok("no internet is said plainly", /cannot be reached/.test(z.log), said(z)); },
  async () => { const R = card("cut", { good: ["a/good", "1.9.3"] }); fs.renameSync(R + "/switch/good/good.nro", R + "/switch/good/good.nro.old"); await run(R, "w"); ok("a replacement that was cut off is undone at the next start", app(R, "good").equals(old)); },
].map((f) => f()));
slow = true;
{ const R = card("stop", { good: ["a/good", "1.9.3"] }), at = Date.now(), r = await run(R, LOOK + "wwa....sbww", {}, "stop"); ok("Stop ends it soon and changes nothing", /It was stopped/.test(r.log) && app(R, "good").equals(old) && Date.now() - at < 25_000 && r.code === 0, said(r)); }
{ const R = card("close", { good: ["a/good", "1.9.3"] }), at = Date.now(), r = await run(R, LOOK + "wwa...."); ok("closing the app in the middle is safe", app(R, "good").equals(old) && Date.now() - at < 20_000 && r.code === 0, said(r)); }
ok("only GitHub's own addresses were asked", asked.every((a) => /^(api\.github\.com|github\.com|release-assets\.githubusercontent\.com)\//.test(a)));
clearTimeout(limit); web.closeAllConnections(); other.closeAllConnections(); web.close(); other.close(); console.log(bad ? "BAD " + bad : "updates ALL OK"); process.exit(bad ? 1 : 0);
