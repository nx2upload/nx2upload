## Which file do I need?

**Most people need one file: the app for their computer.** It puts nx2uploader Companion on the console for you.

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
| `…-switch2-companion.nro` | nx2uploader Companion for the **Switch 2**, only if you want to install it by hand. Copy this one file to the `switch` folder of the SD card, open it from the homebrew menu and choose Install |
| `…-win-x64-portable.exe` | Windows, runs without installing |
| `…-linux-amd64.deb` | Debian and Ubuntu |
| `…-linux-arm64.AppImage`, `…-linux-arm64.deb` | Linux on ARM computers |
| `…-mac-arm64.zip`, `…-mac-x64.zip` | You don't need these. The Mac app uses them to update itself |
| `SHA256SUMS.txt` | Checksums, to check a download |
| Source code | For developers |

</details>

## What's new

- **One file for the console.** nx2uploader Companion now brings everything it needs and installs it when you open it. No more folders to copy.
- **Install with NetLoader.** Open NetLoader in the homebrew menu, and nx2upload sends Companion there.
- **Drag and drop onto folders** on the Files page: drop files from your computer into any folder, or move things around on the SD card.
- **Steadier over FTP**, for example with OunceShell. The app uses fewer connections, and connects again when one drops.
- **Backups item by item:** every save, plugin and settings folder is listed with all its versions. Restore any one of them on its own. What it replaces is copied first.
- **From Wi-Fi to the cable by itself:** plug it in while nx2uploader Companion is open, and the app changes over. A lost network is noticed in seconds.
- **One console, one entry**, also when it was used with the cable and over Wi-Fi.
- **Credits** have a page of their own, above Settings at the bottom of the menu.
- **kaiHEN on one page:** plugins at the top, the version and its updates below.
- **Report a problem** on the Home page opens a new issue on GitHub, with your versions filled in and the report ready to paste.
- **Transfers in columns:** status, size, speed, duration, and the date and time of start and end. Click a column to sort.
- **Store sources:** a GitHub project can be added when its README has no links. Escape closes every dialog, wherever you clicked last.
- **From Wi-Fi to the cable:** the helper no longer stops answering when the console loses its Wi-Fi. If it ever does, Companion restarts it by itself.
- When the helper doesn't start, Companion says at which step, and can install it again.
- When the SD card can't be read, the app now says why.

## Good to know

Your computer warns you at the first start, because the app has no paid certificate. The [README](https://github.com/nx2upload/nx2upload#getting-started) shows what to click.

**Back up your saves first, don't update your console, and remember that going online with homebrew can get it banned.**

This app stands on the work of kaiHEN, s2xfer, nx2-flow, KaiCheat, KaiMods, ps5upload and many more: [see the credits](https://github.com/nx2upload/nx2upload#credits).
