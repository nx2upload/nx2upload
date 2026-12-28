#!/bin/sh
# Builds nx2upload for macOS. Run it on a Mac: ./scripts/build-macos.sh
set -e
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo "Install Node.js 22 or newer first: https://nodejs.org"; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Node.js 22 or newer is needed. This is $(node -v)."; exit 1; }
npm ci
node scripts/app.mjs mac
ls -lh release/nx2upload-*
