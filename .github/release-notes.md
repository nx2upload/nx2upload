## New features

- [DESKTOP] **Files that an app brings along**, such as the kaiHEN plugin of OunceControl, can be installed from Apps. Existing files are never replaced, and the step can be undone.
- [DESKTOP] **Access for a second device.** If the helper on the console is already paired with another device, choose **Let it in** on the Home page. The other device stays paired.
- [COMPANION] **Grid view** for Games, Apps and Store. Press the left stick, or tap the button beside the search.
- [COMPANION] The kaiHEN page shows the installed version and its publisher, and tells you when a newer one is available.
- [ANDROID] **nx2upload for Android.** Manage the console from a phone or tablet over Wi-Fi, with the same pages as the desktop app. It requires Android 11 or newer on a 64-bit device, and it can update itself.

## Changes and clean-up

- [DESKTOP] The menu is now grouped: apps, games, backups, files and kaiHEN.
- [DESKTOP] Captures, Store and Apps load faster after the first visit, because small copies of their pictures are kept on your computer.
- [DESKTOP] Apps lists the homebrew menu once, as a tag on the app it belongs to. **Change Store link** is now in the details of an app.
- [DESKTOP] Apps mentions additional files only if they are missing from the SD card.
- [DESKTOP] The details of a game explain how to move it between the console memory and the SD card.
- [DESKTOP] In Apps, **Update** is now to the left of **Launch**, so that Launch keeps its place.
- [COMPANION] kaiHEN and Log are now at the bottom of the menu.
- [COMPANION] The Store no longer shows the label "Newest list".

## Bug fixes

- [DESKTOP] Installing the helper over FTP no longer locks out devices that are already paired.
- [DESKTOP] If the helper refuses the connection, the Home page explains how to solve it.
- [DESKTOP] If the version of the helper cannot be read because of a brief interruption, the app tries again before it offers an update.

## Good to know

- **Before you start:** back up your saves, do not update the console, and keep in mind that going online with homebrew can get it banned.
- **First start:** your device asks for confirmation, because the app has no paid certificate. See [Getting started](https://github.com/nx2upload/nx2upload#getting-started).
- **Android:** the app connects over Wi-Fi only. USB is available in the desktop app.
- **Updating from 0.1.2:** if the helper does not return by itself, open nx2upload Companion on the console once.

## Included software

This release contains:

@SOFTWARE@

nx2upload builds on kaiHEN, SW2Transfer, s2xfer, nx2-flow, KaiCheat, KaiMods, ps5upload and others. Thank you to everyone in the [credits](https://github.com/nx2upload/nx2upload#credits).

## Downloads

You need one file: the app for your device. It installs nx2upload Companion on the console for you.

| Device | Download |
|---|---|
| **Windows** | [nx2upload-@V@-win-x64-setup.exe](@D@/nx2upload-@V@-win-x64-setup.exe) |
| **Mac** with Apple chip (M1 or newer) | [nx2upload-@V@-mac-arm64.dmg](@D@/nx2upload-@V@-mac-arm64.dmg) |
| **Mac** with Intel chip | [nx2upload-@V@-mac-x64.dmg](@D@/nx2upload-@V@-mac-x64.dmg) |
| **Linux** | [nx2upload-@V@-linux-x86_64.AppImage](@D@/nx2upload-@V@-linux-x86_64.AppImage) |
| **Android** 11 or newer, 64-bit | [nx2upload-@V@-android-arm64.apk](@D@/nx2upload-@V@-android-arm64.apk) |

New to nx2upload? See [Getting started](https://github.com/nx2upload/nx2upload#getting-started).

<details>
<summary><b>All other files</b></summary>

| File | Purpose |
|---|---|
| `…-switch2-companion.nro` | nx2upload Companion for the Switch 2, to install it by hand: copy it to the `switch` folder of the SD card, open it from the homebrew menu and choose Install |
| `…-win-x64-portable.exe` | Windows, runs without installing |
| `…-linux-amd64.deb` | Debian and Ubuntu |
| `…-linux-arm64.AppImage`, `…-linux-arm64.deb` | Linux on ARM computers |
| `…-mac-arm64.zip`, `…-mac-x64.zip` | Used by the Mac app to update itself |
| `…-small-….br`, `….blocks` | Used by the app for small updates |
| `nx2upload.nro`, `package.json`, `icon.jpg` | For hpak, a package manager on the console. `nx2upload.nro` is the same file as `…-switch2-companion.nro` |
| `SHA256SUMS.txt` | Checksums of the downloads |
| Source code | The source of this release |

</details>
