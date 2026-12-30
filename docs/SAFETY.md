# Safety

There is no known way to repair a Switch 2 whose system storage is damaged. These rules keep
nx2upload away from it. A change that breaks one of them must not be merged.

1. **SD card only, except for installed games and save data.** The app has no file command that names other
   storage. The helper opens one file system, the SD card's, in `plugin/source/platform_switch.c`.
   Installing a game and handling save data are the exceptions, with their own rules below.
2. **No system changes.** No firmware, settings, keys or raw storage, nothing in the area where the
   system's own titles live, and no attempt to survive a power-off.
3. **Checked before replaced.** An upload goes to a temporary name. It takes the target's
   place only after its checksum matches. FTP has none, so the file is read back instead (this
   can be turned off, and the app then says "size checked only").
4. **Guarded folders.** `/Nintendo` cannot be changed, and `/kaihen`, `/switch`, `/config` and `/switch/nx2upload`
   cannot be deleted as a whole: the app refuses, and so does the helper. Changes inside
   `/kaihen` and to `.bin` and `.nro` files in the SD root need a separate confirmation.
   The same refusal sits in the connection itself (`src/transport/watched.ts`), so a feature that
   forgets to check still cannot do it.
5. **Deletes can be undone.** On the Files page they go to a trash on the SD card, by renaming, with
   a record written first. Deleting for good, emptying the trash and the clean-up on the Storage page ask first.
   The trash is never emptied by itself.

## Installed games

`plugin/source/titles.c` installs NSP files through the system's own services, as other installers
do.

- Only games, updates and DLC, by type and by title number. The storage of the system's titles
  (`BuiltInSystem`) is refused in two places. Civilization VII, which starts kaiHEN, is never changed.
- Other installed games can be deleted on the Games page, one at a time and after a question, through the system's own
  call. The helper itself refuses Civilization VII, the game that runs, and titles that nx2upload installed. The
  helper's log has every deletion.
- The SD card is the default. The system memory needs a second confirmation.
- Data goes to placeholders, which the system does not use. A file counts only when its SHA-256
  matches its name. Then the content list is read, and everything is checked before the first change:
  title numbers, sizes, the system version it needs, and what is installed already.
- A title that is there and was not installed by nx2upload is refused, never replaced.
- A record goes to `/switch/nx2upload/data/titles` before the first change. A step that fails is undone.
  After a power cut, the app shows the title as unfinished and removes what is left when asked.
- Removing works only on titles with such a record. A file that another title uses stays. Save data is
  not touched. An imported ticket stays, because it has no effect without the game.
- Files keep Nintendo's signatures. Nothing is patched, so NUP and XCI are refused.
- The console opens the header of each new file before the record, the database and HOME's list are written. A file that it
  refuses ends the install with nothing changed.
- At least 256 MB stay free.
- Nintendo can ban a console that goes online with installed dumps.

## Save data

`plugin/source/saves.c` opens the saves of games through the system's file service.

- Only saves of games, never the system's own. A save is opened read-only for a backup.
- Before a restore, the whole backup is checked against its SHA-256 and its size against the save. Then
  the present save is copied to `/switch/nx2upload/data/saves/before-<id>.nxs`, and only then replaced.
- The console keeps changes aside until they are committed. A save that fits there is replaced in one
  step. A larger one takes several, so a mark on the card shows a restore that was cut off, and
  "Undo restore" brings the copy back. If a step fails, the helper does that by itself.
- The save of Civilization VII, which starts kaiHEN, is backed up but never replaced.
- Deleting a save empties it. Copying one from the card to HOME replaces it. Both are a restore for the
  helper, with the same checks and the same copy first. A save that is empty already is left alone, so that
  its copy stays. The folder must be a save of the same game, of nx2-flow or BreRun.
- nx2upload Companion only reads the console's saves. It asks the helper for every change.
- A game that runs is refused. Saves are not created or enlarged.

## The app on the console

- `plugin/app` opens the SD card through the C library and no other storage. It changes three
  things on it: `auto_start` in a plugin's `toolbox.json`, the name of the SSH key file, and the
  helper's mark of an unfinished start when the user starts it again.
- Opening it starts the helper, unless the helper's last start did not finish or it is turned off.
- Starting and stopping plugins, and the reload, are requests to kaiHEN. Nothing is patched here.
- A reload replaces the running kaiHEN in memory with the files on the card. It asks first, with
  Cancel selected, blocks HOME meanwhile, and withdraws the request when kaiHEN stays busy. If it
  fails, a restart of the console brings back the state before kaiHEN.
- Setting up a card in this computer writes only what an install over the network writes, and refuses
  a folder without `kaihen/bin`.

## The homebrew store

- This computer downloads the packages. The console needs no internet.
- Companion can update and install apps itself. It talks to GitHub only, with checked certificates. **Look for
  updates** asks before the first time. The Store page loads the newest list when it opens, but only when the console
  is online already. Offline it shows the list saved on the card. A download must match its SHA-256 and carry the
  Switch 2 marker, and an old file is kept until the new one was read back from the card. Apps go only under `/switch`.
- What Companion cannot check or unpack, it leaves to the computer: it notes the app in
  `/switch/nx2upload/data/wanted.txt`, and the computer installs it with the checks below.
- A download must match the SHA-256 from the catalog, or GitHub's own when the catalog has none.
  Without either, the user has to agree first. A checksum shows that a file is the one that was
  listed. It does not show that the program is harmless.
- Programs must carry the Switch 2 marker (`OUN0`, platform 2). Switch 1 builds are refused.
- Apps go only under `/switch`. Other files in an archive are left out and named in the app.
  Plugins go to `/kaihen/plugins/<name>/<name>.nso` and need a confirmation.
- The program file is sent last. An update keeps settings files that exist on the card.
- Removing an app deletes only the files that the store recorded in
  `/switch/nx2upload/data/installed.json`. Files that an app made stay.

## Mods, cheats and captures

- Mods are written only under `/kaihen/mods`, `/kaihen/contents`, `/kaihen/exefs_patches` and
  `/kaihen/nro_patches`. Any other path stops the change. They act on games, and only when a game
  starts. A change that was cut off is on record, and "Tidy up" ends it.
- Archives are unpacked on this computer. Links, unsafe paths and names that the card cannot hold
  are refused or left out.
- Cheats go only to `/kaihen/contents/<id>/cheats`. A replaced cheat file is kept in Backups.
- KaiCheat's module goes only to a free `subsdk` name in the game's `exefs` folder there, so it never replaces
  another mod. It can be removed on the Cheats page. Civilization VII, which starts kaiHEN, is refused.
- "Launch" leaves a request that only nx2upload Companion takes, while it is open on the screen. It opens
  homebrew (`.nro`) only, and a request that nobody took is withdrawn, so nothing opens later.
- Save exports are only read. Automatic copies never delete anything on this computer.
- Captures are deleted only when you select them and confirm. The helper asks the console's own album service to do it,
  one capture at a time. `/Nintendo` stays closed to file changes. This cannot be undone.
- The Apps page on the console deletes only below `/switch`, never nx2upload itself, and offers the trash first. It
  offers a whole folder only when no other program or game is in it. It puts back only what came from `/switch`.
- SW2Transfer also offers system storage, under paths that start with `/:`. Rule 1 holds: every
  call refuses a colon in a path, and such entries are not listed.

## Scripts and AI agents

- Off by default. It listens on this computer only (127.0.0.1:28295), wants a token on every request,
  and refuses web pages.
- It has no call that changes, sends or deletes. New calls must be read-only too.
- `*.keys`, `/Nintendo` and `/switch/nx2upload/data` are closed. Other text files on the card are not: an
  agent can pass on what it reads.

## Games

- nx2upload does not dump games. KaiDump does that on the console, with its own risks: GAMES.md.
- It never reads `prod.keys`, and never sends or offers keys or games.
- Moving a dump to SeedSwap refuses unfinished files and never replaces one.

## What can still go wrong

- **kaiHEN plugins are trusted code.** kaiHEN gives every plugin wide access to the system.
  Rule 1 for the helper is a property of its source, not something the console enforces.
  Review `plugin/source` with that in mind, above all `platform_switch.c` and `main_switch.c`.
- **A bad file under `/kaihen` can stop kaiHEN from starting.** Everything concerned is on the SD
  card, so the way back is to delete `/kaihen/plugins/nx2upload` on a computer.
- **exFAT does not journal.** Losing power during a write can damage the card's file system.

## How the helper avoids getting in the way

- It reports ready before it touches the SD card or the network, and starts after other
  plugins (`load_priority` 90).
- It writes `/switch/nx2upload/data/starting` and deletes it after 30 seconds. If the file is there at
  the next start, the last run ended early, and the helper skips that start once.
- Its own files and those of nx2upload Companion are in `/switch/nx2upload`: `data`, and `logs` for exported
  logs. Only the helper itself is elsewhere, in `/kaihen/plugins/nx2upload`, where kaiHEN looks for it. Versions
  before 0.1.3 used `/config/nx2upload`: the helper moves that folder with one rename when it starts, and
  deletes nothing. If a file in it is open, it is used where it is until the next start.
- It logs to `/switch/nx2upload/data/helper.log`, only after that mark is set. At 256 KiB the file becomes
  `helper.old.log`. The first write error ends the logging for that run. Every line starts with the date and time;
  the clock is only read.
- SSH is off until `/switch/nx2upload/data/authorized_keys` exists, and starts only after those 30 seconds.
  It has a mark of its own, `ssh-starting`: if starting SSH ended the last run, SSH stays off once and
  the rest of the helper runs.
- The app puts this computer's public key in that file once for each console: when it installs the
  helper, sets up a card, or first connects through the helper. The install dialog says so. SSH that
  was turned off, here or on the console, is not turned on again by itself.
- Faster transfers (SW2Transfer's server) are on unless the user turns them off, and never run without a password: the helper
  makes a random one for each console. The connection is not encrypted, so use it in your own network only. Every
  path goes through the helper's own rules. Its views of the firmware, the system storage and game cards are left out. All
  its files are closed before the helper lets go of the SD card. A mark, `fast.starting`, keeps it off after a start that failed.
- SSH takes public keys only. Files go through the same path rules as everything else
  (`plugin/source/paths.c`), and the access token and the host key cannot be read through it.
- Keeping the console awake is a repeated "a user is active" message (`idle:sys`), as from a button
  press. No setting is changed, so sleep is back to normal as soon as the app stops asking.
- An update keeps the helper that was there, as `/switch/nx2upload/data/helper-previous.nso`.
- A file `/switch/nx2upload/data/disable` turns it off.
- It closes when HEN asks it to.

## Replacing kaiHEN

A wrong or incomplete kaiHEN does not brick the console: it does not start, and the console runs
as usual without it. The way back is to put the backup's files on the SD card with a computer.
To keep that from being needed:

- Only release files are written: `/kaihen/bin`, `/kaihen/lib`, `/kaihen/system.json`,
  `/kaihen/bootstrap.bin`, `/hbmenu.nro` and OunceShell. Settings, plugins and mods stay.
- The download must match GitHub's SHA-256, and must hold every part that kaiHEN needs.
- The files that it replaces are copied to the backup folder first.
- New files are sent to `/switch/nx2upload/data/kaihen-update` and checked there. Then they are renamed
  into place, the bootstrap last. An error undoes the renames.
- If the connection is lost during the renames, a journal on the card lets the app finish them. The
  console must not restart before that: until then, files of two versions are mixed.
- Both places of `bootstrap.bin` get the new one, because entry points try one and then the other.
- An hbmenu.nro that is not kaiHEN's own is replaced only when the user chooses it.
- The firmware is never touched.

Forced stops of a plugin are offered only after a normal stop took more than 5 seconds. Changes
that the plugin made elsewhere can then stay until the console restarts.
