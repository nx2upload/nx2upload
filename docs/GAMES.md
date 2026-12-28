# Games

For games that you own. The page has two parts: Dump, which works with other homebrew apps, and
Install, which the helper does itself.

## Dump

[KaiDump](https://github.com/BlafKing/KaiDump) dumps installed games and the game card in the slot.
nx2upload installs it from the Store, starts it through nx2uploader Companion, collects the result and checks it.
You choose the game on the console, because KaiDump has no remote control. Dumps by OunceCake
(`/switch/OunceCake/dumps`) and game card backups by nx2-flow (`/nx2-flow/games/*.xci`) are listed
as well.

- **From the card:** copies a finished dump to `Game dumps` in your download folder.
- **Straight from KaiDump:** with FTP as KaiDump's destination, the dump comes over the network and
  uses no space on the SD card. KaiDump's server uses port 5000, or the next free one up to 5009.
  nx2upload tells it from ftpd by its greeting.
- **Use in SeedSwap:** moves a NUP or XCI to SeedSwap's folder on the card.

| Format | What is checked on this computer |
|---|---|
| NUP | The table and the SHA-256 of every uncompressed file. An unfinished one is refused before it is copied. |
| XCI | Every content file whose name is its SHA-256. |
| TAR | That it is complete. The format has no checksums. |
| Unpacked files | Only the transfer. At most 2000 files: use NUP or TAR for more. |

Limits of KaiDump, from its README: updates of Switch 1 games cannot be dumped, and updates of
Switch 2 games only when kaiHEN was started through that game.

## Install

Installs NSP files to the HOME Menu through the helper, without another app and without prod.keys.
The computer checks every file, sends it into the console's game storage, and the helper checks it
again and registers the title. The rules are in [SAFETY.md](SAFETY.md), the calls in
`plugin/source/titles.c`. One NSP holds one title: the game first, then its update and DLC.

| Format | |
|---|---|
| NSP | Installed as it is, with Nintendo's signatures. |
| NSZ, XCZ | Refused for now: they have to be unpacked and encrypted again first. |
| XCI | Refused: its files are signed for a game card. |
| NUP | Refused for now: KaiDump's format holds unpacked files without signatures. |

A cancelled or lost transfer starts again from zero.
