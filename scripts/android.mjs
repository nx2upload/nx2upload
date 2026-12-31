// The files that go into the APK (android/build.sh): the core in one file for Node 18, the page, and the console pack.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const OUT = "dist/apk";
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
await build({ entryPoints: ["dist/android/bridge.js"], outfile: OUT + "/ui/bridge.js", bundle: true, minify: true, target: "chrome100" });
const html = readFileSync("dist/ui/index.html", "utf8"), put = (t, a, b) => { if (!t.includes(a)) throw new Error(`index.html: ${a}`); return t.replace(a, b); };
writeFileSync(OUT + "/ui/index.html", put(put(put(html, "media-src nx2clip:", "media-src 'self'; connect-src 'self'"), '<script src="app.js">', '<script src="bridge.js"></script><script src="app.js">'), '<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">'));
for (const f of ["app.js", "style.css", "icon.png"]) cpSync(`dist/ui/${f}`, `${OUT}/ui/${f}`);
cpSync("dist/licenses", OUT + "/licenses", { recursive: true });
for (const f of ["VERSION", "nx2upload.nso", "nx2upload.nro", "toolbox.json", "nx2-game.nro", "nx2-game-LICENSES.txt", "kaicheat"]) if (existsSync(`plugin/${f}`) || !process.argv.includes("--test")) cpSync(`plugin/${f}`, `${OUT}/plugin/${f}`, { recursive: true });
console.log("dist/apk is ready");
