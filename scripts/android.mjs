// The files that go into the APK (android/build.sh): the core in one file for Node 18, the page, and the console pack.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const OUT = "dist/apk";
// The phone's Node has no language data: \p{L} and \p{N} are errors there, so their characters are written out.
const ranges = {};
const written = (name) => (ranges[name] ??= (() => {
  const is = new RegExp(`\\p{${name}}`, "u"), hex = (c) => `\\u{${c.toString(16)}}`;
  let out = "", from = -1;
  for (let c = 0; c <= 0x110000; c++) {
    const yes = c < 0x110000 && !(c >= 0xd800 && c < 0xe000) && is.test(String.fromCodePoint(c));
    if (yes && from < 0) from = c;
    if (!yes && from >= 0) { out += from === c - 1 ? hex(from) : `${hex(from)}-${hex(c - 1)}`; from = -1; }
  }
  return out;
})());
/** Only inside [ ]: elsewhere the characters would need brackets of their own. */
const spelled = (code) => code.replace(/\[(?:[^\]\\\n]|\\.)*\]/g, (set) => set.replace(/(\\{1,2})p\{(L|N)\}/g, (_, slash, n) => written(n).replaceAll("\\", slash)));
for (const f of ["dist/android/main.js", "dist/ui/app.js"]) if (!existsSync(f)) throw new Error("Run npm run build first.");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT + "/ui", { recursive: true });
await build({
  entryPoints: ["dist/android/main.js"], outfile: OUT + "/main.mjs", bundle: true, platform: "node", format: "esm", target: "node18", external: ["cpu-features"],
  banner: { js: 'import { createRequire as nx2Require } from "node:module"; const require = nx2Require(import.meta.url), __filename = new URL(import.meta.url).pathname, __dirname = __filename.slice(0, __filename.lastIndexOf("/"));' },
  plugins: [{ name: "native", setup(b) {
    b.onResolve({ filter: /^node:zlib$/ }, (a) => (/android[\\/]zlib\.js$/.test(a.importer) ? { path: a.path, external: true } : { path: resolve("dist/android/zlib.js") }));
    b.onLoad({ filter: /\.node$/ }, () => ({ contents: "throw new Error('not on Android')", loader: "js" })); } }], // ssh2 works without its faster code
});
{
  const f = OUT + "/main.mjs", code = spelled(readFileSync(f, "utf8")), no = /\\[pP]\{|\bIntl\b|new TextDecoder\((?!\)|["']utf-?8)/i.exec(code);
  if (no) throw new Error(`The phone's Node cannot do this: ${code.slice(Math.max(0, no.index - 80), no.index + 60)}`);
  writeFileSync(f, code);
}
await build({ entryPoints: ["dist/android/bridge.js"], outfile: OUT + "/ui/bridge.js", bundle: true, minify: true, target: "chrome100" });
const html = readFileSync("dist/ui/index.html", "utf8"), put = (t, a, b) => { if (!t.includes(a)) throw new Error(`index.html: ${a}`); return t.replace(a, b); };
writeFileSync(OUT + "/ui/index.html", put(put(put(html, "media-src nx2clip:", "media-src 'self'; connect-src 'self'"), '<script src="app.js">', '<script src="bridge.js"></script><script src="app.js">'), '<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">'));
for (const f of ["app.js", "style.css", "icon.png"]) cpSync(`dist/ui/${f}`, `${OUT}/ui/${f}`);
cpSync("dist/licenses", OUT + "/licenses", { recursive: true });
cpSync("android/node-LICENSE.txt", OUT + "/licenses/nodejs-mobile.txt");
for (const f of ["VERSION", "nx2upload.nso", "nx2upload.nro", "toolbox.json", "nx2-game.nro", "nx2-game-LICENSES.txt", "kaicheat"]) if (existsSync(`plugin/${f}`) || !process.argv.includes("--test")) cpSync(`plugin/${f}`, `${OUT}/plugin/${f}`, { recursive: true });
console.log("dist/apk is ready");
