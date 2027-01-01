# Features

### Connection
- Finds the helper, OunceShell, SW2Transfer, s2xfer and ftpd on the network, and keeps looking until the console wakes. Or takes an address, with a port if FTP uses another one
- In English, German, Spanish, Japanese, Korean and Chinese (Simplified). Follows the language of the computer; Settings can change it
- First start: connects by itself when it finds exactly one console
- With one paired console, opens it by itself when the app starts, or as soon as it wakes. Settings leads back to the list
- Home shows what is left to do for the helper: the steps to install, update or start it, or how it is doing
- Offers to install the helper on a console with kaiHEN that lacks it. "Not now" asks again after the app restarts
- Chooses the fastest service that answers. SW2Transfer sends one file over 8 connections
- Setup checklist when it cannot connect: same network, console answers, transfer app open
- Several consoles with names, reconnect, password for SW2Transfer (kept in memory only)
- Network errors in plain words with a next step

### On Android
- The same pages as the desktop app on a phone or tablet with Android 11 or newer, over Wi-Fi
- A strip of icons at the left. The button at the top shows their names until you choose a page
- Files are picked with Android's own picker, and downloads go to the Download folder
- Updates itself from GitHub: downloads the APK, checks it and hands it to Android, which asks first

### On the console
The app "nx2upload Companion" in the homebrew menu.
- Light or dark, as the console's own theme, also when that changes while it is open. Theme on Home sets it to always light or always dark
- Shows the console's address, whether a computer is connected, and the running transfer with speed and time left
- Starts the helper when it opens. Stops and restarts it, and sets whether it starts with kaiHEN. Works in airplane mode
- Reloads kaiHEN without a restart of the console
- Starts, stops and restarts other plugins
- Updates the apps on the card from GitHub without a computer, itself too, when you choose **Look for updates**. It knows the apps that nx2upload installed, and those that the computer recognised on the card
- Store page: the same list as on the computer, with All, Installed and Updates Pending, a search with an on-screen keyboard, categories and sorting. Apps in the menu opens it at Installed, which lists everything on the card. Online it loads the newest list from GitHub, offline it uses the saved one. Installs single programs itself. Archives, and everything chosen offline, are installed by the computer at the next connection
- Lists the homebrew on the card and opens it. Asks first for programs made for Switch 1
- Shows the helper's log. Buttons and touch: tap to choose, swipe to scroll

### Transfers
- Files and folders both ways, in a queue that survives a restart of the app
- Every file is checked by checksum, or read back over FTP, before it replaces the old one
- Resume, retry with growing pauses, pause, "Send next" for a waiting file
- A table with status, size, speed, duration, and the date and time of start and end, sorted by any column
- Refuses what does not fit before sending, where the connection reports free space (FTP does not)
- USB cable instead of Wi-Fi, for everything, while Companion is open on the console
- Comparison before sending: new, other size, same size. Send all, only new, or new and changed
- Speed, time so far, time left, and "Stalled" after 15 seconds without a byte
- Keeps the computer awake while something runs. Progress on the dock or taskbar, notice at the end
- Sends what is inside zip, 7z, rar and tar archives

### Updates of this app
- Looks for a new version when it starts and every six hours, and shows what is new. Can be turned off in Settings
- Updates with one click: downloads, checks the checksum, replaces itself and reopens. Settings stay
- Small updates: about 4 MB on a Mac and for Windows installed for one user, as long as Electron stays the same. The AppImage and the portable Windows app load only the parts of their file that are new. Each file is checked, and if anything is not as expected, the whole version is loaded instead
- The Linux .deb leads to the download page instead

### Files
- Browse, filter, sort, rename, new folder, edit text files, checksum
- Trash on the SD card with Undo and Put back. "Delete for good" is separate
- Two panes: this computer beside the SD card, with drag and drop between them
- Drop files on a folder to send them into it. Drag what is on the card to a folder, or to the path at the top, to move it there, with Undo
- Drag out to the desktop: the first drag fetches a copy, the second carries it
- Columns as in Finder, or a list. Drag between columns, onto folders, and to or from the computer; hold a drag over a folder to open it, hold Alt to copy
- A button for every action, a right-click menu, pinned and recent folders
- Copy on the console
- Preview of pictures (JPEG, PNG) and text files beside the columns
- Storage page: what fills the card as rings and as a list. Go into a folder, show it in Files or move it to the trash. Large files, leftovers, the same file twice, the trash

### Home and getting around
- "Report a problem" opens a new issue on GitHub with the versions filled in, and puts a cleaned report on the clipboard
- Home page: the running transfer, kaiHEN, plugins, app updates, space, whether every save is backed up, the games played last, the latest captures, what needs attention
- Go to or do anything with Cmd+K or Ctrl+K. All shortcuts with ?
- Light and dark theme. A fault in one page does not close the app
- Problem report without names, addresses, passwords and keys

### Homebrew
- Apps with names and icons, shown at once from the last visit while the card is read again.
- Store that merges sources in any format by GitHub repository, with stars, downloads and trend. Shows all apps, the installed ones, or those with an update pending
- Install, update one or all, and remove apps, also those that something else installed
- Refuses Switch 1 builds, and downloads whose checksum is wrong

### Games, mods, cheats
- The Games page of the console app shows the icon of each game: from the NUP file, or from the console when it knows the game
- Plays NUP, NSP and XCI files from the console app without installing them, with the game loader of
  [nx2-flow](https://github.com/Olmectron/nx2-flow) (MIT, unchanged)
- Installs NSP files to the HOME Menu through the helper, lists and removes what it installed
- Backs up the saves of games as ZIP files and restores them, without another save manager
- One table of saves for each game, on the computer and the console, also before a game starts: HOME, nx2-flow and BreRun. Delete one, or copy one to HOME, with a copy first
- Moves files and folders on the card to another folder, with undo
- Games, Apps, Saves and the Store share one layout: search, a grid or a list, and sorting by a click on a column
- Mods and Cheats are pages of their own. Both list games by name and cover; opening one shows a table of its mods or cheats
- Launches an app on the console from the Apps page, while nx2upload Companion is open there
- Live log of the helper, Companion, KaiCheat, kaiHEN's plugins, played games and this app, on the Log page
- Plays clips from the card and the console while it reads them, without copying them first
- Deletes apps with undo
- Apps in the menu opens the Store at Installed: everything on the card, with updates, status, Launch, files and the trash. The filters lead from one to the other and keep the search
- The same Apps page on the console: icons, versions, sizes, sorting, Launch, Files, Delete and the trash
- Collects and checks dumps, or receives them straight from KaiDump (made with KaiDump)
- Mods: add from an archive or folder, on and off per game, conflicts, undo. Shared with KaiMods
- Cheats for Switch 1 games: online list, own files, on and off KaiCheat runs them. It comes with the app and goes into a game along with its cheats

### Captures and saves
- Backups list every save, plugin and settings folder with all its versions. Each version can be restored on its own, and what it replaces is copied first

- Deletes screenshots and clips from the console's album, after a question
- Says so before a restore when the save on the console is newer than the backup
- Groups the saves of a game: one for each user, and one that all users share. Shows where each is from, and leaves out games that have saved nothing yet
- Screenshots and clips on the SD card: grid, large viewer with arrow keys, download to a place you pick, copy
- The same for the console's own storage
- Backs up every save that changed while the console is connected: those on the HOME Menu, of nx2-flow and of BreRun. Keeps the newest 10 automatic copies of each. Backs up and restores settings

### kaiHEN
- Which version and fork is installed, and since when
- Update, switch forks, go back to a backup, finish an update that was cut off
- Plugins: install, delete with a copy kept, start with kaiHEN, start order
- Start, stop and restart plugins
- Background helper with its own fast connection
- Faster transfers over Wi-Fi, with SW2Transfer inside the helper: large files over eight connections, continued when interrupted, plus its web page, command line and FTP, with a password. On from the start, and can be turned off under Home
- SSH, scp and SFTP on port 2022 for other programs, with your key only. The first connection pairs this computer by itself, with a key of the app's own if there is none in `~/.ssh`. Turned off, it stays off
- Sends and receives large files over 4 connections, can continue them, and checks them on the console
- Changes over to the helper by itself when it starts, once nothing is running
- Sends Companion to the homebrew menu's NetLoader. Companion is one file that carries the helper and the game loader, and installs or updates them after a question
- Puts the same straight on an SD card in this computer
- Keeps the console awake while this app is connected. Can be turned off in Settings
- Lets a second computer or phone use the helper, with the access token from the SD card. The first one stays paired
- Helper versions: offers an update when this app has a newer one, and goes one step back

### Scripts and AI agents
- Detailed log of every command and transfer, on this computer only
- Export logs, in both apps, to one text file for troubleshooting. Account, computer, console and user names, network
  addresses and keys are taken out. Names of games and files stay in
- The helper keeps its own log on the SD card, which survives a crash
- Read-only HTTP and MCP access for programs on this computer. Off by default, with a token

## What works over which connection

SW2Transfer can do what the s2xfer column says, and also browses during a transfer. It cannot
continue an interrupted file: that file starts again.

| Function | Helper | s2xfer | FTP | Note |
|---|---|---|---|---|
| Send one file over 8 connections, checked by SHA-256 | no | no | no | SW2Transfer only |
| Automatic backups of saves that changed | yes | no | no |  |
| Home page: kaiHEN, plugins, app updates, space, transfers | yes | yes | yes |  |
| What fills the card, leftovers, the same file twice | yes | yes | yes |  |
| Problem report without names, addresses and keys | any | any | any |  |
| Mods: add from zip, 7z, rar, tar or a folder, on and off, conflicts, take over, delete | yes | yes | yes |  |
| Cheats for Switch 1 games: online list, own files, on and off | yes | yes | yes | KaiCheat runs them, and comes with the app |
| Copy new save exports automatically | yes | yes | yes |  |
| Send an archive and have its contents arrive | yes | yes | yes |  |
| Screenshots and clips on the SD card | yes | yes | yes |  |
| Screenshots and clips in the console's storage | any | any | any | the helper, or NXGallery |
| Find the console on the network | yes | yes | no |  |
| Browse, filter, sort, two panes, pins, right-click menu | yes | yes | yes |  |
| Trash with undo | yes | yes | yes |  |
| Refuse what does not fit | yes | yes | no, the server does not report free space |  |
| Compare before sending | yes | yes | yes |  |
| Drag files out of the window | yes | yes | yes |  |
| Setup checklist | any | any | any |  |
| Read-only access for scripts and AI agents (HTTP, MCP) | yes | when no transfer runs | yes |  |
| Send and download files and folders | yes | yes | yes |  |
| Resume, retry, queue that survives a restart | yes | yes | yes |  |
| Checksum verification | yes | yes | read-back |  |
| Browse during a transfer | yes | no | yes |  |
| Rename, new folder, delete | yes | yes | yes |  |
| Copy on the console | yes | no | no |  |
| Edit text and settings files, format JSON, read Markdown | yes | yes | yes |  |
| Send and receive one file over 4 connections | yes | no | no |  |
| Keep the console awake while connected | yes | no | no |  |
| Free space | with total | yes | no |  |
| Running app, uptime, log | yes | no | no |  |
| Apps with homebrew names and icons | yes | yes | yes |  |
| Launch homebrew (.nro) through nx2upload Companion, from the Apps page or with `launch` over SSH | any | any | any |  |
| Plugins: install from a file, delete with a copy kept, start with kaiHEN, start order | yes | yes | yes |  |
| Plugins: start, stop, restart, force | yes | no | no |  |
| kaiHEN: which build and fork is installed, and since when | with file dates | yes | yes |  |
| kaiHEN: update, switch forks, go back to a backup | yes | yes | yes |  |
| Offer the helper when it is missing | not needed | yes | yes |  |
| Install, update, remove the helper | update | yes | yes |  |
| Helper version: shown, update offered, one step back | yes | yes | yes |  |
| SSH shell, scp and SFTP for other programs | yes | no | no |  |
| Homebrew store: browse, search, install, update, remove | yes | yes | yes |  |
| Update apps that something else installed, update all | yes | yes | yes |  |
| Store sources in any format, merged by GitHub repository | any | any | any |  |
| Stars, downloads and weekly change per app | any | any | any |  |
| Play NUP, NSP and XCI files from the console app, without installing | console app | no | no | the loader is nx2-flow's |
| The games on the HOME Menu as covers or a list: names, icons, publishers, versions, sizes, dates, play time; delete a game | helper | no | no |  |
| Install NSP files to the HOME Menu, list and remove them | helper only | no | no |  |
| Back up and restore the saves of games, with undo | helper only | no | no |  |
| Move files and folders to another folder, with undo | yes | yes | yes |  |
| Collect and check dumps of installed games and game cards | yes | yes | yes |  |
| Receive a dump straight from KaiDump | any | any | any |  |
| Back up and restore save exports and settings | yes | yes | yes |  |

## Shortcuts

Cmd on macOS, Ctrl on Windows and Linux.

| Keys | Action |
|---|---|
| Cmd+K | Go to a page, app or folder, or do something |
| ? | Show the shortcuts |
| Cmd+1 to 9, Cmd+, | Open a page, open Settings |
| Cmd+F, Cmd+R | Search, refresh |
| Cmd+Up, Backspace | Files: parent folder |
| Cmd+A, Esc | Files: select all, clear the selection |
| Delete, Cmd+Backspace | Files: move the selection to the trash |
| Left, Right, Space | Capture viewer: previous, next, select |

## Not built

PORTING.md lists what ps5upload has and which Switch 2 tools could provide it.

| Function | Why |
|---|---|
| Start games from the app | Companion launches NROs only. Whether BreRun or SeedSwap accept a file to start is not known. |
| Install NUP, NSZ and XCI | Their files are unsigned, compressed or signed for a card. See GAMES.md. |
| Start a dump from this computer | KaiDump has no remote control. |
| USB while a game runs | The cable works while Companion is open. See ROADMAP.md. |
| Mods straight from GameBanana | KaiMods on the console can. Here, download the file first. |
| Browser access | Would open the console to the network through this computer. Needs a login design first. |
