// What hpak (github.com/ouncebrew/hpak) looks for in a release: package.json, icon.jpg and the program under a name that never changes.
//   node scripts/hpak.mjs <folder>
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const to = process.argv[2], version = readFileSync("plugin/VERSION", "utf8").trim(), two = (n) => String(n).padStart(2, "0"), d = new Date();
if (!to || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("node scripts/hpak.mjs <folder>, with a version like 1.2.3 in plugin/VERSION");
// The points of the release notes that are about the console.
const news = readFileSync(".github/release-notes.md", "utf8").split("\n").filter((l) => l.startsWith("- [COMPANION] ")).map((l) => "- " + l.slice(14).replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"));
writeFileSync(join(to, "package.json"), JSON.stringify({
  title: "nx2upload Companion", author: "nx2upload", version,
  description: "Files, homebrew, saves and kaiHEN plugins, with an app for your computer.",
  details: "The console's part of nx2upload. It installs a small kaiHEN plugin that lets the nx2upload app on Windows, Mac or Linux send files over Wi-Fi or USB, manage homebrew, mods, cheats and saves, and make backups.\n\nOpen it once from the homebrew menu and choose Install. The app for your computer is at github.com/nx2upload/nx2upload.",
  license: "GPLv3", changelog: news.join("\n") || `Version ${version}.`,
  date: `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`,
  dependencies: {}, requiredDeletion: [],
  // hpak asks before it deletes these: settings and the plugin.
  userDeletion: ["sdmc:/switch/nx2upload", "sdmc:/kaihen/plugins/nx2upload/nx2upload.nso"],
}, null, 2) + "\n");
copyFileSync("plugin/app/icon.jpg", join(to, "icon.jpg"));
copyFileSync("plugin/nx2upload.nro", join(to, "nx2upload.nro"));
