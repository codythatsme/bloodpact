#!/bin/bash
# Run only on an ephemeral macOS release runner. The keychain and notary key never enter the build folder.
set -euo pipefail
umask 077
payload=$1 version=$2 package=$3
: "${APPLE_CERTIFICATES:?}" "${APPLE_CERTIFICATES_PASSWORD:?}" "${APPLE_TEAM_ID:?}"
: "${NOTARY_KEY:?}" "${NOTARY_KEY_ID:?}" "${NOTARY_ISSUER:?}"
[[ $APPLE_TEAM_ID =~ ^[A-Z0-9]{10}$ && $NOTARY_KEY_ID =~ ^[A-Z0-9]+$ ]]
dir=$(mktemp -d)
chain=$dir/signing.keychain-db
trap 'security delete-keychain "$chain" 2>/dev/null || true; rm -rf "$dir"' EXIT
password=$(openssl rand -hex 32)
printf %s "$APPLE_CERTIFICATES" | /usr/bin/base64 -D > "$dir/certificates.p12"
printf %s "$NOTARY_KEY" | /usr/bin/base64 -D > "$dir/AuthKey_$NOTARY_KEY_ID.p8"
unset APPLE_CERTIFICATES NOTARY_KEY
security create-keychain -p "$password" "$chain"
security set-keychain-settings -lut 3600 "$chain"
security unlock-keychain -p "$password" "$chain"
security import "$dir/certificates.p12" -P "$APPLE_CERTIFICATES_PASSWORD" -k "$chain" -T /usr/bin/codesign -T /usr/bin/pkgbuild -T /usr/bin/productsign
unset APPLE_CERTIFICATES_PASSWORD
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$chain" >/dev/null
identity() {
    security find-identity -v "$chain" | awk -v kind="Developer ID $1:" -v team="($APPLE_TEAM_ID)" '
      index($0,kind) && index($0,team) {print $2; n++}
      END { if(n!=1) exit 1 }'
}
app=$(identity Application)
installer=$(identity Installer)
file=$payload/usr/local/bin/bloodpact
codesign --keychain "$chain" --force --timestamp --options runtime,library --sign "$app" "$file"
codesign --verify --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\"" "$file"
pkgbuild --root "$payload" --install-location / --identifier org.local.bloodpact.cli --version "$version" \
    --keychain "$chain" --sign "$installer" --timestamp "$package"
xcrun notarytool submit "$package" --key "$dir/AuthKey_$NOTARY_KEY_ID.p8" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER" --wait --timeout 30m
xcrun stapler staple "$package"
xcrun stapler validate "$package"
pkgutil --check-signature "$package"
spctl --assess --type install "$package"
