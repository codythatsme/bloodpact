#!/bin/bash
# Install the build compiler into a fresh directory, without changing any system toolchain.
set -euo pipefail
destination=${1:?Usage: bash tools/toolchain.sh DIRECTORY}
root=$(cd "$(dirname "$0")/.." && pwd)
source "$root/tools/targets.sh"
platform=$(bloodpact_target "$(uname -sm)")
[[ $platform == "${TARGET:-$platform}" ]]
version=0.0.22
grep -Fq "toolchain: \"$version\"" "$root/workspace.blood"
case $platform in
    macos-arm64) name=macos-arm64; sha=c25990eff1787df0a1be04a66173f5f46c32d0c9c90766ec3b28a70d6f17d5c4 ;;
    linux-x64) name=linux-x86_64; sha=f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b ;;
    linux-arm64) name=linux-arm64; sha=2a40114ff137097ea3910351f8859762712af567d5d4387ccf92ed15071da468 ;;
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
