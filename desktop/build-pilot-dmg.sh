#!/bin/bash
set -euo pipefail

if [[ $# -gt 1 || ( $# -eq 1 && "$1" != *.dmg ) ]]; then
  echo "Usage: $0 [new pilot .dmg path]" >&2
  exit 2
fi

desktop="$(cd "$(dirname "$0")" && pwd)"
volume_name="DeepSeek Harness (Liquid Glass)"
if [[ $# -eq 0 ]]; then
  mkdir -p "$desktop/../dist"
fi
output_path="${1:-$desktop/../dist/$volume_name.dmg}"
output_dir="$(cd "$(dirname "$output_path")" && pwd)"
output="$output_dir/$(basename "$output_path")"
if [[ -e "$output" || -L "$output" ]]; then
  echo "The output DMG path must be new: $output" >&2
  exit 2
fi
if [[ "$(uname -m)" != arm64 ]]; then
  echo "This build uses the official Apple Silicon DSH Desktop package." >&2
  exit 2
fi

# Match the desktop archive version checked by patch-pilot.mjs.
version="0.2.2-rc.5"
url="https://download.deepseek.com/dsh-desk/bin/mac-arm64/deepseek-harness-$version-mac-arm64.dmg"
scratch="$(mktemp -d)"
mount="$scratch/mount"
mounted=false
cleanup() {
  if "$mounted" && ! hdiutil detach "$mount"; then
    echo "Could not detach $mount. Temporary files remain in $scratch." >&2
    return
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT

curl --fail --show-error --location --progress-bar --proto '=https' --proto-redir '=https' \
  --retry 2 --connect-timeout 20 --output "$scratch/stock.dmg" "$url"
mkdir "$mount" "$scratch/image"
hdiutil attach "$scratch/stock.dmg" -readonly -nobrowse -mountpoint "$mount"
mounted=true

stock="$mount/DeepSeek Harness.app"
codesign --verify --deep --strict \
  -R='anchor apple generic and identifier "com.deepseek.dsh" and certificate leaf[subject.OU] = "NAN929V4UM"' \
  "$stock"
bash "$desktop/build-pilot.sh" "$stock" "$scratch/image/DeepSeek Harness.app"
hdiutil detach "$mount"
mounted=false

ln -s /Applications "$scratch/image/Applications"
hdiutil create -volname "$volume_name" -srcfolder "$scratch/image" \
  -format UDZO "$scratch/pilot.dmg"
hdiutil verify "$scratch/pilot.dmg"
mv -n "$scratch/pilot.dmg" "$output"
if [[ -e "$scratch/pilot.dmg" ]]; then
  echo "The output path was taken while the build was running: $output" >&2
  exit 2
fi
echo "Created $output"
