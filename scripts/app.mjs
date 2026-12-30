// Builds the app.
//   node scripts/app.mjs                the app itself, for this computer, in release/
//   node scripts/app.mjs mac|win|linux  installers for that system
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { shell, small } from "./small.mjs";
const what = process.argv[2];
if (what && !["mac", "win", "linux"].includes(what)) { console.error("node scripts/app.mjs [mac|win|linux]"); process.exit(1); }
for (const f of ["nx2upload.nso", "nx2upload.nro", "nx2-game.nro", "kaicheat/subsdk9"]) if (!existsSync(`plugin/${f}`)) { console.error(`plugin/${f} is missing: see plugin/README.md`); process.exit(1); }
const version = readFileSync("plugin/VERSION", "utf8").trim(); // one number for the app and the console pack
const run = (...a) => { const r = spawnSync(process.execPath, a, { stdio: "inherit" }); if (r.status !== 0) process.exit(r.status ?? 1); };
run("node_modules/typescript/bin/tsc", "-p", ".");
run("scripts/bundle.mjs");
writeFileSync("dist/shell.json", JSON.stringify({ shell: shell() }) + "\n");
run("node_modules/electron-builder/cli.js", ...(what ? [`--${what}`] : ["--dir"]), "--publish", "never", `-c.extraMetadata.version=${version}`);
if (what === "mac" || what === "win") small(what, version);
console.log("Done: see the release folder.");
