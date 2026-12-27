#!/bin/bash
# Packs what build.sh made into build/release, for people to download. .github/workflows/release.yml runs this.
set -euo pipefail
cd "$(dirname "$0")/.."
# The archive and the program must describe the same tested commit.
[[ "$(build/vault-approval --version)" == "${RELEASE_TAG#v} $GITHUB_SHA" ]] ||
    { echo "Release tag or revision does not match the executable."; exit 1; }

rm -rf build/release
mkdir build/release
box=$(mktemp -d)
trap 'rm -rf "$box"' EXIT
pack() { # NAME PROGRAM
    rm -rf "$box/vault-approval"
    mkdir "$box/vault-approval"
    cp "$2" "$box/vault-approval/vault-approval"
    cp LICENSE THIRD-PARTY-NOTICES "$box/vault-approval/"
    chmod 755 "$box/vault-approval" "$box/vault-approval/vault-approval"
    chmod 644 "$box/vault-approval/LICENSE" "$box/vault-approval/THIRD-PARTY-NOTICES"
    # Whoever unpacks it as root gets files that belong to root, and not to whoever has the same number as the one who packed it.
    COPYFILE_DISABLE=1 tar --uid 0 --gid 0 --uname root --gname wheel -C "$box" -czf "build/release/$1.tar.gz" vault-approval
}
pack vault-approval-macos-arm64 build/vault-approval
pack vault-approval-linux-x64 build/vault-approval-linux-x64
(cd build/release && shasum -a 256 *.tar.gz > SHA256SUMS && cat SHA256SUMS)
