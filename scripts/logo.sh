#!/bin/sh
# Makes plugin/app/logo.h, the console app's logo, from build/icon.png. Needs ImageMagick. Run after the icon changes.
set -e
cd "$(dirname "$0")/.."
{ echo "// Made by scripts/logo.sh from build/icon.png: RGBA, LOGO_SIZE x LOGO_SIZE."
  echo "#define LOGO_SIZE 40"
  echo "static const unsigned char LOGO[LOGO_SIZE * LOGO_SIZE * 4] = {"
  magick build/icon.png -trim +repage -resize 40x40! -depth 8 RGBA:- | xxd -i
  echo "};"; } > plugin/app/logo.h
