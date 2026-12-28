#!/bin/sh
# Builds nx2upload for Linux. Run it on Linux: ./scripts/build-linux.sh
set -e
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo "Install Node.js 22 or newer first: https://nodejs.org"; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Node.js 22 or newer is needed. This is $(node -v)."; exit 1; }
npm ci
node scripts/app.mjs linux
ls -lh release/nx2upload-*
