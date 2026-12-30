#!/bin/bash
# Test publication from a synthetic matrix without any release credentials.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
source "$root/tools/targets.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
export RELEASE_TAG=v0.1.2 GITHUB_SHA=0123456789012345678901234567890123456789 PRIVATE_BUILD=false
assemble() { bash "$root/tools/release-files.sh" >log 2>&1 || { cat log; return 1; }; }
reject() {
    if assemble > /dev/null; then echo "Accepted $1" >&2; exit 1; fi
}
stage() {
    local target
    for target in $(bloodpact_targets); do
        sha256sum "bloodpact-$target".* > "SHA256SUMS-$target"
    done
}
for t in $(bloodpact_targets); do
    echo "$t payload" > "bloodpact-$t.tar.gz"
    if [[ $t == linux-* ]]; then
        echo "$t deb" > "bloodpact-$t.deb"
        echo "$t rpm" > "bloodpact-$t.rpm"
    fi
done
stage
reject "a public release without the signed Mac package"
PRIVATE_BUILD=true assemble
[[ $(wc -l < assets) == 10 ]]
! grep -q '\.pkg$' assets || exit 1
echo pkg > bloodpact-macos-arm64.pkg
stage
assemble
[[ $(head -1 SHA256SUMS) == "# $RELEASE_TAG $GITHUB_SHA" ]]
[[ $(wc -l < assets) == 11 && $(sort -u assets | wc -l) == 11 ]]
sha256sum --strict -c SHA256SUMS >/dev/null
cmp <(awk 'NR>1 { print $2 } END { print "SHA256SUMS" }' SHA256SUMS) assets
bash -n download.sh
ruby -c bloodpact.rb
for t in $(bloodpact_targets); do
    file=bloodpact-$t.tar.gz
    grep -Fq "/$RELEASE_TAG/$file" bloodpact.rb
    grep -Fq "$(sha256sum "$file" | cut -c1-64)" bloodpact.rb
    mv "$file" missing
    reject "a missing target $t"
    mv missing "$file"
done
cp bloodpact-linux-arm64.deb good
echo changed >> bloodpact-linux-arm64.deb
reject "a changed payload"
mv good bloodpact-linux-arm64.deb
mv bloodpact-linux-x64.rpm source
ln -s source bloodpact-linux-x64.rpm
reject "a symlinked package"
mv -f source bloodpact-linux-x64.rpm
cat SHA256SUMS-linux-x64 >> SHA256SUMS-linux-arm64
reject "a checksum for another target"
stage
echo duplicate >> SHA256SUMS-macos-arm64
reject "an invalid manifest"
stage
GITHUB_SHA=bad reject "an invalid revision"
RELEASE_TAG=latest reject "a floating release tag"
assemble
echo 'Release assembly tests passed.'
