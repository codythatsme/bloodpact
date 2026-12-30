#!/bin/bash
# Mock only the network and signature command. Enforce the exact signing identity and verify the real payload bytes.
set -euo pipefail
cd "$(dirname "$0")/.."
source tools/targets.sh
target=$(bloodpact_target "$(uname -sm)")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME=$tmp/home PATH="$tmp/bin:$PATH" fixture=$tmp
mkdir -p "$tmp"/{home,bin,bloodpact}
cat tools/targets.sh tools/download.sh > "$tmp/download.sh"
cd "$tmp"
cat > bin/cosign <<'EOF'
#!/bin/bash
[[ $1 == verify-blob && -s $2 && $3 == --bundle && -s $4 && $5 == --certificate-identity &&
   $6 == https://github.com/codythatsme/bloodpact/.github/workflows/release.yml@refs/heads/main &&
   $7 == --certificate-oidc-issuer && $8 == https://token.actions.githubusercontent.com && ${bad:-} != signature ]] || exit 1
EOF
cat > bin/curl <<'EOF'
#!/bin/bash
set -eu
while [[ $1 != -o ]]; do shift; done
[[ $3 == https://github.com/codythatsme/bloodpact/releases/download/v0.1.2/* ]] || exit 1
cp "$fixture/${3##*/}" "$2"
if [[ ${bad:-} == changed && $3 == *.tar.gz ]]; then echo bad >> "$2"; fi
EOF
cat > bloodpact/bloodpact <<'EOF'
#!/bin/bash
echo '0.1.2 0123456789012345678901234567890123456789'
EOF
chmod 755 bin/* bloodpact/bloodpact
tar czf "bloodpact-$target.tar.gz" bloodpact
echo bundle > SHA256SUMS.sigstore.json
echo '# v0.1.2 0123456789012345678901234567890123456789' > SHA256SUMS
if [[ $target == macos-arm64 ]]; then
    shasum -a 256 "bloodpact-$target.tar.gz" >> SHA256SUMS
else
    sha256sum "bloodpact-$target.tar.gz" >> SHA256SUMS
fi
mkdir user
cd user
for bad in signature changed; do
    if bad=$bad bash ../download.sh v0.1.2 tar.gz 2>/dev/null; then exit 1; fi
    [[ ! -e bloodpact-$target.tar.gz ]]
done
unset bad
bash ../download.sh v0.1.2 tar.gz
cmp "bloodpact-$target.tar.gz" "../bloodpact-$target.tar.gz"
if bash ../download.sh v0.1.2 tar.gz 2>/dev/null; then exit 1; fi
mv "bloodpact-$target.tar.gz" verified
mkdir "bloodpact-$target.tar.gz"
if bash ../download.sh v0.1.2 tar.gz 2>/dev/null; then exit 1; fi
rmdir "bloodpact-$target.tar.gz"
mv verified "bloodpact-$target.tar.gz"
if [[ $EUID != 0 ]]; then
    bash ../download.sh v0.1.2
    cmp "$HOME/.local/bin/bloodpact" ../bloodpact/bloodpact
    if bash ../download.sh v0.1.2 2>/dev/null; then exit 1; fi
fi
sed 's/v0.1.2/v0.1.1/' ../SHA256SUMS > wrong
mv wrong ../SHA256SUMS
rm "bloodpact-$target.tar.gz"
if bash ../download.sh v0.1.2 tar.gz 2>/dev/null; then exit 1; fi
echo 'Public download tests passed.'
