## New features

- [DESKTOP] An app that brings kaiHEN plugins or libraries, such as OunceControl, can have them installed from Apps: "Some files are not installed". Nothing is replaced, and you can undo it.
- [COMPANION] Games, Apps and Store can be shown as a grid, as in the desktop app. Press the left stick, or tap the button beside the search.
- [COMPANION] The kaiHEN page says which version and whose build is on the console, and when a newer one is out.

## Changes and clean-up

- [DESKTOP] The menu has a new order: apps, games, copies, files and kaiHEN are groups of their own.
- [DESKTOP] Captures keeps a small copy of each picture on your computer, so the page fills at once after the first time.
- [DESKTOP] Pictures of apps in the Store and in Apps are kept small on your computer too.
- [DESKTOP] Apps shows the homebrew menu once, as a tag on the app that it is a copy of. "Change Store link" is in the details of an app.
- [DESKTOP] Apps names files that an app still needs only when they are not on the card.
- [DESKTOP] The details of a game say how to move it between the console memory and the SD card.
- [DESKTOP] Update is to the left of Launch in Apps, so Launch stays in the same place.
- [COMPANION] kaiHEN and Log are at the bottom of the menu.
- [COMPANION] The Store no longer says "Newest list" beside the number of apps.

## Good to know

Your computer warns you at the first start, because the app has no paid certificate. The [README](https://github.com/nx2upload/nx2upload#getting-started) shows what to click.

**Updating from 0.1.2:** if the helper does not come back by itself after the update, open nx2upload Companion on the console once.

**Back up your saves first, don't update your console, and remember that going online with homebrew can get it banned.**

## Included software

This release was built with these versions:

@SOFTWARE@

This app stands on the work of kaiHEN, s2xfer, nx2-flow, KaiCheat, KaiMods, ps5upload and many more: [see the credits](https://github.com/nx2upload/nx2upload#credits).

## Which file do I need?

**Most people need one file: the app for their computer.** It puts nx2upload Companion on the console for you.

| Your computer | Download |
|---|---|
| **Windows** | [nx2upload-@V@-win-x64-setup.exe](@D@/nx2upload-@V@-win-x64-setup.exe) |
| **Mac** with Apple chip (M1 or newer) | [nx2upload-@V@-mac-arm64.dmg](@D@/nx2upload-@V@-mac-arm64.dmg) |
| **Mac** with Intel chip | [nx2upload-@V@-mac-x64.dmg](@D@/nx2upload-@V@-mac-x64.dmg) |
| **Linux**, most computers | [nx2upload-@V@-linux-x86_64.AppImage](@D@/nx2upload-@V@-linux-x86_64.AppImage) |

New here? Follow the [three steps in the README](https://github.com/nx2upload/nx2upload#readme).

<details>
<summary><b>What are all the other files?</b></summary>

| File | What it is for |
|---|---|
| `…-switch2-companion.nro` | nx2upload Companion for the **Switch 2**, only if you want to install it by hand. Copy this one file to the `switch` folder of the SD card, open it from the homebrew menu and choose Install |
| `…-win-x64-portable.exe` | Windows, runs without installing |
| `…-linux-amd64.deb` | Debian and Ubuntu |
| `…-linux-arm64.AppImage`, `…-linux-arm64.deb` | Linux on ARM computers |
| `…-mac-arm64.zip`, `…-mac-x64.zip` | You don't need these. The Mac app uses them to update itself |
| `…-small-….br`, `….blocks` | You don't need these. The app uses them for small updates |
| `nx2upload.nro`, `package.json`, `icon.jpg` | For hpak, a package manager on the console. `nx2upload.nro` is the same file as `…-switch2-companion.nro` |
| `SHA256SUMS.txt` | Checksums, to check a download |
| Source code | For developers |

</details>
