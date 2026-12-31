#!/usr/bin/env bash
# Builds the APK, with Android's own tools and no Gradle. Runs in GitHub Actions after "npm run build".
#   android/build.sh <file.apk> [abi ...]     needs ANDROID_HOME, an NDK, a JDK, and the console programs in plugin/
# NODE_ANDROID: the unpacked nodejs-mobile. KEYSTORE, KEYSTORE_PASSWORD: the key that signs it; without them, one for this build only.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(mkdir -p "$(dirname "$1")" && cd "$(dirname "$1")" && pwd)/$(basename "$1")"; shift
ABIS=("$@"); [ $# -gt 0 ] || ABIS=(arm64-v8a)
SDK="$ANDROID_HOME"
TOOLS="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)"
PLATFORM="$SDK/platforms/android-35/android.jar"
VERSION="$(cat plugin/VERSION)"
IFS=. read -r A B C <<< "$VERSION"
CODE=$((A * 1000000 + B * 1000 + C))
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
mkdir -p "$W/res/drawable-nodpi" "$W/java" "$W/dex" "$W/apk/assets"

node scripts/android.mjs
(cd dist/apk && zip -qr9 "$W/apk/assets/app.zip" .)

cp -R android/res/. "$W/res/"
cp build/icon.png "$W/res/drawable-nodpi/logo.png"
"$TOOLS/aapt2" compile --dir "$W/res" -o "$W/res.zip"
"$TOOLS/aapt2" link -o "$W/base.apk" -I "$PLATFORM" --manifest android/AndroidManifest.xml --min-sdk-version 30 --target-sdk-version 34 --version-code "$CODE" --version-name "$VERSION" "$W/res.zip"
javac -nowarn --release 11 -cp "$PLATFORM" -d "$W/java" $(find android/java -name '*.java')
"$TOOLS/d8" --release --min-api 30 --lib "$PLATFORM" --output "$W/dex" $(find "$W/java" -name '*.class')
cp "$W/dex/classes.dex" "$W/apk/"

if [ -n "${NODE_ANDROID:-}" ]; then
  NDK="${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_HOME:-$(ls -d "$SDK"/ndk/* | sort -V | tail -1)}}"
  BIN="$(ls -d "$NDK"/toolchains/llvm/prebuilt/*/bin)"
  for abi in "${ABIS[@]}"; do
    case "$abi" in arm64-v8a) t=aarch64-linux-android ;; x86_64) t=x86_64-linux-android ;; *) echo "unknown: $abi"; exit 1 ;; esac
    L="$W/apk/lib/$abi"; mkdir -p "$L"
    cp "$NODE_ANDROID/bin/$abi/libnode.so" "$L/"
    cp "$BIN/../sysroot/usr/lib/$t/libc++_shared.so" "$L/"
    "$BIN/${t}30-clang++" -std=c++17 -O2 -Wall -Werror -fPIC -shared -I"$NODE_ANDROID/include/node" -o "$L/libnx2upload.so" android/start.cpp -L"$L" -lnode -llog -Wl,-z,max-page-size=16384
    "$BIN/llvm-strip" --strip-unneeded "$L"/*.so
  done
elif [ -z "${WITHOUT_NODE:-}" ]; then echo "NODE_ANDROID is not set"; exit 1; fi

cp "$W/base.apk" "$W/all.apk"
(cd "$W/apk" && zip -qr "$W/all.apk" .)
"$TOOLS/zipalign" -p 4 "$W/all.apk" "$W/aligned.apk"
if [ -z "${KEYSTORE:-}" ]; then
  KEYSTORE="$W/key.jks" KEYSTORE_PASSWORD=only-for-this-build
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYSTORE_PASSWORD" -alias nx2upload -keyalg RSA -keysize 3072 -validity 10000 -dname CN=nx2upload > /dev/null 2>&1
fi
export KEYSTORE_PASSWORD
"$TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-key-alias nx2upload --ks-pass env:KEYSTORE_PASSWORD --out "$OUT" "$W/aligned.apk"
"$TOOLS/apksigner" verify --print-certs "$OUT" | grep SHA-256
ls -l "$OUT"
