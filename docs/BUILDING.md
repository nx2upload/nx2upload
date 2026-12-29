# Building nx2upload

You need [Node.js](https://nodejs.org) 22 or newer and [Git](https://git-scm.com). GitHub Actions builds
everything on each push to `main`: the console programs, then the app for all three systems, and the one file for the
SD card. Take the files from the run's page, or read on to build by hand.

The installers need the console programs `plugin/nx2upload.nso` and `plugin/nx2upload.nro`. They are not in the repository:
put the ones from the `console-programs` file of a run there, or build them, see below.

    git clone https://github.com/nx2upload/nx2upload.git
    cd nx2upload

## Installers

Run the script on the system that you build for. The files go to `release/`.

| System | Command | Makes |
|---|---|---|
| macOS | `./scripts/build-macos.sh` | `.dmg` and `.zip`, for Apple and Intel chips |
| Windows | `scripts\build-windows.cmd` | an installer and a portable `.exe`, x64 |
| Linux | `./scripts/build-linux.sh` | `.AppImage` and `.deb`, x64 and arm64 |

Each one installs the packages from `package-lock.json`, compiles the app and runs electron-builder, which downloads
Electron for the systems it packs. The settings are in `electron-builder.yml`. The results are not signed with a certificate.

## While you work on it

    npm ci
    npm start            # compile and open the app
    npm run typecheck
    npm run app          # the packed app for this computer only, without an installer

`src/cli.ts` is an old command line tool. It is not part of the build.

## The console programs

`plugin/nx2upload.nso` (the helper) and `plugin/nx2upload.nro` (Companion) are built with devkitPro and the ounce
devkit: see [plugin/README.md](../plugin/README.md). `make -C plugin host` builds both for your computer, which is how
to try a change without a console. `npm run test:usb` checks the USB cable that way.

`plugin/nx2-game.nro` and `plugin/kaicheat/subsdk9` come from other projects, unchanged. The files next to them say
which version, under which license, and where the source is.

## Making a release

1. Set the number in `plugin/VERSION` and in `package.json`. The app and the console programs share it.
2. Write what is new in `.github/release-notes.md`. The table of files in it fills itself in.
3. Push to `main` and wait until the build is green.
4. Push a tag such as `v0.1.0`. GitHub builds the console's file and all installers and puts them in a draft release, which you publish by hand.

Apps that are installed already look at the releases of this repository, find the newest full release (not a draft or
a pre-release) and update themselves from it. For that, the tag has to be `v` and the version, and the files have to keep the
names that the build scripts give them. The macOS app updates from the `.zip`, so add that one too.

The parts of the app are described in [ARCHITECTURE.md](ARCHITECTURE.md), and how to follow changes in other projects
in [PORTING.md](PORTING.md).

## Translations

The code holds the English text. `src/locales` has one file per language, from the English text to the translation:

```json
"Send files": "Dateien senden",
"{0} of {1}": "{0} von {1}"
```

`{0}` and `{1}` stand for a name or a number. They may change places, but all of them must stay. A text without a translation shows in English. To correct one, edit it in the file and open a pull request.

After a change to the texts in the code:

```
npm run strings -- add
```

adds the new ones to every file, with an empty translation, and removes those that are gone. `npm run strings` only lists them. Words that are no texts go into `ignore.json`.

For a new language, add its file, then its code to `LANGS` in `scripts/strings.mjs`, and to `Lang`, `LANGS` and `FILES` in `src/ui/i18n.tsx`.

## The software inside

Each build on GitHub starts with `node scripts/latest.mjs`, which fetches the newest version of everything that comes with the
app: into `vendor/`, `plugin/nx2-game.nro`, `plugin/kaicheat` and `src/core/generated`. The copies in the repository are from the
last time somebody ran it here. The compiler, and the packages in `package-lock.json`, change only by hand.
