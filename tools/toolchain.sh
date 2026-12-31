#!/bin/bash
# Install the build compiler into a fresh directory, without changing any system toolchain.
set -euo pipefail
destination=${1:?Usage: bash tools/toolchain.sh DIRECTORY}
root=$(cd "$(dirname "$0")/.." && pwd)
source "$root/tools/targets.sh"
platform=$(bloodpact_target "$(uname -sm)")
[[ $platform == "${TARGET:-$platform}" ]]
version=0.0.28
grep -Fq "toolchain: \"$version\"" "$root/workspace.blood"
case $platform in
    macos-arm64) name=macos-arm64; sha=67037f4b13d6e8eacfd9f320dac2a02f9f6fe393263bed06d02ba281db2d9ee1 ;;
    linux-x64) name=linux-x86_64; sha=6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b ;;
    linux-arm64) name=linux-arm64; sha=657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce ;;
esac
[[ ! -e $destination && ! -L $destination ]] || { echo "Choose a new directory for the compiler." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -q -fsSL --proto =https --proto-redir =https --connect-timeout 20 --max-time 240 -o "$tmp/blood.tar.gz" \
    "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$name.tar.gz"
if [[ $platform == macos-arm64 ]]; then
    echo "$sha  $tmp/blood.tar.gz" | shasum -a 256 -c -
else
    echo "$sha  $tmp/blood.tar.gz" | sha256sum -c -
fi
mkdir "$destination"
tar -xzf "$tmp/blood.tar.gz" -C "$destination"
[[ -x $destination/blood && -x $destination/blood-dev ]]
BLOOD_TOOLCHAIN="$version" "$destination/blood" --version
