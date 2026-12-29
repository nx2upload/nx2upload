## What's new

- **Six languages:** English, German, Spanish, Japanese, Korean and Chinese (Simplified). The app follows your computer's language. You can choose another one in Settings.
- **Files in columns**, like Finder: click a folder and it opens beside the last one. Drag files between columns, onto folders, and to or from your computer. The list view is still there.
- **Select a file** to see its size and when it was created and changed.
- **Every action on Files has its own button**, and one click on the star pins a folder.
- **One folder on the SD card**: everything of this app is in `/switch/nx2upload` now. What was in `/config/nx2upload` moves there by itself. Only the helper stays in `/kaihen/plugins`, where kaiHEN looks for it.
- **Faster transfers over Wi-Fi**, with [SW2Transfer](https://github.com/Rodpad/SW2Transfer) by Rodpad inside the helper. Large files go over many connections at once, and an interrupted one still continues. It is on from the start, and uses about 80 MB more of the console's memory. You can turn it off under Home in the app on your computer.
- **SW2Transfer's web page, command line and FTP** come with it, for phones and other computers on your network. A random password protects them, which the app shows you. The connection is not encrypted, so use it in your own network only.
- **All saves of a game in one table**, when you choose Play in nx2uploader Companion. It shows the user, HOME or nx2-flow, when it was made, when it was last saved and its size. The one played last comes first.
- **Saves of games that run from the card** (nx2-flow, and BreRun when it plays them directly) are on the Saves page of the app on your computer too. Back them up, or copy one to HOME.
- **Delete a save** from the same table. A copy is always kept first.
- **Send again:** on the Home page, copies nx2uploader Companion to the console once more, if its files are missing or damaged.
- **Companion scrolls by touch:** swipe through any list, and tap to choose. Its menu has the icons of the app on your computer.
- **A cleaner window:** the connected console is at the bottom left, and the free space on the SD card is at the top of Files.
- **Search and column heads stay in view** while you scroll a list.
- **Copy buttons work again**, and so does the report that "Report a problem" puts on the clipboard.
- **Companion notices its own update:** when the app on your computer sends a new one, the open one offers to change over.
- **Companion opens on its menu**, so up and down choose a page right away.
- **App updates are found sooner:** the app looks at the newest release of the apps that you have, also when the catalogs are behind. The Store shows their number in the menu, and a click on the new version shows what changed.
- **New captures appear by themselves** while the Captures page is open.
- **From the cable to the network without a stop:** pull the cable out and the app goes on over Wi-Fi, if the console is there. If it can't, it stays on the page and says why.
- **Files always shows the open folder:** when you opened another folder before a move had ended, the page could show the files of the old one.
- **The cable connects reliably:** if the helper is just starting, the app tries again by itself.
- **The helper restarts reliably:** it now closes its connections at once. Before, a restart could leave it stopped until you opened Companion.
- **Always the newest parts:** each release is built with the newest version of the software in it. The Credits page shows which.

## Good to know

Your computer warns you at the first start, because the app has no paid certificate. The [README](https://github.com/nx2upload/nx2upload#getting-started) shows what to click.

**Updating from 0.1.2:** if the helper does not come back by itself after the update, open nx2uploader Companion on the console once.

**Back up your saves first, don't update your console, and remember that going online with homebrew can get it banned.**

## Included software

This release was built with these versions:

@SOFTWARE@

This app stands on the work of kaiHEN, s2xfer, nx2-flow, KaiCheat, KaiMods, ps5upload and many more: [see the credits](https://github.com/nx2upload/nx2upload#credits).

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
