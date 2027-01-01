#!/usr/bin/env bash
# Starts the APK on an emulated phone in GitHub Actions, and checks that the core and the page come up.
#   android/try.sh <file.apk> <folder for pictures>
set -euo pipefail
APK="$1" SHOTS="$2"; mkdir -p "$SHOTS"
SDK="$ANDROID_HOME" IMAGE="system-images;android-34;google_apis;x86_64" APP=io.github.nx2upload
export ANDROID_AVD_HOME="$HOME/.android/avd"; mkdir -p "$ANDROID_AVD_HOME" # or the two tools below use different folders on GitHub
PATH="$SDK/cmdline-tools/latest/bin:$SDK/emulator:$SDK/platform-tools:$PATH"
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm.rules > /dev/null
sudo udevadm control --reload-rules; sudo udevadm trigger --name-match=kvm
(yes || true) | sdkmanager --install emulator platform-tools "$IMAGE" > /dev/null 2>&1
echo no | avdmanager create avd -n phone -k "$IMAGE" -d pixel_6 > /dev/null
emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > "$SHOTS/emulator.log" 2>&1 &
PHONE=$!
trap 'timeout 20 adb logcat -d > "$SHOTS/logcat.txt"; grep -E " nx2upload *:|AndroidRuntime: (FATAL|\sat|[a-z.]+[A-Z][a-zA-Z]*:)| DEBUG *:|Process io.github.nx2upload|am_(crash|proc_died)" "$SHOTS/logcat.txt" | tail -60; tail -25 "$SHOTS/emulator.log"; timeout 10 adb emu kill > /dev/null 2>&1 || true' EXIT
for _ in $(seq 240); do
  kill -0 "$PHONE" 2> /dev/null || { echo "FAIL the emulator ended"; exit 1; }
  [ "$(timeout 5 adb shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ] && break
  sleep 1
done
adb install "$APK"
adb shell am start -W -n "$APP/.MainActivity"
page() { adb shell uiautomator dump /sdcard/page.xml > /dev/null 2>&1 || true; adb shell cat /sdcard/page.xml 2>/dev/null || true; }
sees() { for _ in $(seq 40); do if page | grep -q "$1"; then return 0; fi; sleep 1; done; echo "FAIL not on the screen: $1"; adb exec-out screencap -p > "$SHOTS/failed.png"; exit 1; }
sees '="Store"' # an icon at the left, with its name for screen readers
adb exec-out screencap -p > "$SHOTS/first.png"
adb logcat -d -s nx2upload | grep "the core is ready"
# Closed and opened again, the core of the same process goes on
adb shell input keyevent KEYCODE_HOME
for _ in $(seq 30); do adb shell dumpsys window | grep mCurrentFocus | grep -q "$APP" || break; sleep 1; done # Home takes a moment: opened before that, the app would go away again
sleep 2
adb shell am start -W -n "$APP/.MainActivity"
sees '="Store"'
if adb logcat -d -s AndroidRuntime DEBUG | grep -E "FATAL|signal"; then echo "FAIL it crashed"; exit 1; fi
adb exec-out screencap -p > "$SHOTS/again.png"
echo "ALL OK"
