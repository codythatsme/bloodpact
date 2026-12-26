#!/bin/bash
# Packs what build.sh made into build/release, for people to download. .github/workflows/release.yml runs this.
set -euo pipefail
cd "$(dirname "$0")/.."
# The program prints links to the project, so it has to know where that is.
if grep -aq "github.com/OWNER/" build/vault-approval || grep -q "OWNER/vault-approval" README.md; then echo "pkg/core/version.blood or README.md doesn't say yet where the project is."; exit 1; fi
version=$(sed -n 's/^pub const VERSION: str = "\(.*\)"$/\1/p' pkg/core/version.blood)
[[ -z "${TAG:-}" || "$TAG" == "v$version" ]] || { echo "The tag is $TAG, and the program is version $version."; exit 1; }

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
