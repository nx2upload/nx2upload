# What ps5upload has that this app could have

Compared on 2026-12-28 with ps5upload's README. "Through" names the Switch 2 tool that does the
part on the console.

## Reuse and upstream

The aim is to reuse, with credit, and to take later fixes with little work. `src/core/credits.ts`
lists every project, its license, the commit this app was written against and how it is used. The
Credits page and NOTICE.md come from it.

- `node scripts/upstream.mjs` shows what changed upstream in the parts that matter here, and whether
  our copies of files are still unchanged.
- `node scripts/latest.mjs` brings in the newest version of everything that comes with the app, and writes the versions
  down. Each build on GitHub runs it first, so a release always has the newest. If one no longer fits, the build fails. `hold` in that script keeps
  one at an older commit until the app follows.
- KaiCheat is GPL-2.0-only, which cannot be combined with this app's GPL-3.0-or-later. Its module comes along
  as a separate, unchanged program with its source (`plugin/kaicheat`). SW2Transfer is GPL-3.0: its server is
  compiled unchanged into the helper, and `plugin/fast` joins the two. switch-cheats-db states no license. No code of KaiCheat, and nothing of that list, is in the app itself. The app follows their
  documentation and file formats.

## Files on the SD card only: built

These need nothing new on the console side and fit SAFETY.md.

| ps5upload | Here | Through |
|---|---|---|
| Cheats | List cheats per game, add them from switch-cheats-db, turn them on and off. Files: `/kaihen/contents/<id>/cheats/<build>.txt` and `toggles.txt`. Switch 1 games only. | KaiCheat, which comes with the app and goes into a game along with its cheats. |
| (none) Mods | List, install from an archive, turn on and off per game, show conflicts. Files: `/kaihen/contents/<id>/`. | kaiHEN's LayeredFS. Uses KaiMods' own code and records, so both manage the same mods. |
| Automatic save backups | Copy every save that changed whenever the console is connected, keep versions. | none |
| Disk usage, clean-up, duplicates | What fills the card, leftovers of transfers, the same dump twice. | none |
| Home page, health | One page: kaiHEN version, updates for apps, plugins that failed, free space, unfinished work. | none |
| Bug report | One archive with the app's log, the helper's log and plugin-status.txt, without addresses and tokens. | none |
| Unpack archives on the way | Send a .zip and have its contents arrive. | none |

## Second review: built

Compared again on 2026-12-28, at the same commit (`dcecf33e6d2f`), this time with the source of about
25 screens. The code here is our own.

Space check before sending, keep awake, "Stalled" and time so far, send next, plain errors, comparison
before sending, command palette and shortcut list, capture viewer, recent and pinned folders,
right-click menu, running transfer on Home, setup checklist, two panes, drag out, trash with undo,
read-only API and MCP.

Different on purpose: "Send now" there stops the running upload. Here "Send next" waits for it, because
SW2Transfer cannot continue a stopped file. Their API has no password and can change things. Ours wants
a token and only reads.

## With a tool open or running on the console

| ps5upload | Here | Through | Note |
|---|---|---|---|
| Fast uploads | Built, with its own protocol. Its author measured 99 MB/s up, against 9.2 MB/s for ftpd. | SW2Transfer | Can run as a plugin. Its source is public, under GPL-3.0. |
| Screenshots and clips | Built: browse and copy the album, also what is in the console's storage. | NXGallery (web server, port 1234) | Must be open. Reads through the system's album service. |
| Save sync between devices | Run its server inside this app. | Hozon | Hozon overwrites saves in the console. Its author warns about lost saves. |
| Reload after an update | Open KaiHEN Updater and choose Reload: no restart. | kaihen-updater | Needs a kaiHEN with hot reload. `system.json` of 20261219.1 has `hen_reload: 1`. |

## Bigger, or with a catch

| ps5upload | Why it waits |
|---|---|
| Play and stream | OunceDVR streams picture and sound at up to 1080p120, but takes no controller input. It replaces kaiHEN files with patched ones made for 20261201.1, so it would undo a newer fork. |
| API that can change things | The read-only one is built. Writing needs a confirmation in this app for each step. NS2MCP can write to system memory, so it is not a base for this. |
| Crash reports | Chlorine needs a patched kaiHEN and writes to the console's error log. Its author warns of a ban. |
| Phone and browser access | Needs a login design first. |

## No tool found

Rest mode, wake, restart and power off; temperatures and fan; trophies and accounts; Play Rooms.
