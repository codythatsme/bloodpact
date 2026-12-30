#!/bin/bash
# Combined with targets.sh in release downloads. Run from a trusted checkout or inspect the script first.
set -euo pipefail
umask 077
if ! declare -F bloodpact_target >/dev/null; then source "$(dirname "$0")/targets.sh"; fi
die() { echo "$*" >&2; exit 1; }
[[ $# -ge 1 && $# -le 2 && $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
    die 'Usage: bash download.sh vMAJOR.MINOR.PATCH [local|tar.gz|deb|rpm|pkg|brew]'
tag=$1 mode=${2:-local}
target=$(bloodpact_target "$(uname -sm)")
case "$target:$mode" in
    *:local|*:tar.gz) name=bloodpact-$target.tar.gz ;;
    linux-*:deb|linux-*:rpm|macos-arm64:pkg) name=bloodpact-$target.$mode ;;
    *:brew) name=bloodpact.rb ;;
    *) die "Unsupported format $mode for $target." ;;
esac
command -v cosign >/dev/null || die 'Install Cosign to verify public releases. Private builds use gh release verify-asset.'
repo=https://github.com/codythatsme/bloodpact
tmp=$(mktemp -d)
stage=
trap 'rm -rf "$tmp"; if [[ -n $stage ]]; then rm -rf "$stage"; fi' EXIT
fetch() { curl -q -fsSL --proto =https --proto-redir =https --connect-timeout 15 --max-time 180 -o "$tmp/$1" "$repo/releases/download/$tag/$1"; }
hash() {
    if [[ $target == macos-arm64 ]]; then shasum -a 256; else sha256sum; fi | cut -c1-64
}
fetch SHA256SUMS
fetch SHA256SUMS.sigstore.json
cosign verify-blob "$tmp/SHA256SUMS" --bundle "$tmp/SHA256SUMS.sigstore.json" \
    --certificate-identity "$repo/.github/workflows/release.yml@refs/heads/main" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com
read -r mark published revision < "$tmp/SHA256SUMS"
[[ $mark == '#' && $published == "$tag" && $revision =~ ^[a-f0-9]{40}$ ]] || die 'Unexpected release identity.'
want=$(awk -v name="$name" '$2==name && NF==2 {print $1}' "$tmp/SHA256SUMS")
[[ $want =~ ^[a-f0-9]{64}$ ]] || die "No unique signed digest for $name."
fetch "$name"
[[ $(hash < "$tmp/$name") == "$want" ]] || die 'Download verification failed.'
if [[ $mode == local ]]; then
    [[ $EUID != 0 ]] || die 'Run the local installation from your own account.'
    dir=$HOME/.local/bin
    mkdir -p "$dir"
    [[ ! -e $dir/bloodpact && ! -L $dir/bloodpact ]] || die "$dir/bloodpact already exists."
    stage=$(mktemp -d "$dir/.bloodpact.XXXXXXXX")
    tar -zxOf "$tmp/$name" bloodpact/bloodpact > "$stage/bloodpact"
    chmod 755 "$stage/bloodpact"
    [[ $("$stage/bloodpact" --version) == "${tag#v} $revision" ]] || die 'The executable does not match this release.'
    ln "$stage/bloodpact" "$dir/bloodpact" || die "Could not install in $dir. Check permissions and existing installations."
    echo "Installed $dir/bloodpact. Add $dir to PATH if needed."
else
    [[ ! -e $name && ! -L $name ]] || die "$name already exists."
    stage=$(mktemp -d "./.bloodpact.XXXXXXXX")
    cp "$tmp/$name" "$stage/$name"
    ln "$stage/$name" "./$name" || die "Cannot create $name. Choose an empty folder."
    echo "Verified $PWD/$name"
fi
