## New features

- **Faster transfers over Wi-Fi, with [SW2Transfer](https://github.com/Rodpad/SW2Transfer) built in.** On from the start, and uses about 80 MB more of the console's memory. You can turn it off under Home. **Thank you, @Rodpad, for the idea and for your permission to include it!**
- **SW2Transfer's web page, command line and FTP**, for phones and other computers. They need the password that the app shows you. The connection is not encrypted, so use it in your own network only.
- **Six languages:** English, German, Spanish, Japanese, Korean and Chinese (Simplified).
- **Files in columns, like macOS Finder**, with drag and drop and file details.
- **All saves of a game in one table** when you press Play in Companion. You can delete a save there, and a copy is kept first.
- **Saves of games that run from the card** are on the Saves page too. Back them up, or copy one to HOME.
- **Touch scrolling** in Companion.
- **Send again:** copies Companion to the console once more, if its files are missing or damaged.
- **Release notes in the Store:** click a new version to see what changed.

## Changes and clean-up

- **One folder on the SD card:** the app's files are in `/switch/nx2upload` now, and move there by themselves. Only the helper stays in `/kaihen/plugins`, where kaiHEN needs it.
- Companion has the same icons as the app on your computer, and opens on its menu.
- The connected console is at the bottom left, and the SD card's free space is at the top of Files.
- Search and column heads stay in view while you scroll.
- Every action in Files has its own button.
- Each release is built with the newest version of the software in it. The Credits page shows which.

## Bug fixes

- The helper comes back reliably after a restart.
- The app changes from the cable to Wi-Fi without stopping, and connects over the cable more reliably.
- App updates show up even when the Store's catalogs are behind.
- New captures appear without a reload.
- Copy buttons and "Report a problem" work again.
- Files no longer shows the wrong folder after a move.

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
