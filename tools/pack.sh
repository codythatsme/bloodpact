#!/bin/bash
# Package the tested native program. --local is for disposable development and pull-request builds.
set -euo pipefail
cd "$(dirname "$0")/.."
source tools/targets.sh
target=$(bloodpact_target "$(uname -sm)")
program=$PWD/build/bloodpact
[[ $target == "${TARGET:-$target}" ]]
version=$("$program" --version)
if [[ ${1:-} == --local && $# == 1 ]]; then
    [[ $version == "0.0.0 "* ]]
    version=0.0.0
else
    [[ $# == 0 && $version == "${RELEASE_TAG#v} $GITHUB_SHA" && $version =~ ^[0-9]+\.[0-9]+\.[0-9]+\ [0-9a-f]{40}$ ]] ||
        { echo 'Release tag or revision does not match the executable.' >&2; exit 1; }
    version=${RELEASE_TAG#v}
fi
out=$PWD/build/release
rm -rf "$out"
mkdir -p "$out"
box=$(mktemp -d)
trap 'rm -rf "$box"' EXIT
umask 022
base=bloodpact-$target
mkdir -p "$box/bloodpact"
install -m 755 "$program" "$box/bloodpact/bloodpact"
for f in LICENSE THIRD-PARTY-NOTICES; do install -m 644 "$f" "$box/bloodpact/$f"; done
if [[ $target == macos-arm64 ]]; then
    # Signing only runs on a protected release runner. Local packages exercise the same payload layout.
    payload=$box/payload
    mkdir -p "$payload/usr/local/bin" "$payload/usr/local/share/doc/bloodpact"
    cp "$box/bloodpact/bloodpact" "$payload/usr/local/bin/"
    cp "$box/bloodpact/"{LICENSE,THIRD-PARTY-NOTICES} "$payload/usr/local/share/doc/bloodpact/"
    if [[ ${1:-} == --local ]]; then
        pkgbuild --root "$payload" --install-location / --identifier org.local.bloodpact.cli --version "$version" "$out/$base.pkg"
    elif [[ -n ${APPLE_CERTIFICATES:-} || -n ${APPLE_CERTIFICATES_PASSWORD:-} || -n ${APPLE_TEAM_ID:-} ||
            -n ${NOTARY_KEY:-} || -n ${NOTARY_KEY_ID:-} || -n ${NOTARY_ISSUER:-} ]]; then
        # Any signing configuration requires the complete set of credentials.
        tools/sign-mac.sh "$payload" "$version" "$out/$base.pkg"
        cp "$payload/usr/local/bin/bloodpact" "$box/bloodpact/bloodpact"
    else
        echo 'No Apple credentials configured. Packaging the ad hoc signed Mac archive only.'
    fi
    codesign --verify --strict "$box/bloodpact/bloodpact"
    COPYFILE_DISABLE=1 tar --uid 0 --gid 0 --uname root --gname wheel -C "$box" -czf "$out/$base.tar.gz" bloodpact
else
    epoch=${SOURCE_DATE_EPOCH:-0}
    tar --sort=name --mtime="@$epoch" --owner=0 --group=0 --numeric-owner -C "$box" -czf "$out/$base.tar.gz" bloodpact
    case $target in
        linux-x64) deb=amd64 rpm=x86_64 ;;
        linux-arm64) deb=arm64 rpm=aarch64 ;;
    esac
    tree=$box/deb
    mkdir -p "$tree/DEBIAN" "$tree/usr/bin" "$tree/usr/share/doc/bloodpact"
    cp "$box/bloodpact/bloodpact" "$tree/usr/bin/"
    cp "$box/bloodpact/"{LICENSE,THIRD-PARTY-NOTICES} "$tree/usr/share/doc/bloodpact/"
    cat > "$tree/DEBIAN/control" <<EOF
Package: bloodpact
Version: $version
Architecture: $deb
Maintainer: Bloodpact contributors <noreply@github.com>
Homepage: https://github.com/codythatsme/bloodpact
Section: utils
Priority: optional
Depends: libc6 (>= 2.28), libcurl4 (>= 7.64.0) | libcurl4t64 (>= 7.64.0), ca-certificates
Suggests: sudo, systemd, openssl, curl, unzip, wl-clipboard | xclip | xsel
Description: Approve agent access to vault logins from your phone
 Includes the client and host. Host setup is an explicit administrator action.
EOF
    # Use the same compression on Debian and Ubuntu, including for systems with glibc 2.28.
    dpkg-deb -Zxz --root-owner-group --build "$tree" "$out/$base.deb"
    # Package byte-for-byte. Distribution post-processing can strip or rewrite the tested binary.
    mkdir -p "$box/rpm"/{BUILD,BUILDROOT,RPMS,SOURCES,SPECS,SRPMS}
    cp "$box/bloodpact/"* "$box/rpm/SOURCES/"
    rpmbuild -bb --define "_topdir $box/rpm" --define "bp_version $version" --target "$rpm" tools/bloodpact.spec
    cp "$box/rpm/RPMS/$rpm/"*.rpm "$out/$base.rpm"
fi
(
    cd "$out"
    if [[ $target == macos-arm64 ]]; then shasum -a 256 "$base".*; else sha256sum "$base".*; fi > "SHA256SUMS-$target"
    cat "SHA256SUMS-$target"
)
