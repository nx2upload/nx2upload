# Roadmap

There are no dates: this is made in spare time, and plans change. Is something missing?
[Open an issue](https://github.com/nx2upload/nx2upload/issues) and say what you would use it for.

## Planned

| What |
|---|
| **Update kaiHEN from Companion**, without a computer: the same fork only, everything checked before a file is replaced, the old version kept on the SD card, and an update that was cut off is finished or undone |
| **Open a folder**: manage a copy of your SD card on the computer, or a card in a reader, like a console |
| **Sync that folder to the console**: one way, shows the changes first, never deletes by itself, leaves saves, captures and `/Nintendo` alone |
| **NAS support**: keep games on a NAS and copy them to the console when you want to play, with their saves backed up. The idea comes from [NAS Game Shelf](https://github.com/bawanag/nas-game-shelf-switch2) by bawanag |
| **Backups to your own cloud or NAS** (WebDAV, Nextcloud and others): your computer or phone sends them, so the console stays offline and no password is stored on the SD card |
| **Basic Switch 1 support**: recognize the console, then files, previews, storage, captures on the SD card and Switch 1 apps, over FTP. What only fits a Switch 2 stays hidden |
| **Where each game is stored**: in the console's memory or on the SD card, how large it is, and how to move it in System Settings. nx2upload only shows this and moves nothing |
| **Move to a new SD card**: a full copy, with every file checked |
| **USB for the Android app.** It connects over Wi-Fi for now |
| **Web version** for Docker and home servers: open nx2upload in a browser, with a login, and send files from the server |
| USB while a game runs |
| Start games from the computer. Apps can be started already |
| Signed installers, so that macOS and Windows stop warning about them |
| Full command line tool |
| More automated tests |
| More of what ps5upload can do: see [PORTING.md](PORTING.md) |

## Completed

| What | Release |
|---|---|
| **USB on Windows with no manual driver**: the Setup program installs WinUSB for the console, or skip it for Wi-Fi | 0.1.7 |
| **Small updates** for macOS, Windows and the Linux AppImage | 0.1.5 |
| **Android app**, to manage the console from a phone or tablet over Wi-Fi | 0.1.6 |
| **A second device** can use the helper, with the access token from the SD card | 0.1.6 |
| **Grid view** in Companion for Games, Apps and Store | 0.1.6 |
| **kaiHEN's version in Companion**, and a notice when a newer one is out | 0.1.6 |
| **Files that an app brings along** (plugins, libraries, settings) can be installed, with Undo | 0.1.6 |
| **kaiHEN 1.0.0:** starting plugins with kaiHEN | 0.1.5 |
| **Filters, search and sort** for the games in Companion | 0.1.5 |
| Downloads and GitHub stars in Companion's Store | 0.1.5 |
| **Update apps on the console without a computer**, from nx2upload Companion | 0.1.4 |
| **Store in nx2upload Companion**, online and offline, and the filters All, Installed and Updates Pending | 0.1.4 |
| **Automatic backups of saves**: every save that changed is copied to the computer | 0.1.4 |
| **Storage page**: what fills the SD card, as rings and as a list | 0.1.4 |
| Home with the games played last, the latest captures, and whether every save is backed up | 0.1.4 |
| One folder on the computer for downloads and backups | 0.1.4 |
| nx2upload Companion in light or dark, as the console's theme | 0.1.4 |
| Faster transfers on by default | 0.1.3 |
| Touch scrolling in nx2upload Companion | 0.1.3 |
| One folder on the SD card for everything of this app | 0.1.3 |
| The app in German, Spanish, Japanese, Korean and Chinese (Simplified) | 0.1.3 |
| Files in columns with drag and drop between them, all actions as buttons | 0.1.3 |
| **One table of saves per game**, on the console and the computer, also before a game starts: user, HOME or nx2-flow, created, last saved. The last played comes first. Delete a save, or copy one to HOME, with a backup | 0.1.3 |
| **Saves of games that run from the card** (nx2-flow, BreRun and others): list, back up and restore them on the Saves page, like those of installed games | 0.1.3 |
| Faster Wi-Fi transfers, with [SW2Transfer](https://github.com/Rodpad/SW2Transfer) inside the console helper. Its web page, command line and FTP come with it | 0.1.3 |
| Each release is built with the newest version of the software in it, and says which | 0.1.3 |
| One file for the console: Companion brings the helper and the game loader, and installs them | 0.1.2 |
| Install with NetLoader from the homebrew menu | 0.1.2 |
| Drag and drop onto folders, to send files into them and to move files on the card | 0.1.2 |
| From Wi-Fi to the cable by itself, without a restart | 0.1.2 |
| Steadier FTP: fewer connections, and a new one when one drops | 0.1.2 |
| Backups item by item, with every version restored on its own | 0.1.2 |
| Transfers as a table, with duration, start and end | 0.1.2 |
| USB cable instead of Wi-Fi, for everything, while nx2upload Companion is open | 0.1.1 |
| First-time setup without Wi-Fi, from a zip for the SD card | 0.1.1 |
| The helper answers again by itself after the console loses its network | 0.1.1 |
| One row per plugin in the kaiHEN list, also with a second copy on the card | 0.1.1 |
| Console programs built on GitHub, like the desktop app | 0.1.1 |
| Files, homebrew store, games, saves, mods, cheats, captures and kaiHEN in one app | 0.1.0 |
| nx2upload Companion and the background helper for the console | 0.1.0 |
| Updates from within the app | 0.1.0 |

## Not planned

Getting or sharing console keys or games, changing the console's firmware or system software, or leaving out the
[safety checks](SAFETY.md).
