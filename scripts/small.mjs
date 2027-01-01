// The small update: this app's own part, for copies with the same Electron and packaging (src/core/small.ts).
//   shell()       which Electron and packaging this is; scripts/app.mjs puts it into the app
//   small(os)     makes release/nx2upload-<version>-<os>-small-<shell>.br from the app that was just built
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const module = (n) => `${n} ${JSON.parse(readFileSync(`node_modules/${n}/package.json`, "utf8")).version}`;
/** Everything outside app.asar and plugin comes from these. A change of one of them needs a whole update. */
export function shell() {
  const h = createHash("sha256").update([module("electron"), module("electron-builder"), module("app-builder-lib")].join("\n"));
  h.update(readFileSync("electron-builder.yml", "utf8").replaceAll("\r\n", "\n"));
  for (const f of ["icon.icns", "icon.ico", "icon.png"]) h.update(sha(readFileSync(`build/${f}`)));
  return h.digest("hex").slice(0, 12);
}
function files(dir, at = "") {
  return readdirSync(join(dir, at), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => (e.isDirectory() ? files(dir, `${at}${e.name}/`) : [`${at}${e.name}`]));
}
export function pack(res, version, id) {
  const list = ["app.asar", ...files(join(res, "plugin")).map((f) => `plugin/${f}`)].map((path) => ({ path, data: readFileSync(join(res, path)) })), asar = list[0].data;
  // Electron's own check covers the text of the table: its length is the fourth number of the file.
  const head = { v: 1, version, shell: id, integrity: sha(asar.subarray(16, 16 + asar.readUInt32LE(12))), files: list.map(({ path, data }) => ({ path, size: data.length, sha256: sha(data) })) };
  const all = Buffer.concat([Buffer.from(JSON.stringify(head) + "\n"), ...list.map((f) => f.data)]);
  return { head, data: brotliCompressSync(all, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: all.length } }) };
}
export function small(os, version) {
  const id = shell(), at = os === "win" ? ["release/win-unpacked/resources"] : ["release/mac-arm64", "release/mac"].map((d) => `${d}/nx2upload.app/Contents/Resources`).filter(existsSync);
  if (!at.length || !existsSync(at[0])) throw new Error("There is no built app for the small update.");
  // One file serves both kinds of Mac.
  if (new Set(at.map((r) => JSON.stringify(["app.asar", ...files(join(r, "plugin")).map((f) => `plugin/${f}`)].map((f) => [f, sha(readFileSync(join(r, f)))])))).size > 1) throw new Error("The two Mac apps differ in more than Electron.");
  const others = readdirSync(at[0]).filter((n) => !["app.asar", "plugin", "driver", "icon.icns", "LICENSE.electron.txt", "LICENSES.chromium.html", "elevate.exe"].includes(n) && !n.endsWith(".lproj"));
  if (others.length) throw new Error(`The small update does not know these files: ${others.join(", ")}`);
  const { head, data } = pack(at[0], version, id);
  if (os === "mac") for (const r of at) { const have = JSON.parse(execFileSync("/usr/bin/plutil", ["-extract", "ElectronAsarIntegrity", "json", "-o", "-", join(r, "..", "Info.plist")], { encoding: "utf8" }))["Resources/app.asar"].hash; if (have !== head.integrity) throw new Error("Electron's checksum of app.asar is made in another way now."); }
  const to = `release/nx2upload-${version}-${os}-small-${id}.br`;
  writeFileSync(to, data);
  console.log(`${to}: ${(statSync(to).size / 1e6).toFixed(1)} MB`);
}
