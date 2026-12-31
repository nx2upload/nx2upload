# nx2upload on Android

The same core and the same window as on a computer. Node ([nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile), 18.20.4) runs the core inside the app, and a WebView shows the window.

- `src/android/main.ts`: the core with a small web server on 127.0.0.1. It answers only to a key that the app makes at each start, so other apps on the phone get nothing.
- `src/android/bridge.ts`: what the preload script is on a computer.
- `src/android/cable.ts` and `Usb.java`: the USB cable. The phone is the host, and the console with Companion the device.
- `java/`: the window, the file picker, and the notice that keeps transfers going in the background.
- `build.sh`: builds the APK in GitHub Actions, without Gradle. `try.sh` starts it on an emulated phone there.

Differences from a computer: folders open in the phone's own file app, and archives other than ZIP have to be unpacked first. It needs Android 11 or newer and a 64-bit ARM phone.

## Updates and signing

The app updates itself like on a computer: it looks for a release, shows what is new, downloads the APK and checks it. Then Android's own installer asks, and replaces the app. The settings stay.

Android installs an update only when it is signed with the same key as the installed app, so all releases need the same one. That key is on the maintainer's computer and nowhere else. A lost key means that everyone has to remove the app before they can install a new version.

`sign.sh` runs there: it takes the APK of a build, signs it, and adds it to the draft release.
