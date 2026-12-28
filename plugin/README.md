# nx2uploader Companion on the console

Two programs with one version: `nx2upload.nro`, the app for the homebrew menu (`app/`), and
`nx2upload.nso`, the helper (`source/`). The app works without the helper, and the helper without the
app. They talk through the service that kaiHEN lists for the helper (`source/status.h`).

The helper is a kaiHEN plugin that serves the SD card to the nx2upload app. It starts with kaiHEN and stops
when the console powers off. What it may and may not do: [../docs/SAFETY.md](../docs/SAFETY.md).

## Build

    make host     # build/nx2d-host <folder> [port] [ssh port]: for tests, needs only a C compiler
    make          # nx2upload.nso and nx2upload.nro: needs devkitPro and the ounce devkit

For the second, install [devkitPro pacman](https://devkitpro.org/wiki/devkitPro_pacman), then run
`install.sh` from [ouncebrew/ounce-devkit](https://github.com/ouncebrew/ounce-devkit) and

    export DEVKITPRO=/opt/devkitpro PATH=/opt/devkitpro/devkitA64/bin:/opt/devkitpro/tools/bin:$PATH

The app's kaiHEN page installs `plugin/nx2upload.nso` when it exists.

**On a Mac in December 2026** `install.sh` fails with `cannot resolve "devkita64-gcc>=16.2.0-1"`:
devkitPro has not published that compiler for macOS yet. After the failed run, use the release before it:

    sudo dkp-pacman -U https://pkg.devkitpro.org/packages/devkitA64-r30-1-any.pkg.tar.zst
    sudo dkp-pacman -S --needed libounce

Built with devkitA64 r30-1 (GCC 16.1.0), newlib 4.6.0.20260123-5 and libounce 20261127-1.

kaiHEN's plugin runtime is compiled from `vendor/libkaihen`, unchanged files of kaiHEN 20261219.1.
The devkit's `libkaihen` package was older and lacks `pluginServiceAcceptExit`.

SSH uses wolfSSL and wolfSSH from `vendor/`: only the files that are needed, unchanged, at the
commits that sshd-switch2 uses. Their settings are in `ssh/user_settings.h`.

Memory: a fixed 3.7 MiB, plus 2 MiB during a transfer.

`make host` also builds `build/nx2app-host`, the console app on a computer: it runs a script of button
presses, with the real helper inside, and saves pictures (`app/sys_host.c`).

## Versions

The number is in `VERSION` and nowhere else. Raise it with every change that goes to a console: the
app offers an update when its own helper is newer than the one on the card, or has the same number
and other contents. The app never offers an older one.
