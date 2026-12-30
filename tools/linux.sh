#!/bin/bash
# Portable glibc builds on macOS or Linux. Usage: tools/linux.sh linux-arm64 app.main OUT
set -euo pipefail
cd "$(dirname "$0")/.."
source tools/targets.sh
case ${1:-} in
    linux-x64) export BP_TRIPLE=x86_64-linux-gnu.2.28 ;;
    linux-arm64) export BP_TRIPLE=aarch64-linux-gnu.2.28 ;;
    *) echo "Usage: tools/linux.sh linux-{x64,arm64} ENTRY OUT" >&2; exit 2 ;;
esac
[[ $# == 3 ]] || exit 2
VERSION=0.17.1
system=$(bloodpact_target "$(uname -sm)")
# ziglang.org/download/index.json. These are for the builder, independent of the output CPU.
case $system in
    macos-arm64) dist=aarch64-macos; sha=75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d ;;
    linux-x64) dist=x86_64-linux; sha=3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a ;;
    linux-arm64) dist=aarch64-linux; sha=a1546d5646eb184437918d6635ca6b762a0e889eac09cef720ee7a1ed3fe7795 ;;
esac
export ZIG=${ZIG:-$PWD/tools/zig-$dist-$VERSION}
if [[ ! -d $ZIG ]]; then
    tmp=$(mktemp -d "$PWD/tools/zig-new.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    echo "Getting Zig $VERSION for $system..." >&2
    curl -q -fsSL --proto =https --connect-timeout 20 -o "$tmp/zig.tar.xz" "https://ziglang.org/download/$VERSION/zig-$dist-$VERSION.tar.xz"
    if [[ $system == macos-arm64 ]]; then
        echo "$sha  $tmp/zig.tar.xz" | shasum -a 256 -c -
    else
        echo "$sha  $tmp/zig.tar.xz" | sha256sum -c -
    fi
    mkdir "$tmp/zig"
    tar -xf "$tmp/zig.tar.xz" -C "$tmp/zig" --strip-components 1
    mv "$tmp/zig" "$ZIG"
fi
[[ $("$ZIG/zig" version) == "$VERSION" ]]
export BLOOD_TOOLCHAIN=0.0.22 BLOOD_CPU=generic BLOOD_CC="$PWD/tools/cc"
export BP_CLANG=${BP_CLANG:-$(command -v clang)}
"${BLOOD:-$(command -v blood || echo "$HOME/.blood/bin/blood")}" build "$2" --target "$1" -o "$3"
