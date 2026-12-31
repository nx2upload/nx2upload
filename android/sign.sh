#!/usr/bin/env bash
# Signs the APK of a build with the permanent key, which is only on the maintainer's computer.
#   android/sign.sh key                        makes the key, once
#   android/sign.sh <run id> <folder>          downloads that build's APK and signs it into the folder
#   android/sign.sh <run id> <folder> v0.1.6   and adds it to that draft release
# NX2_SIGNING: the folder with the key.
set -euo pipefail
KEYS="${NX2_SIGNING:-$HOME/Library/Application Support/nx2upload Signing}" REPO=nx2upload/nx2upload
KEY="$KEYS/android-release.jks" PASS="$KEYS/android-keystore-password"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
print() { keytool -exportcert -keystore "$KEY" -storepass:file "$PASS" -alias nx2upload 2> /dev/null | openssl dgst -sha256 | sed 's/.* //'; }
if [ "${1:-}" = key ]; then
  if [ -e "$KEY" ] || [ -e "$PASS" ]; then echo "There is a key already. A new one would lock everyone out of updates."; exit 1; fi
  umask 077; mkdir -p "$KEYS"
  openssl rand -hex 32 | tr -d '\n' > "$PASS"
  keytool -genkeypair -keystore "$KEY" -storetype PKCS12 -storepass:file "$PASS" -alias nx2upload -keyalg RSA -keysize 4096 -validity 36500 -dname CN=nx2upload
  chmod 700 "$KEYS"; chmod 600 "$KEY" "$PASS"
  print
  exit
fi
RUN="${1:?run id}" TO="${2:?folder}" TAG="${3:-}"
SIGNER="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)/apksigner"
W="$(mktemp -d)" # left to the system, which empties it
gh run download "$RUN" -R "$REPO" -n android-to-sign -D "$W/in"
IN="$(ls "$W"/in/*.apk)"; NAME="$(basename "$IN")"; mkdir -p "$TO"
"$SIGNER" sign --v4-signing-enabled false --ks "$KEY" --ks-key-alias nx2upload --ks-pass "file:$PASS" --out "$TO/$NAME" "$IN" 2> /dev/null
MINE="$(print)"
"$SIGNER" verify --print-certs "$TO/$NAME" 2> /dev/null | grep "SHA-256 digest: $MINE" > /dev/null || { echo "The signature is not right."; exit 1; }
echo "$TO/$NAME is signed ($MINE)"
[ -n "$TAG" ] || exit 0
[ "$(gh release view "$TAG" -R "$REPO" --json isDraft --jq .isDraft)" = true ] || { echo "$TAG is not a draft"; exit 1; }
[ "$NAME" = "nx2upload-${TAG#v}-android-arm64.apk" ] || { echo "$NAME is not from $TAG"; exit 1; }
gh release download "$TAG" -R "$REPO" -p SHA256SUMS.txt -D "$W/sums"
mkdir "$W/new"
{ grep -v -- "$NAME" "$W/sums/SHA256SUMS.txt"; (cd "$TO" && shasum -a 256 "$NAME"); } > "$W/new/SHA256SUMS.txt"
gh release upload "$TAG" -R "$REPO" --clobber "$TO/$NAME" "$W/new/SHA256SUMS.txt"
echo "Added to the draft $TAG"
