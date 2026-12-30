#!/bin/bash
# Inspect the installed bytes without running distribution hooks or writing to a system location.
set -euo pipefail
cd "$(dirname "$0")/.."
source tools/targets.sh
target=$(bloodpact_target "$(uname -sm)")
[[ $target == "${TARGET:-$target}" ]]
base=bloodpact-$target
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
(
    cd build/release
    if [[ $target == macos-arm64 ]]; then shasum -a 256 -c "SHA256SUMS-$target"; else sha256sum -c "SHA256SUMS-$target"; fi
    tar xzf "$base.tar.gz" -C "$tmp"
    file=$tmp/bloodpact/bloodpact
    [[ -x $file && ! -L $file ]]
    if [[ -n ${RELEASE_TAG:-} ]]; then
        [[ $("$file" --version) == "${RELEASE_TAG#v} $GITHUB_SHA" ]]
    else [[ $("$file" --version) == "0.0.0 "* ]]; fi
    if [[ $target == macos-arm64 ]]; then
        codesign --verify --strict "$file"
        if [[ -f $base.pkg ]]; then
            pkgutil --expand-full "$base.pkg" "$tmp/expanded"
            cmp "$file" "$tmp/expanded/Payload/usr/local/bin/bloodpact"
            if [[ -n ${RELEASE_TAG:-} ]]; then pkgutil --check-signature "$base.pkg"; xcrun stapler validate "$base.pkg"; fi
        else [[ ${PRIVATE_BUILD:-} == true ]]; fi
    else
        [[ $(ar t "$base.deb") == $'debian-binary\ncontrol.tar.xz\ndata.tar.xz' ]]
        [[ $(dpkg-deb -f "$base.deb" Architecture) == "$(dpkg --print-architecture)" ]]
        [[ $(rpm -qp --qf '%{ARCH}' "$base.rpm") == "$(uname -m)" ]]
        [[ $(dpkg-deb -f "$base.deb" Depends) == *'libcurl4 (>= 7.64.0) | libcurl4t64 (>= 7.64.0)'* ]]
        rpm -qp --requires "$base.rpm" | grep -Fx '(libcurl >= 7.64.0 or libcurl-minimal >= 7.64.0)'
        dpkg-deb -x "$base.deb" "$tmp/deb"
        cmp "$file" "$tmp/deb/usr/bin/bloodpact"
        rpm2archive - < "$base.rpm" | tar -xzOf - ./usr/bin/bloodpact | cmp "$file" -
        [[ $(readelf -h "$file" | awk '/Machine:/{print $NF}') == "$(case $target in linux-x64) echo X86-64 ;; linux-arm64) echo AArch64 ;; esac)" ]]
        max=$(readelf --version-info "$file" | grep -oE 'GLIBC_[0-9.]+' | sort -Vu | tail -1)
        [[ -n $max && $(printf '%s\n' "$max" GLIBC_2.28 | sort -V | tail -1) == GLIBC_2.28 ]]
        if readelf -d "$file" | grep '(RELR)' >/dev/null; then echo "Packed relocations require a newer loader."; exit 1; fi
    fi
)
echo "Verified the $target packages."
