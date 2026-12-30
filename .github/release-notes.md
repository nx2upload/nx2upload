## New features

- [DESKTOP] **Automatic save backups.** While the console is connected, every save that changed is copied to your computer, also those of nx2-flow and BreRun. The newest 10 automatic copies of each save stay.
- [DESKTOP] **Storage page.** See what fills your SD card as rings and as a list, go into folders, and clean up.
- [DESKTOP] **Preview in Files.** Pictures and text files show beside the columns when you select them.
- [DESKTOP] **Apps and Store in one page**, with the filters **All**, **Installed** and **Updates Pending**. Apps opens it at Installed.
- [DESKTOP] **A fuller Home**, with the games you played last, your latest captures, and whether every save is backed up.
- [COMPANION] **Update apps without a computer.** Open Apps and choose **Look for updates**. This needs the console online, so it asks first.
- [COMPANION] **Store.** Search, install and update apps on the console, with the same filters. Online it loads the newest list, offline it uses the one from your computer, which then installs what you chose when it connects.
- [COMPANION] **Light or dark.** It follows the theme in the console's System Settings, or what you choose under **Theme** on its Home page.
- [COMPANION] **Icons on the Games page.** They come from the NUP file, or from the console when it knows the game.

## Changes and clean-up

- [DESKTOP] **One folder on your computer.** `nx2upload` in your home folder now holds `Downloads` and `Backups`. The app moves the old folders there by itself. A folder that you chose stays where it is.
- [DESKTOP] **Saves** shows where each save is from, and leaves out games that have saved nothing yet.
- [DESKTOP] **Exports of JKSV and Checkpoint** are no longer copied, because the app has its own save backups. Exports that were copied before stay on your computer.
- [COMPANION] **Only the version number** shows in releases, without a build ID.

## Bug fixes

- [DESKTOP] Programs that you give access to the app (off by default) can no longer read the app's own folder on the console, as was meant. In 0.1.3 they could, including the password for SW2Transfer.
- [DESKTOP] The app's own keys are left out of downloads again.
- [COMPANION] Rows no longer turn red while you scroll with a finger.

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
| `SHA256SUMS.txt` | Checksums, to check a download |
| Source code | For developers |

</details>
