// Bundles the window and the preload script; tsc builds everything else.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { transform } from "./strings.mjs";
// Puts the lookup of the translations around the texts of the window (src/locales).
const texts = { name: "texts", setup(b) { b.onLoad({ filter: /[\\/]src[\\/]ui[\\/][^\\/]+\.tsx?$/ }, ({ path }) => { const src = readFileSync(path, "utf8"); return { loader: path.endsWith("x") ? "tsx" : "ts", contents: basename(path) === "i18n.tsx" ? src : transform(path, src) }; }); } };
mkdirSync("dist/ui", { recursive: true });
await build({ entryPoints: ["src/ui/app.tsx"], outfile: "dist/ui/app.js", plugins: [texts], bundle: true, minify: true, jsx: "automatic", target: "chrome130", define: { "process.env.NODE_ENV": '"production"' } });
await build({ entryPoints: ["src/desktop/preload.cts"], outfile: "dist/desktop/preload.cjs", bundle: true, platform: "node", format: "cjs", external: ["electron"] });
await build({ entryPoints: ["src/desktop/usb-preload.cts"], outfile: "dist/desktop/usb-preload.cjs", bundle: true, platform: "node", format: "cjs", external: ["electron"] });
for (const f of ["index.html", "style.css", "usb.html"]) copyFileSync(`src/ui/${f}`, `dist/ui/${f}`);
copyFileSync("build/icon.png", "dist/ui/icon.png");
// The licenses of what is inside go with the app.
mkdirSync("dist/licenses", { recursive: true });
for (const [from, to] of [["LICENSE", "nx2upload.txt"], ["NOTICE.md", "NOTICE.md"], ["vendor/kaimods/LICENSE", "KaiMods.txt"], ["vendor/libkaihen/LICENSE", "libkaihen.txt"], ["vendor/wolfssl/COPYING", "GPL-3.0 (wolfSSL, wolfSSH, sshd-switch2).txt"], ["plugin/licenses/libounce-ISC.txt", "libounce.txt"], ["plugin/licenses/libnx-ISC.txt", "libnx.txt"]]) copyFileSync(from, `dist/licenses/${to}`);
