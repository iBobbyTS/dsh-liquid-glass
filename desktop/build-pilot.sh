#!/bin/bash
set -euo pipefail
desktop="$(cd "$(dirname "$0")" && pwd)"
plugin="$(cd "$desktop/.." && pwd)"
embed_plugins=true
if [[ "${1:-}" == "--no-embedded-plugins" ]]; then
  embed_plugins=false
  shift
fi
if [[ $# -lt 2 || $# -gt 3 || ( "$embed_plugins" == false && $# -ne 2 ) ]]; then
  echo "Usage: $0 <stock DSH .app> <new pilot .app> [built theme package directory]" >&2
  echo "       $0 --no-embedded-plugins <stock DSH .app> <new pilot .app>" >&2
  exit 2
fi
stock="$1"
target="$2"
theme="${3:-}"
asar_root="${DSH_ASAR_ROOT:-/opt/homebrew/lib/node_modules/electron-builder/node_modules/@electron/asar}"
node_headers="${DSH_NODE_HEADERS:-/opt/homebrew/include/node}"
if [[ ! -f "$stock/Contents/Resources/app.asar" || -e "$target" || -L "$target" ]]; then
  echo "The stock App must exist, and the output App path must be new." >&2
  exit 2
fi
if "$embed_plugins" && [[ ! -f "$plugin/lib/client.js" ]]; then
  echo "Build the Liquid Glass plugin before embedding it." >&2
  exit 2
fi
if [[ -n "$theme" && ! -f "$theme/lib/client.js" ]]; then
  echo "The optional theme must have a built client." >&2
  exit 2
fi
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
mkdir -p "$scratch/stage"
app="$scratch/stage/$(basename "$target")"
cp -cR "$stock" "$app"
res="$app/Contents/Resources"
node "$asar_root/bin/asar.js" extract "$res/app.asar" "$scratch/app"
if "$embed_plugins"; then
  embedded="$scratch/app/dsh/node_modules/@local"
  mkdir -p "$embedded/dsh-liquid-glass"
  cp -R "$plugin"/{package.json,cordis.patch.yml,lib,src,locale,THIRD-PARTY-NOTICES.txt,README.md} "$embedded/dsh-liquid-glass/"
  if [[ -n "$theme" ]]; then
    mkdir "$embedded/hatch-dsh-theme-cyrene-reverie"
    cp -R "$theme"/{package.json,cordis.patch.yml,lib,assets,locale,icon.svg} "$embedded/hatch-dsh-theme-cyrene-reverie/"
  fi
fi
node "$desktop/patch-pilot.mjs" "$scratch/app" "$embed_plugins"
xcrun clang -fobjc-arc -O2 -bundle -undefined dynamic_lookup -mmacosx-version-min=26.0 \
  -framework AppKit -framework QuartzCore -I"$node_headers" "$desktop/underlay.m" -o "$scratch/app/pilot/underlay.node"
node "$asar_root/bin/asar.js" pack "$scratch/app" "$res/app.asar" --unpack '*.node' --unpack-dir 'dsh'
hash=$(node -e 'const {createHash}=require("node:crypto"); const asar=require(process.argv[1]); console.log(createHash("sha256").update(asar.getRawHeader(process.argv[2]).headerString).digest("hex"));' "$asar_root" "$res/app.asar")
plist="$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :ElectronAsarIntegrity:Resources/app.asar:hash $hash" "$plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier local.dsh.liquid-glass-pilot' "$plist"
/usr/libexec/PlistBuddy -c 'Delete :CFBundleURLTypes' "$plist" 2>/dev/null || true
rm -f "$res/app-update.yml"
if [[ -n "${DSH_GLASS_REPACK_ID:-}" ]]; then
  [[ "$DSH_GLASS_REPACK_ID" =~ ^[a-f0-9]{32}$ ]]
  printf '%s\n' "$DSH_GLASS_REPACK_ID" > "$res/dsh-liquid-glass-repack-id"
fi
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
mv "$app" "$target"
