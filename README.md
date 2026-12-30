<p align="center"><img src="build/icon.png" width="128" alt=""></p>
<h1 align="center">nx2upload</h1>
<p align="center"><b>Manage your Switch 2 from your computer.</b><br>Files, homebrew, games, saves, mods, cheats and screenshots, over your home Wi-Fi or a USB cable.<br>For Windows, macOS and Linux.</p>
<p align="center"><a href="https://github.com/nx2upload/nx2upload/releases"><b>Download</b></a> · <a href="#getting-started">Getting started</a> · <a href="#help">Help</a> · <a href="#credits"><b>Credits</b></a></p>

<p align="center">
<img src="docs/images/desktop-light.png" width="49%" alt="nx2upload on a computer, in the light theme: the Home page with the state of the console, recently played games and the latest captures">
<img src="docs/images/desktop-dark.png" width="49%" alt="nx2upload on a computer, in the dark theme: the Home page with the state of the console, recently played games and the latest captures">
<br><sub>On your computer, in light or dark</sub></p>
<p align="center">
<img src="docs/images/companion-light.png" width="49%" alt="nx2upload Companion on the Switch 2, in the light theme: the list of installed apps">
<img src="docs/images/companion-dark.png" width="49%" alt="nx2upload Companion on the Switch 2, in the dark theme: the list of installed apps">
<br><sub>nx2upload Companion on the console, in the theme of the console</sub></p>

> **You need a Switch 2 that already runs [kaiHEN](https://github.com/ouncebrew/kaihen).** nx2upload does not jailbreak a console.

## Standing on the shoulders of others

nx2upload exists because of the people who made **kaiHEN, nx2-flow, KaiCheat, KaiMods, ps5upload** and many more.
**[See everyone in the credits](#credits)**, and please give their projects a star.

## What you can do with it

- 📁 **Files:** drag files and folders to the SD card and back. Every file is checked, and a transfer that was cut off continues.
- 🛍️ **Store:** find, install and update homebrew from many sources in one place.
- 🎮 **Games:** see your games, and play your own dumps from the SD card.
- 💾 **Saves:** back up your saves to your computer, and put them back.
- 🧩 **Mods and cheats:** add them, and switch them on and off per game.
- 📸 **Captures:** look at your screenshots, play your clips, and download them.
- 🚀 **Launch:** start an app on the console from your computer.
- 🔧 **kaiHEN:** update it, and manage its plugins.

[The full list of features](docs/FEATURES.md) · [What is coming next](docs/ROADMAP.md)

## Getting started

### 1. Install nx2upload on your computer

Get the newest version from the [download page](https://github.com/nx2upload/nx2upload/releases):

| Your computer | File to download |
|---|---|
| Windows | the one that ends in `-setup.exe` |
| Mac with an M1 or newer | the one that ends in `mac-arm64.dmg` |
| Mac with an Intel chip | the one that ends in `mac-x64.dmg` |
| Linux | the `.AppImage`, or the `.deb` for Ubuntu and Debian |

Your computer warns you the first time, because the app has no paid certificate:

- **Windows:** choose **More info**, then **Run anyway**.
- **Mac:** open the app once and close the warning. Then go to **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**.
- **Linux:** right-click the AppImage, open **Properties** and allow it to run as a program.

### 2. Connect your Switch 2

1. Start kaiHEN on the console as usual.
2. Connect the console and your computer to the **same Wi-Fi**.
3. On the console, open the homebrew menu, then **OunceShell**, and press **−**. This turns on its file transfer (FTP).
4. Open nx2upload on your computer. It looks for the console by itself. If it finds nothing, type the address that OunceShell shows.

### 3. Install the companion

nx2upload offers to install **nx2upload Companion** on the console. Say yes. Then open it from the homebrew menu.

**Other ways, if that doesn't work:**

- **NetLoader:** open NetLoader in the homebrew menu and keep it open. In nx2upload, choose **Send** next to **With NetLoader**. Companion opens on the console: choose **Install**.
- **One file:** download `nx2upload-…-switch2-companion.nro` from the [download page](https://github.com/nx2upload/nx2upload/releases) and copy it to the `switch` folder on the SD card. Open it from the homebrew menu and choose **Install**. Then connect the console with a USB cable once, so that your computer gets to know it.
- **SD card:** put the console's SD card in your computer and choose **With the SD card** in nx2upload.

That's it. nx2upload tells you when a new version is out, and updates itself with one click. From now on the console connects by itself whenever kaiHEN runs, and you don't need OunceShell for this any more.

### Use a USB cable instead of Wi-Fi

Once Companion is installed, you can also use a cable, and the console doesn't need a network any more. The cable can't do the first install: use one of the ways above.

1. Take the console out of the dock and connect a USB cable from your computer to the port at its **bottom**. The cable must be one for data, not only for charging.
2. Open **nx2upload Companion** on the console and keep it open.
3. Open nx2upload on your computer. It connects by itself. If it's already connected over Wi-Fi, choose **Use the cable**.

On a Mac this needs nothing else. **Windows and Linux need a [one-time setup](docs/USB.md).**

## Staying safe

- **Don't update your console.** A system update can remove kaiHEN for good.
- **Going online with homebrew, cheats or dumps can get your console banned** by Nintendo.
- **Back up your saves first**, before you install a game, add mods or use cheats.
- **Installing a game to the HOME Menu changes the console itself**, not only the SD card. Read [the safety page](docs/SAFETY.md) before you do it.
- nx2upload never touches the firmware. Deleted files go to a trash first, so you can put them back.
- There is no guarantee. You use nx2upload at your own risk.

nx2upload contains no games and no console keys, and can't get them for you. Use it only with your own console and your own copies of games.

## Help

**It can't find my console.**
Check that both are on the same Wi-Fi, that airplane mode is off on the console, and that a VPN is off on the computer. Then open nx2upload Companion, which shows the console's address, and type that address into nx2upload.

**"Open nx2upload Companion first"**
Apps can only start from your computer while Companion is open on the console's screen.

**My cheats do nothing.**
Cheats work in Switch 1 games that you start from the HOME Menu, and only with the exact version of the game they were made for.

**kaiHEN doesn't start any more.**
Turn the console off, put the SD card in your computer and delete the folder `/kaihen/plugins/nx2upload`.

**Something else is wrong.**
Choose **Export logs** on the **Log** page, then [open an issue](https://github.com/nx2upload/nx2upload/issues) and attach the file. Names, addresses and keys are taken out, but names of games and files stay in, so have a look at it first.

## Credits

**None of this would exist without these projects and the people behind them. Thank you.**

| Project | By | What it does here |
|---|---|---|
| **[kaiHEN](https://github.com/ouncebrew/kaihen)** | ouncebrew, SeanHeuc and contributors | The system that all of this runs on. Releases are downloaded when you choose one. |
| **[nx2-flow](https://github.com/Olmectron/nx2-flow)** | Olmectron | Its game loader plays game files from the card. The USB drive reader in it is GPL-2.0-or-later. |
| **[KaiCheat](https://github.com/Bryce4643/KaiCheat)** | Bryce4643 | Runs the cheats on the console. Its source and licenses are next to it, in plugin/kaicheat. |
| **[KaiMods](https://github.com/jasdhfafdsf-web/KaiMods)** | jasdhfafdsf-web | Mods: conversion of downloads, conflicts, turning on and off, undo. Its files are compiled unchanged. |
| **[ps5upload](https://github.com/phantomptr/ps5upload)** | phantomptr | The list of features to have, and the overall idea. |
| **[SW2Transfer](https://github.com/Rodpad/SW2Transfer)** | Rodpad | Faster transfers over Wi-Fi, with its web page, command line and FTP: its server runs inside the helper, compiled unchanged. |
| **[s2xfer](https://github.com/imsynapse/s2xfer)** | imsynapse | Transfers, the frame format of the helper, and the USB cable: Companion's USB code is adapted from it. |
| **[NXGallery](https://github.com/wowilookgood/NXGallery)** | Jonathan Verbeek; Switch 2 port by wowilookgood | Screenshots and clips in the console's storage. |
| **[switch-cheats-db](https://github.com/HamletDuFromage/switch-cheats-db)** | HamletDuFromage and the authors of the cheats | The cheats themselves. |
| **[stb_truetype](https://github.com/nothings/stb)** | Sean Barrett | Draws the text of the app on the console. Public domain, or MIT. |
| **[libkaihen](https://github.com/SeanHeuc/kaihen)** | kaiHEN contributors | Starts the helper as a kaiHEN plugin and answers kaiHEN's requests to it. Its files are compiled unchanged. |
| **[libounce](https://github.com/ouncebrew/libounce)** | ouncebrew, and the authors of libnx | The system library inside the helper. It comes from the ounce devkit when the helper is built. |
| **[sshd-switch2](https://github.com/shubshub/sshd-switch2)** | shubshub | SSH in the helper follows it: login, host key, line editor and library settings. |
| **[wolfSSL](https://github.com/wolfSSL/wolfssl)** | wolfSSL Inc. | Encryption for SSH in the helper, and for the updates that Companion gets from GitHub. The needed files are in vendor/wolfssl, unchanged. |
| **[allnrostore-catalog](https://github.com/theeteempire/allnrostore-catalog)** | theeteempire | The public list of apps that Companion's Store loads. It is downloaded, not included. |
| **[wolfSSH](https://github.com/wolfSSL/wolfssh)** | wolfSSL Inc. | The SSH protocol in the helper. The needed files are in vendor/wolfssh, unchanged. |
| **[SeedSwap](https://github.com/Hinoaaaaaf212/SeedSwap)** | Hinoaaaaaf212 | Installs the dumps that this app sends. |

Licenses and exact versions are in [NOTICE.md](NOTICE.md). Is something missing or wrong? Please [open an issue](https://github.com/nx2upload/nx2upload/issues).

## What's inside

Each release is built with the newest version of the software that comes with it. The newest release has:

<!-- versions -->
| Software | Version | Date |
|---|---|---|
| [SW2Transfer](https://github.com/Rodpad/SW2Transfer) | [2.2.2 (d3b6587)](https://github.com/Rodpad/SW2Transfer/tree/d3b65870737e9301215b0987e76cb411974c064d) | 2026-12-28 |
| [nx2-flow](https://github.com/Olmectron/nx2-flow) | [0.9.2](https://github.com/Olmectron/nx2-flow/tree/b169b6df53ca7dcc994c9581ed894cc5081a428c) | 2026-12-23 |
| [KaiCheat](https://github.com/Bryce4643/KaiCheat) | [0.6.1](https://github.com/Bryce4643/KaiCheat/tree/ebeb755764e92351391c73dc1662d5675a53c8a7) | 2026-12-07 |
| [KaiMods](https://github.com/jasdhfafdsf-web/KaiMods) | [1.0.3](https://github.com/jasdhfafdsf-web/KaiMods/tree/6904f967939c7287ceae6f07edb929e44c4d8a20) | 2026-12-13 |
| [libkaihen](https://github.com/SeanHeuc/kaihen) | [20261219.1](https://github.com/SeanHeuc/kaihen/tree/65f666dad383f8198a29bf7c502a990dfc9b72a7) | 2026-12-19 |
| [libounce](https://github.com/ouncebrew/libounce) | [20261127](https://github.com/ouncebrew/libounce/tree/00c83479fa023404d71736eaa9afe95fbfc303e8) | 2026-11-27 |
| [wolfSSL](https://github.com/wolfSSL/wolfssl) | [5.9.6](https://github.com/wolfSSL/wolfssl/tree/e45c9bb894c69176b7c1b8c45aa04fbe258a3370) | 2026-12-20 |
| [wolfSSH](https://github.com/wolfSSL/wolfssh) | [1.6.0](https://github.com/wolfSSL/wolfssh/tree/8221e4ee48c93da6cea3325a91de2ecc00ae5f56) | 2026-10-06 |
| [stb_truetype](https://github.com/nothings/stb) | [2186693](https://github.com/nothings/stb/tree/21866938dc8288aec83f31bb02e655a0d3847cd7) | 2026-12-11 |
<!-- /versions -->

kaiHEN itself, the cheats and the apps in the Store are not part of nx2upload. They are downloaded when you ask for them, in the version you choose.

## For developers

[Build it yourself](docs/BUILDING.md) · [Architecture](docs/ARCHITECTURE.md) · [Protocol](docs/PROTOCOL.md) · [The console side](plugin/README.md) · [Store sources](docs/STORE.md) · [Porting and upstream](docs/PORTING.md) · [Roadmap](docs/ROADMAP.md)

License: [GPL-3.0-or-later](LICENSE). Not affiliated with Nintendo.
