# Playing a dump

The Games page of the console app lists the NUP, NSP and XCI files on the SD card and starts them. Nothing
is installed: the HOME Menu, the console's storage and its signature checks stay as they are.

The work is done by the game loader of [nx2-flow](https://github.com/Olmectron/nx2-flow) by Olmectron
(`nx2-game.nro`, MIT; its USB drive reader is GPL-2.0-or-later). It comes with the console pack, unchanged, as a
program of its own in `/switch/nx2upload/`. The app hands it the file with the arguments that nx2-flow's
`docs/layout.md` describes, and closes. A game closed from the HOME Menu ends there: the loader has no way back
into this app for a Switch 2 game.

| Dump | What it needs |
|---|---|
| NUP of a Switch 2 game | Nothing else |
| NSP, XCI | `/switch/prod.keys` from your own console |
| Any Switch 1 game | Also `/nx2-flow/compat`, which nx2-flow takes from your own console |

- Open the homebrew menu over a Switch 2 game. Over a Switch 1 game there is too little memory. The app
  checks this and says so.
- Folders: the card's root, `/games`, `/nx2-flow/games`, SeedSwap's and KaiDump's. Updates are not listed.
- A game's log (`log.txt`) and crash report (`crash.txt`) are in `/nx2-flow/<title ID>/`, under the game's own title
  ID, not that of the game the app was opened over.

## Saves

The loader keeps a save of its own in `/nx2-flow/<title ID>/save/`. When there is a save of the game, there or on the
console, the app asks:

- **Start new**: the game starts without a save. The one in `save/` is moved to the backups.
- **Reuse existing** (only when a save with something in it exists; an empty entry of the console does not count): the save is copied to the backups first, then the game starts. With more than one save, the app
  asks which: the one last played here, or the console's own of one of its users. A console save is opened for reading
  only, and a copy of it is played. What is played afterwards is not added to it. If the backup fails, the game does not
  start.

Backups are in `/nx2-flow/<title ID>/save-backups/0001`, `0002` and so on. The highest number is the newest. The app
never deletes them. All this needs the title ID in the file's name, as KaiDump writes it.

## Overlay

The switch below the list writes `overlay=on` or `overlay=off` to the game's `game.cfg` when it is started.
Hold + and - for two seconds in the game. It is the loader's own overlay: frame rate limit, performance panel, CPU
boost, and docked speeds in handheld on a charger. These are modes of the console's own, not free clock speeds. It
takes about 13 MB of a Switch 2 game's memory, and works only in games started from this page.
