#!/bin/bash
# The program for Linux (x86-64, glibc 2.28 or newer), made on a Mac.
#   tools/linux.sh fetch         get zig, which links it, unless it is here already
#   tools/linux.sh ENTRY OUT     build an entry such as app.main
# To update zig: change its version and the hash from https://ziglang.org/download/index.json.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=0.17.1
case $(uname -m) in
    arm64) CPU=aarch64 SHA=75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d ;;
    *) CPU=x86_64 SHA=9af07b20319fbd0c92ee46ad23e81d6a782b1aaea2cfb8dcbff35f1d2c7ddbb7 ;;
esac
export ZIG=$PWD/zig-$VERSION

if [[ ! -d $ZIG ]]; then
    # Unpacked beside its place and then renamed, so that a run that was cut off leaves nothing that looks finished.
    tmp=$(mktemp -d "$PWD/zig-new.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    echo "Getting zig $VERSION (54 MB) for the Linux build..." >&2
    curl -fsSL --proto =https --connect-timeout 20 -o "$tmp/zig.tar.xz" "https://ziglang.org/download/$VERSION/zig-$CPU-macos-$VERSION.tar.xz"
    echo "$SHA  $tmp/zig.tar.xz" | shasum -a 256 -c - >/dev/null || { echo "zig: the download has the wrong hash" >&2; exit 1; }
    mkdir "$tmp/zig"
    tar -xf "$tmp/zig.tar.xz" -C "$tmp/zig" --strip-components 1
    mv "$tmp/zig" "$ZIG"
    rm -rf "$tmp"
    trap - EXIT
fi
if [[ $1 == fetch ]]; then exit 0; fi

[[ $2 == /* ]] && out=$2 || out=$OLDPWD/$2
cd ..
# `generic`, because Blood would otherwise need a CPU with AVX2.
BLOOD_TOOLCHAIN=0.0.22 BLOOD_CPU=generic BLOOD_CC=$PWD/tools/cc ~/.blood/bin/blood build "$1" --target linux-x64 -o "$out"
