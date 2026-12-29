# Roadmap

There are no dates: this is made in spare time, and plans change. Is something missing?
[Open an issue](https://github.com/nx2upload/nx2upload/issues) and say what you would use it for.

## Planned

| What | Release |
|---|---|
| **Open a folder**: manage a copy of your SD card on the computer, or a card in a reader, like a console | 0.2.0 |
| **Sync that folder to the console**: one way, shows the changes first, never deletes by itself, leaves saves, captures and `/Nintendo` alone | 0.2.0 |
| The app in German, Spanish, Japanese, Korean and Chinese (Simplified) | 0.1.3 |
| Files in columns with drag and drop between them, all actions as buttons | 0.1.3 |
| **One table of saves per game**, on the console and the computer, also before a game starts: user, HOME or nx2-flow, created, last saved. The last played comes first. Delete a save, or copy one to HOME, with a backup | 0.1.3 |
| **Saves of games that run from the card** (nx2-flow, BreRun and others): list, back up and restore them on the Saves page, like those of installed games | 0.1.3 |
| **Faster transfers on by default**, once they have proven stable | Later |
| **Android app** (APK), to manage the console from a phone or tablet | Later |
| **Web version** for Docker and home servers: open nx2upload in a browser, with a login, and send files from the server | Later |
| USB while a game runs | Later |
| USB on Windows without setting up a driver by hand | Later |
| Start games from the computer. Apps can be started already | Later |
| Signed installers, so that macOS and Windows stop warning about them | Later |
| Full command line tool | Later |
| More automated tests | Later |
| More of what ps5upload can do: see [PORTING.md](PORTING.md) | Later |

## Completed

| What | Release |
|---|---|
| Faster Wi-Fi transfers, with [SW2Transfer](https://github.com/Rodpad/SW2Transfer) inside the console helper. Its web page, command line and FTP come with it | 0.1.3 |
| Each release is built with the newest version of the software in it, and says which | 0.1.3 |
| One file for the console: Companion brings the helper and the game loader, and installs them | 0.1.2 |
| Install with NetLoader from the homebrew menu | 0.1.2 |
| Drag and drop onto folders, to send files into them and to move files on the card | 0.1.2 |
| From Wi-Fi to the cable by itself, without a restart | 0.1.2 |
| Steadier FTP: fewer connections, and a new one when one drops | 0.1.2 |
| Backups item by item, with every version restored on its own | 0.1.2 |
| Transfers as a table, with duration, start and end | 0.1.2 |
| USB cable instead of Wi-Fi, for everything, while nx2uploader Companion is open | 0.1.1 |
| First-time setup without Wi-Fi, from a zip for the SD card | 0.1.1 |
| The helper answers again by itself after the console loses its network | 0.1.1 |
| One row per plugin in the kaiHEN list, also with a second copy on the card | 0.1.1 |
| Console programs built on GitHub, like the desktop app | 0.1.1 |
| Files, homebrew store, games, saves, mods, cheats, captures and kaiHEN in one app | 0.1.0 |
| nx2uploader Companion and the background helper for the console | 0.1.0 |
| Updates from within the app | 0.1.0 |

## Not planned

Getting or sharing console keys or games, changing the console's firmware or system software, or leaving out the
[safety checks](SAFETY.md).
