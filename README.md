<p align="center"><img src="build/icon.png" width="128" alt=""></p>
<h1 align="center">nx2upload</h1>
<p align="center"><b>Manage your Switch 2 from your computer or phone.</b><br>Files, homebrew, games, saves, mods, cheats and captures in one app.<br>For Windows, macOS, Linux and Android.</p>
<p align="center"><a href="https://github.com/nx2upload/nx2upload/releases/latest"><b>Download</b></a> · <a href="#getting-started">Getting started</a> · <a href="docs/FEATURES.md">Features</a> · <a href="#troubleshooting">Troubleshooting</a> · <a href="#credits">Credits</a></p>

<p align="center">
<img src="docs/images/desktop-light.png" width="49%" alt="nx2upload on a computer, in the light theme: the Home page with the state of the console, recently played games and the latest captures">
<img src="docs/images/desktop-dark.png" width="49%" alt="nx2upload on a computer, in the dark theme: the Home page with the state of the console, recently played games and the latest captures">
<br><sub>The desktop app, light and dark</sub></p>
<p align="center">
<img src="docs/images/companion-light.png" width="49%" alt="nx2upload Companion on the Switch 2, in the light theme: the list of installed apps">
<img src="docs/images/companion-dark.png" width="49%" alt="nx2upload Companion on the Switch 2, in the dark theme: the list of installed apps">
<br><sub>nx2upload Companion on the Switch 2, light and dark</sub></p>

> [!IMPORTANT]
> nx2upload needs a Switch 2 that already runs [kaiHEN](https://github.com/ouncebrew/kaihen). It does not jailbreak a console.

## Languages · Sprachen · Idiomas · 言語 · 언어 · 语言

nx2upload follows your device's language, and you can change it in Settings.

- **English** — nx2upload is available in your language; it follows your device and you can change it in Settings.
- **Deutsch** — nx2upload gibt es in deiner Sprache; es richtet sich nach deinem Gerät, und in den Einstellungen kannst du sie ändern.
- **Español** — nx2upload está disponible en tu idioma; sigue el de tu dispositivo y puedes cambiarlo en Ajustes.
- **日本語** — nx2upload はあなたの言語に対応しています。端末の設定に従い、設定画面で変更できます。
- **한국어** — nx2upload는 한국어를 지원합니다. 기기 언어를 따르며 설정에서 바꿀 수 있습니다.
- **简体中文** — nx2upload 提供你的语言：会跟随设备语言，也可在设置中切换。

## Overview

nx2upload has two parts:

- **The app** for your computer or Android device, where you manage the console.
- **nx2upload Companion** for the Switch 2. It brings a background helper that gives the app a fast connection, and it has a store, your apps and your games on the console itself. The app installs it for you.

| | |
|---|---|
| **Files** | Copy files and folders in both directions. Every file is checked, and interrupted transfers continue. |
| **Store and apps** | Find, install, update and remove homebrew from many sources in one place. |
| **Games** | See your games, and play your own dumps from the SD card. |
| **Saves** | Back up and restore saves. Changed saves can be backed up automatically. |
| **Mods and cheats** | Add them, and turn them on or off for each game. |
| **Captures** | View and download screenshots and clips. |
| **Storage** | See what fills the SD card, and clean it up. |
| **kaiHEN** | Update it, and manage its plugins. |

See the [full list of features](docs/FEATURES.md) and the [roadmap](docs/ROADMAP.md).

## Getting started

### 1. Install the app

Download the file for your device from the [latest release](https://github.com/nx2upload/nx2upload/releases/latest):

| Device | File |
|---|---|
| Windows | `…-win-x64-setup.exe` |
| Mac with Apple chip (M1 or newer) | `…-mac-arm64.dmg` |
| Mac with Intel chip | `…-mac-x64.dmg` |
| Linux | `…-linux-x86_64.AppImage`, or `…-linux-amd64.deb` for Debian and Ubuntu |
| Android 11 or newer, 64-bit | `…-android-arm64.apk` |

The app has no paid certificate and is not in an app store, so your device asks for confirmation the first time:

- **Windows:** choose **More info**, then **Run anyway**.
- **macOS:** open the app once and close the warning. Then choose **Open Anyway** in **System Settings → Privacy & Security**.
- **Linux:** allow the AppImage to run as a program in its **Properties**.
- **Android:** open the APK, and allow your browser or file manager to install apps when Android asks.

### 2. Connect the console

1. Start kaiHEN on the console.
2. Connect the console and your device to the same Wi-Fi.
3. On the console, open **OunceShell** from the homebrew menu and press **−** to turn on file transfer (FTP).
4. Open nx2upload. It finds the console by itself. If it does not, enter the address that OunceShell shows.

### 3. Install nx2upload Companion

nx2upload offers to install Companion on the console. Accept, then open **nx2upload Companion** from the homebrew menu.

From then on the app connects by itself whenever kaiHEN runs, and OunceShell is no longer needed for this. nx2upload tells you when a new version is available.

<details>
<summary><b>Other ways to install Companion</b></summary>

- **NetLoader:** open NetLoader in the homebrew menu and keep it open. In nx2upload, choose **Send** next to **With NetLoader**. When Companion opens on the console, choose **Install**.
- **By hand:** download `…-switch2-companion.nro` from the [latest release](https://github.com/nx2upload/nx2upload/releases/latest) and copy it to the `switch` folder of the SD card. Open it from the homebrew menu and choose **Install**. Then connect the console to your computer by USB cable once, so that the two can pair.
- **SD card:** put the console's SD card in your computer and choose **With the SD card** in the desktop app.

</details>

### USB instead of Wi-Fi

The desktop app also works over a USB cable once Companion is installed. The Android app connects over Wi-Fi only.

1. Take the console out of the dock and connect its **bottom** port to your computer with a USB data cable.
2. Open **nx2upload Companion** on the console and keep it open.
3. Open nx2upload. It connects by itself. If it is already connected over Wi-Fi, choose **Use the cable**.

Windows and Linux need a [one-time setup](docs/USB.md) first.

## Safety

- **Do not update the console.** A system update can remove kaiHEN permanently.
- **Going online with homebrew, cheats or dumps can get the console banned** by Nintendo.
- **Back up your saves** before you install games, add mods or use cheats.
- **Installing a game to the HOME Menu changes the console itself**, not only the SD card. Read the [safety page](docs/SAFETY.md) first.

nx2upload does not touch the firmware, and deleted files go to a trash first. It comes without any warranty, and you use it at your own risk.

nx2upload contains no games and no console keys, and does not provide them. Use it only with your own console and your own copies of games.

## Troubleshooting

| Problem | What to do |
|---|---|
| The app does not find the console | Check that both are on the same Wi-Fi, that airplane mode is off on the console, and that no VPN is active on your device. Then enter the address that Companion shows. |
| "Open nx2upload Companion first" | Apps can be started from nx2upload only while Companion is open on the console. |
| The helper refuses a second device | Choose **Let it in** on the Home page. If Home asks for it, restart the helper in Companion. |
| Cheats have no effect | Cheats work in Switch 1 games started from the HOME Menu, and only with the exact game version they were made for. |
| kaiHEN no longer starts | Turn the console off, put the SD card in your computer and delete the folder `/kaihen/plugins/nx2upload`. |

For anything else, choose **Export logs** on the **Log** page and [open an issue](https://github.com/nx2upload/nx2upload/issues) with the file. Names, addresses and keys are removed, but names of games and files remain, so check the file before you share it.

## Credits

nx2upload would not exist without these projects and the people behind them. **Thank you.** Please consider giving them a star.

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
| **[Node.js for Mobile](https://github.com/nodejs-mobile/nodejs-mobile)** | the nodejs-mobile and Node.js contributors | Runs the app's core inside the Android app. Not part of the desktop app. |
| **[libkaihen](https://github.com/SeanHeuc/kaihen)** | kaiHEN contributors | Starts the helper as a kaiHEN plugin and answers kaiHEN's requests to it. Its files are compiled unchanged. |
| **[libounce](https://github.com/ouncebrew/libounce)** | ouncebrew, and the authors of libnx | The system library inside the helper. It comes from the ounce devkit when the helper is built. |
| **[sshd-switch2](https://github.com/shubshub/sshd-switch2)** | shubshub | SSH in the helper follows it: login, host key, line editor and library settings. |
| **[wolfSSL](https://github.com/wolfSSL/wolfssl)** | wolfSSL Inc. | Encryption for SSH in the helper, and for the updates that Companion gets from GitHub. The needed files are in vendor/wolfssl, unchanged. |
| **[allnrostore-catalog](https://github.com/theeteempire/allnrostore-catalog)** | theeteempire | The public list of apps that Companion's Store loads. It is downloaded, not included. |
| **[wolfSSH](https://github.com/wolfSSL/wolfssh)** | wolfSSL Inc. | The SSH protocol in the helper. The needed files are in vendor/wolfssh, unchanged. |
| **[SeedSwap](https://github.com/Hinoaaaaaf212/SeedSwap)** | Hinoaaaaaf212 | Installs the dumps that this app sends. |

Licenses and exact versions are in [NOTICE.md](NOTICE.md). Is something missing or wrong? Please [open an issue](https://github.com/nx2upload/nx2upload/issues).

## Included software

The latest release contains:

<!-- versions -->
| Software | Version | Date |
|---|---|---|
| [SW2Transfer](https://github.com/Rodpad/SW2Transfer) | [2.2.2 (d3b6587)](https://github.com/Rodpad/SW2Transfer/tree/d3b65870737e9301215b0987e76cb411974c064d) | 2026-12-28 |
| [nx2-flow](https://github.com/Olmectron/nx2-flow) | [0.9.2](https://github.com/Olmectron/nx2-flow/tree/b169b6df53ca7dcc994c9581ed894cc5081a428c) | 2026-12-23 |
| [KaiCheat](https://github.com/Bryce4643/KaiCheat) | [0.6.1](https://github.com/Bryce4643/KaiCheat/tree/ebeb755764e92351391c73dc1662d5675a53c8a7) | 2026-12-07 |
| [KaiMods](https://github.com/jasdhfafdsf-web/KaiMods) | [1.0.3](https://github.com/jasdhfafdsf-web/KaiMods/tree/6904f967939c7287ceae6f07edb929e44c4d8a20) | 2026-12-13 |
| [libkaihen](https://github.com/SeanHeuc/kaihen) | [1.0.0](https://github.com/SeanHeuc/kaihen/tree/cb2a53768b294005aa7ed59ccc39a2ffbd528c37) | 2026-12-30 |
| [libounce](https://github.com/ouncebrew/libounce) | [20261127](https://github.com/ouncebrew/libounce/tree/00c83479fa023404d71736eaa9afe95fbfc303e8) | 2026-11-27 |
| [wolfSSL](https://github.com/wolfSSL/wolfssl) | [5.9.6](https://github.com/wolfSSL/wolfssl/tree/e45c9bb894c69176b7c1b8c45aa04fbe258a3370) | 2026-12-20 |
| [wolfSSH](https://github.com/wolfSSL/wolfssh) | [1.7.0](https://github.com/wolfSSL/wolfssh/tree/eb7488433fc12d37688103666905bbc0fca0860b) | 2026-12-30 |
| [stb_truetype](https://github.com/nothings/stb) | [2186693](https://github.com/nothings/stb/tree/21866938dc8288aec83f31bb02e655a0d3847cd7) | 2026-12-11 |
<!-- /versions -->

kaiHEN, the cheats and the apps in the Store are not part of nx2upload. They are downloaded only when you choose them.

## Development

[Build it yourself](docs/BUILDING.md) · [Architecture](docs/ARCHITECTURE.md) · [Protocol](docs/PROTOCOL.md) · [The console side](plugin/README.md) · [Store sources](docs/STORE.md) · [Porting and upstream](docs/PORTING.md) · [Roadmap](docs/ROADMAP.md)

## License

[GPL-3.0-or-later](LICENSE). nx2upload is not affiliated with Nintendo.
