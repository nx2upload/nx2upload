## New features

- [DESKTOP] **Small updates.** From this version on, most updates load only what is new: about 4 MB instead of 125 MB on a Mac and for the installed Windows app. The AppImage for Linux and the portable Windows app also load only their new parts. An update that brings a new Electron is still a large one, and so is this one.
- [DESKTOP] The preview of a picture or a text fills the whole panel, and the details stay at the bottom.
- [DESKTOP] JSON files are laid out to be read, in the preview and when you open them.
- [DESKTOP] The Store also reads the two Ouncebrew lists of hpak.
- [DESKTOP] The Games page has a column for the version.
- [COMPANION] **The Store shows downloads and GitHub stars,** and can be sorted by both.
- [COMPANION] **Games look like Apps and Store:** filters, search, sort, and columns for last played, version and size. The version comes from the game file itself (NUP).

## Changes and clean-up

- [DESKTOP] "Start with kaiHEN" works with kaiHEN 1.0.0, which keeps this setting in another place. Plugins that you turned off stay off when nx2upload updates kaiHEN.
- [COMPANION] Apps and Store have icons as buttons, and "Installed" stands beside the name, as in the desktop app. The bottom of the screen says what the chosen button does.
- [COMPANION] The Files button in Apps is gone.
- [COMPANION] The "With kaiHEN" switch works with kaiHEN 1.0.0 too.

## Bug fixes

- [DESKTOP] The window opens at once on the first start after 0.1.3, also while macOS asks about the Documents folder.
- [DESKTOP] Apps in the Store without a picture show the one from the program itself or from its GitHub project, in Companion too.
- [DESKTOP] The Store no longer lists whole SD cards (`sdout.zip`) as apps.
- [COMPANION] A tap on a page or a filter no longer marks an app or a game that you did not choose.
- [COMPANION] Lists fill the page to the bottom. A gap there looked like the end of the list.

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
