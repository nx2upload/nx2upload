# nx2upload on Android

The same core and the same window as on a computer. Node ([nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile), 18.20.4) runs the core inside the app, and a WebView shows the window.

- `src/android/main.ts`: the core with a small web server on 127.0.0.1. It answers only to a key that the app makes at each start, so other apps on the phone get nothing.
- `src/android/bridge.ts`: what the preload script is on a computer.
- `java/`: the window, the file picker, and the notice that keeps transfers going in the background.
- `build.sh`: builds the APK in GitHub Actions, without Gradle. `try.sh` starts it on an emulated phone there.

Differences from a computer: it connects over the network and not by USB cable, folders open in the phone's own file app, and archives other than ZIP have to be unpacked first. It needs Android 11 or newer and a 64-bit ARM phone.

Android installs an update only when it is signed with the same key. The key is in the repository's secrets `ANDROID_KEY` (base64 of a keystore with the alias `nx2upload`) and `ANDROID_KEY_PASSWORD`. Without them, a build signs with a key of its own and stays out of releases.
