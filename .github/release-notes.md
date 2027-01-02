## New features

- [DESKTOP] Windows USB with no manual driver: the setup program offers to install WinUSB for the console, so USB transfers work without Zadig. Choose "Skip, use Wi-Fi only" if you don't need it. (Portable build still uses Zadig.)
- [COMPANION] Play time now counts nx2-flow: time played through nx2-flow is added to the figure the console keeps, which on its own leaves it out.
- [DESKTOP] SeedSwap saves: the Saves page now backs up and restores the saves of Switch 1 games you play through SeedSwap.
- [DESKTOP] Overlay bundles (such as Ultrahand) install, update and uninstall from the Store. Their files for /switch, /config and /kaihen go on with care: kaiHEN files ask first, every plugin is checked, and your own /config settings and wallpaper are kept.
- [DESKTOP] Restoring a save warns you when the save on the console is newer than the backup.

## Changes and clean-up

- [ANDROID] The menu closes by itself when you choose a page.
- [DESKTOP] An app's page in the Store has one Install button. Only projects with several programs still list them.
- [DESKTOP] [COMPANION] The button to install something again says "Reinstall". In the Store it asks first.
- [DESKTOP] Apps: the action columns and the card-check status line are aligned.
- [DESKTOP] "Updates Pending" keeps you on the Apps page, and a short note shows how kaiHEN starts.
- [DESKTOP] The Backups type filter is a menu that shows each type's icon.
- [DESKTOP] Store sources refreshed: the All-NRO source moved to its new home (Orbit), and HerXayah's brewstore and the NS2 Homebrew Store (with many native ports and recomps) were added.
- [ANDROID] Texts say "this device" instead of "this computer".
- [DESKTOP] You can let a device in to pair even while a Companion update is offered. Before, the update step hid the "Let it in" button the message pointed to.
- [DESKTOP] Adding a GitHub repository as a source now finds the app in its own releases, even when its README also links to other projects. Before, such a repo showed "0 apps".
- [DESKTOP] In Store sources, a source's address is a link you can click to open or select to copy.

## Bug fixes

- [COMPANION] kaiHEN 1.0.0: the helper no longer freezes games. On kaiHEN 1.0.0 it ran out of stack while starting and could hang every game that loaded it; it now does its work on a larger stack. Earlier kaiHEN builds were not affected.
- [DESKTOP] Finding and reaching the console now leaves from the local network card, so it works with a VPN running (when the VPN allows local-network access). Before, a VPN took the search and it found nothing.
- [DESKTOP] The Store no longer shows an update for an app that has none when its version is a tag like "switch-2-port" rather than a number.
- [ANDROID] The app finds new versions on time, also after the phone was asleep.
- [ANDROID] The Credits page fits the screen.
- [DESKTOP] The Store shows nx2upload Companion as installed, and its button leads to the Home page.
- [DESKTOP] Packages for a whole SD card are no longer offered for installation as an app, and two versions of one app are listed once.
- Home says at once what to do when the helper refuses a device.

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
