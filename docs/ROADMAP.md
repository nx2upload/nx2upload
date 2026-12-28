# Roadmap

What is planned for nx2upload, and roughly in what order. Plans change, and there are no dates: this is made in spare
time. Is something missing? [Open an issue](https://github.com/nx2upload/nx2upload/issues) and say what you would use
it for.

## Next: 0.1.1

- **USB cable** instead of Wi-Fi, for everything, while nx2uploader Companion is open. Built on the USB code of
  [s2xfer](https://github.com/imsynapse/s2xfer). *(done)*
- **Faster transfers.** Better use of the network and the SD card when big files are sent. Interrupted uploads still
  continue where they stopped, and every file is still checked.
- **One row per plugin** in the kaiHEN list, also when an app left a second copy of a plugin on the card. *(done)*

## After that: 0.2.0

- **Open a folder.** Manage a copy of your SD card on your computer, or a card in a reader, like a console: files,
  homebrew, mods, cheats and plugins. Launching apps and live saves still need the console.
- **Sync that folder to the console.** For those who update their copy at home and connect the console once a week.
  - You see the list of changes first.
  - It goes one way, from the folder to the console.
  - It never deletes anything on the console by itself.
  - It leaves saves, captures and `/Nintendo` alone, and asks when a file changed on both sides.

## Being looked at

- **SW2Transfer inside the console service**, for its transfer speed, with its web page, command line and FTP. It
  depends on a licence that allows it, and on how much it adds to our own faster transfers.
- **Starting games from the computer.** Apps can be started already.
- **USB while a game runs**, and USB on Windows without setting up a driver by hand.

## Later

- Signed installers, so that macOS and Windows stop warning about them.
- Building the console programs on GitHub too. The desktop app is built there already.
- A full command line tool.
- Automated tests in the project.
- More of what ps5upload can do: see [PORTING.md](PORTING.md).

## Not planned

- Getting or sharing console keys or games.
- Anything that changes the console's firmware or system software.
- Leaving out the safety checks. [SAFETY.md](SAFETY.md) says what they are.

## Done

- **0.1.0** First public release: files, homebrew store, games, saves, mods, cheats, captures and kaiHEN in one app,
  one companion for the console, and updates from within the app.
