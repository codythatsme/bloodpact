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
mkdir bloodpact
for t in $(bloodpact_targets); do
    printf '#!/bin/bash\n# %s\n[[ $1 == --version ]] || exit 1\necho "%s %s"\n' "$t" "${RELEASE_TAG#v}" "$GITHUB_SHA" > bloodpact/bloodpact
    tar czf "bloodpact-$t.tar.gz" bloodpact
    if [[ $t == linux-* ]]; then
        echo "$t deb" > "bloodpact-$t.deb"
        echo "$t rpm" > "bloodpact-$t.rpm"
    fi
done
stage
PRIVATE_BUILD=true assemble
[[ $(wc -l < assets) == 10 && ! -e install.sh ]]
! grep -q '\.pkg$' assets || exit 1
assemble
! grep -q '\.pkg$' assets || exit 1
[[ $(head -1 SHA256SUMS) == "# $RELEASE_TAG $GITHUB_SHA" ]]
[[ $(wc -l < assets) == 11 && $(sort -u assets | wc -l) == 11 ]]
sha256sum --strict -c SHA256SUMS >/dev/null
cmp <(awk 'NR>1 { print $2 } END { print "SHA256SUMS" }' SHA256SUMS) assets
bash -n download.sh
bash -n install.sh
grep -Fxq install.sh assets

# Exercise the public pipe with a local release and no real sudo.
mkdir bin
ln -s "$(command -v shasum)" bin/shasum
cat > bin/uname <<'EOF'
#!/bin/bash
echo "$system"
EOF
cat > bin/curl <<'EOF'
#!/bin/bash
set -eu
while [[ $1 != -o ]]; do shift; done
[[ $3 == "https://github.com/codythatsme/bloodpact/releases/download/v0.1.2/bloodpact-$expected.tar.gz" ]]
cp "$fixture/bloodpact-$expected.tar.gz" "$2"
EOF
cat > bin/sudo <<'EOF'
#!/bin/bash
set -eu
if [[ $* == "/bin/mkdir -p /usr/local/bin" ]]; then exit 0; fi
[[ $1 == /usr/bin/install && $2 == -m && $3 == 755 && $5 == /usr/local/bin/bloodpact ]]
grep -Fxq "# $expected" "$4"
cp "$4" "$fixture/installed"
EOF
chmod +x bin/uname bin/curl bin/sudo
installer() {
    PATH="$tmp/bin:/usr/bin:/bin" fixture="$tmp" system="$1" expected="$2" bash
}
for pair in 'Linux x86_64:linux-x64' 'Linux aarch64:linux-arm64' 'Darwin arm64:macos-arm64'; do
    cat install.sh | installer "${pair%:*}" "${pair#*:}"
    [[ -s installed ]]
    rm installed
done
cp bloodpact-linux-x64.tar.gz original
echo changed >> bloodpact-linux-x64.tar.gz
if installer 'Linux x86_64' linux-x64 < install.sh >/dev/null 2>&1; then exit 1; fi
[[ ! -e installed ]]
mv original bloodpact-linux-x64.tar.gz
sed "s/^revision=.*/revision=deadbeef/" install.sh > wrong-revision
if installer 'Linux x86_64' linux-x64 < wrong-revision >/dev/null 2>&1; then exit 1; fi
[[ ! -e installed ]]

# A signed Mac release also publishes the verified installer.
echo pkg > bloodpact-macos-arm64.pkg
stage
assemble
grep -Fxq bloodpact-macos-arm64.pkg assets
sha256sum --strict -c SHA256SUMS >/dev/null
rm bloodpact-macos-arm64.pkg
reject "a missing Mac package listed in the checksums"
stage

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
