// The projects that this app builds on, and exactly how. scripts/upstream.mjs reads this list to
// find upstream changes, and the Credits page shows it. "tracked" is the state this app was
// written against. Keep NOTICE.md in step: node scripts/upstream.mjs --notice
export type Use = "code" | "protocol" | "format" | "data" | "design" | "bundled";
export interface Credit {
  name: string; by: string; repo: string; license: string | null; use: Use; what: string;
  tracked: { ref: string; date: string } | null;
  /** Files that are in this source tree unchanged: folder upstream, folder here, names. */
  vendored?: { from: string; to: string; files: string[] };
  /** Upstream paths whose changes matter here. */ watch?: string[];
}
export const USES: Record<Use, string> = {
  code: "Its code is part of this app", protocol: "This app talks to it", format: "This app reads and writes its files",
  data: "Downloaded when you ask for it, not part of this app", design: "The idea for this app", bundled: "Comes with this app as a separate program, unchanged",
};
export const CREDITS: Credit[] = [
  { name: "KaiMods", by: "jasdhfafdsf-web", repo: "jasdhfafdsf-web/KaiMods", license: "GPL-2.0-or-later", use: "code", what: "Mods: conversion of downloads, conflicts, turning on and off, undo. Its files are compiled unchanged.",
    tracked: { ref: "6904f967939c7287ceae6f07edb929e44c4d8a20", date: "2026-12-12" },
    vendored: { from: "source", to: "vendor/kaimods/source", files: ["convert.c", "convert.h", "gamefiles.c", "gamefiles.h", "ini.c", "ini.h", "log.h", "mods.c", "mods.h", "util.c", "util.h"] } },
  { name: "SW2Transfer", by: "Rodpad", repo: "Rodpad/SW2Transfer", license: "GPL-3.0", use: "protocol", what: "Fast transfers. Written from the HTTP API in its README.", tracked: { ref: "a7f151c36c46", date: "" }, watch: ["README.md"] },
  { name: "s2xfer", by: "imsynapse", repo: "imsynapse/s2xfer", license: "GPL-3.0", use: "protocol", what: "Transfers, the frame format of the helper, and the USB cable: Companion's USB code is adapted from it.", tracked: { ref: "e2386e4350c8", date: "" } },
  { name: "NXGallery", by: "Jonathan Verbeek; Switch 2 port by wowilookgood", repo: "wowilookgood/NXGallery", license: "MIT", use: "protocol", what: "Screenshots and clips in the console's storage.", tracked: { ref: "6e678a82dc8df17ebfd198bb30777d93492bc454", date: "2026-11-14" }, watch: ["app/source/core"] },
  { name: "nx2-flow", by: "Olmectron", repo: "Olmectron/nx2-flow", license: "MIT", use: "bundled", what: "Its game loader plays game files from the card. The USB drive reader in it is GPL-2.0-or-later.", tracked: null },
  { name: "KaiCheat", by: "Bryce4643", repo: "Bryce4643/KaiCheat", license: "GPL-2.0-only", use: "bundled", what: "Runs the cheats on the console. Its source and licenses are next to it, in plugin/kaicheat.", tracked: { ref: "ebeb755764e92351391c73dc1662d5675a53c8a7", date: "2026-12-07" }, watch: ["README.md", "manager/source/install.c", "manager/source/buildid.c"] },
  { name: "switch-cheats-db", by: "HamletDuFromage and the authors of the cheats", repo: "HamletDuFromage/switch-cheats-db", license: null, use: "data", what: "The cheats themselves.", tracked: null },
  { name: "kaiHEN", by: "ouncebrew, SeanHeuc and contributors", repo: "ouncebrew/kaihen", license: "GPL-2.0", use: "format", what: "The system that all of this runs on. Releases are downloaded when you choose one.", tracked: null },
  { name: "stb_truetype", by: "Sean Barrett", repo: "nothings/stb", license: "MIT", use: "code", what: "Draws the text of the app on the console. Public domain, or MIT.", tracked: { ref: "9f755b604db3", date: "2026-11-12" }, watch: ["stb_truetype.h"] },
  { name: "libkaihen", by: "kaiHEN contributors", repo: "SeanHeuc/kaihen", license: "ISC", use: "code", what: "Starts the helper as a kaiHEN plugin and answers kaiHEN's requests to it. Its files are compiled unchanged.",
    tracked: { ref: "65f666dad383f8198a29bf7c502a990dfc9b72a7", date: "2026-12-19" },
    vendored: { from: "libkaihen", to: "vendor/libkaihen", files: ["LICENSE", "include/kaihen.h", "include/kaihen/patch.h", "include/kaihen/patch_protocol.h", "include/kaihen/plugin.h", "include/kaihen/protocol.h", "source/cmif_server.hpp", "source/plugin_runtime.cpp", "source/plugin_server.cpp", "source/plugin_startup.h"] } },
  { name: "libounce", by: "ouncebrew, and the authors of libnx", repo: "ouncebrew/libounce", license: "ISC", use: "code", what: "The system library inside the helper. It comes from the ounce devkit when the helper is built.", tracked: null },
  { name: "sshd-switch2", by: "shubshub", repo: "shubshub/sshd-switch2", license: "GPL-3.0-or-later", use: "code", what: "SSH in the helper follows it: login, host key, line editor and library settings.", tracked: { ref: "76d4657", date: "2026-12-27" }, watch: ["source", "include", "wolf.mk"] },
  { name: "wolfSSL", by: "wolfSSL Inc.", repo: "wolfSSL/wolfssl", license: "GPL-3.0-or-later", use: "code", what: "Encryption for SSH in the helper. The needed files are in vendor/wolfssl, unchanged.", tracked: { ref: "3c5eead44904df64e6a5a1f4ebdce377d35a849a", date: "" }, watch: ["wolfcrypt/src"] },
  { name: "wolfSSH", by: "wolfSSL Inc.", repo: "wolfSSL/wolfssh", license: "GPL-3.0-or-later", use: "code", what: "The SSH protocol in the helper. The needed files are in vendor/wolfssh, unchanged.", tracked: { ref: "8221e4ee48c93da6cea3325a91de2ecc00ae5f56", date: "" }, watch: ["src"] },
  { name: "SeedSwap", by: "Hinoaaaaaf212", repo: "Hinoaaaaaf212/SeedSwap", license: "GPL-2.0", use: "format", what: "Installs the dumps that this app sends.", tracked: null },
  { name: "ps5upload", by: "phantomptr", repo: "phantomptr/ps5upload", license: "GPL-3.0", use: "design", what: "The list of features to have, and the overall idea.", tracked: { ref: "dcecf33e6d2f", date: "" } },
];
