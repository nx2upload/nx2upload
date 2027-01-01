// The projects that this app builds on, and exactly how. scripts/upstream.mjs reads this list to
// find upstream changes, and the Credits page shows it. "tracked" is the state this app was
// written against. What comes with the app is brought in by scripts/latest.mjs, and its versions are in BUNDLED. Keep NOTICE.md in step: node scripts/upstream.mjs --notice
import { BUNDLED } from "./generated/bundled.js";
/** The version that comes with this app. */
export const bundled = (name: string): { version: string; ref: string; date: string } | null => BUNDLED[name] ?? null;
export type Use = "code" | "protocol" | "format" | "data" | "design" | "bundled";
export interface Credit {
  name: string; by: string; repo: string; license: string | null; use: Use; what: string;
  tracked: { ref: string; date: string } | null;
  /** Upstream paths whose changes matter here. */ watch?: string[];
}
export const USES: Record<Use, string> = {
  code: "Its code is part of this app", protocol: "This app talks to it", format: "This app reads and writes its files",
  data: "Downloaded when you ask for it, not part of this app", design: "The idea for this app", bundled: "Comes with this app as a separate program, unchanged",
};
export const CREDITS: Credit[] = [
  { name: "KaiMods", by: "jasdhfafdsf-web", repo: "jasdhfafdsf-web/KaiMods", license: "GPL-2.0-or-later", use: "code", what: "Mods: conversion of downloads, conflicts, turning on and off, undo. Its files are compiled unchanged.",
    tracked: null },
  { name: "SW2Transfer", by: "Rodpad", repo: "Rodpad/SW2Transfer", license: "GPL-3.0", use: "code", what: "Faster transfers over Wi-Fi, with its web page, command line and FTP: its server runs inside the helper, compiled unchanged.", tracked: null },
  { name: "s2xfer", by: "imsynapse", repo: "imsynapse/s2xfer", license: "GPL-3.0", use: "protocol", what: "Transfers, the frame format of the helper, and the USB cable: Companion's USB code is adapted from it.", tracked: { ref: "e2386e4350c8", date: "" } },
  { name: "NXGallery", by: "Jonathan Verbeek; Switch 2 port by wowilookgood", repo: "wowilookgood/NXGallery", license: "MIT", use: "protocol", what: "Screenshots and clips in the console's storage.", tracked: { ref: "6e678a82dc8df17ebfd198bb30777d93492bc454", date: "2026-11-14" }, watch: ["app/source/core"] },
  { name: "nx2-flow", by: "Olmectron", repo: "Olmectron/nx2-flow", license: "MIT", use: "bundled", what: "Its game loader plays game files from the card. The USB drive reader in it is GPL-2.0-or-later.", tracked: null },
  { name: "KaiCheat", by: "Bryce4643", repo: "Bryce4643/KaiCheat", license: "GPL-2.0-only", use: "bundled", what: "Runs the cheats on the console. Its source and licenses are next to it, in plugin/kaicheat.", tracked: null },
  { name: "switch-cheats-db", by: "HamletDuFromage and the authors of the cheats", repo: "HamletDuFromage/switch-cheats-db", license: null, use: "data", what: "The cheats themselves.", tracked: null },
  { name: "kaiHEN", by: "ouncebrew, SeanHeuc and contributors", repo: "ouncebrew/kaihen", license: "GPL-2.0", use: "format", what: "The system that all of this runs on. Releases are downloaded when you choose one.", tracked: null },
  { name: "stb_truetype", by: "Sean Barrett", repo: "nothings/stb", license: "MIT", use: "code", what: "Draws the text of the app on the console. Public domain, or MIT.", tracked: null },
  { name: "Node.js for Mobile", by: "the nodejs-mobile and Node.js contributors", repo: "nodejs-mobile/nodejs-mobile", license: "MIT", use: "bundled", what: "Runs the app's core inside the Android app. Not part of the desktop app.", tracked: null },
  { name: "libkaihen", by: "kaiHEN contributors", repo: "SeanHeuc/kaihen", license: "ISC", use: "code", what: "Starts the helper as a kaiHEN plugin and answers kaiHEN's requests to it. Its files are compiled unchanged.",
    tracked: null },
  { name: "libounce", by: "ouncebrew, and the authors of libnx", repo: "ouncebrew/libounce", license: "ISC", use: "code", what: "The system library inside the helper. It comes from the ounce devkit when the helper is built.", tracked: null },
  { name: "sshd-switch2", by: "shubshub", repo: "shubshub/sshd-switch2", license: "GPL-3.0-or-later", use: "code", what: "SSH in the helper follows it: login, host key, line editor and library settings.", tracked: { ref: "76d4657", date: "2026-12-27" }, watch: ["source", "include", "wolf.mk"] },
  { name: "wolfSSL", by: "wolfSSL Inc.", repo: "wolfSSL/wolfssl", license: "GPL-3.0-or-later", use: "code", what: "Encryption for SSH in the helper, and for the updates that Companion gets from GitHub. The needed files are in vendor/wolfssl, unchanged.", tracked: null },
  { name: "wolfSSH", by: "wolfSSL Inc.", repo: "wolfSSL/wolfssh", license: "GPL-3.0-or-later", use: "code", what: "The SSH protocol in the helper. The needed files are in vendor/wolfssh, unchanged.", tracked: null },
  { name: "SeedSwap", by: "Hinoaaaaaf212", repo: "Hinoaaaaaf212/SeedSwap", license: "GPL-2.0", use: "format", what: "Installs the dumps that this app sends.", tracked: null },
  { name: "ps5upload", by: "phantomptr", repo: "phantomptr/ps5upload", license: "GPL-3.0", use: "design", what: "The list of features to have, and the overall idea.", tracked: { ref: "dcecf33e6d2f", date: "" } },
];
