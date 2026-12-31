#!/usr/bin/env bash
# Starts the APK on an emulated phone in GitHub Actions, and checks that the core and the page come up.
#   android/try.sh <file.apk> <folder for pictures>
set -euo pipefail
APK="$1" SHOTS="$2"; mkdir -p "$SHOTS"
SDK="$ANDROID_HOME" IMAGE="system-images;android-34;google_apis;x86_64" APP=io.github.nx2upload
PATH="$SDK/cmdline-tools/latest/bin:$SDK/emulator:$SDK/platform-tools:$PATH"
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm.rules > /dev/null
sudo udevadm control --reload-rules; sudo udevadm trigger --name-match=kvm
(yes || true) | sdkmanager --install emulator platform-tools "$IMAGE" > /dev/null
echo no | avdmanager create avd -n phone -k "$IMAGE" -d pixel_6 > /dev/null
emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > emulator.log 2>&1 &
trap 'adb logcat -d -s nx2upload AndroidRuntime DEBUG libc | tail -60; adb emu kill > /dev/null 2>&1 || true' EXIT
timeout 300 adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done'
adb install "$APK"
adb shell am start -W -n "$APP/.MainActivity"
page() { adb shell uiautomator dump /sdcard/page.xml > /dev/null 2>&1 || true; adb shell cat /sdcard/page.xml 2>/dev/null || true; }
sees() { for _ in $(seq 40); do if page | grep -q "$1"; then return 0; fi; sleep 1; done; echo "FAIL not on the screen: $1"; adb exec-out screencap -p > "$SHOTS/failed.png"; exit 1; }
sees 'text="Store"'
adb exec-out screencap -p > "$SHOTS/first.png"
adb logcat -d -s nx2upload | grep "the core is ready"
# Closed and opened again, the core of the same process goes on
adb shell input keyevent KEYCODE_HOME; adb shell am start -W -n "$APP/.MainActivity"
sees 'text="Store"'
if adb logcat -d -s AndroidRuntime DEBUG | grep -E "FATAL|signal"; then echo "FAIL it crashed"; exit 1; fi
adb exec-out screencap -p > "$SHOTS/again.png"
echo "ALL OK"
