#!/bin/bash
# Run on a disposable runner after tests/real-install.sh. Confirm the package and the service
# have separate lifecycles. An installation must leave enrollment in the owner's hands.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -n ${CI:-} && $EUID != 0 ]] || exit 1
source tools/targets.sh
target=$(bloodpact_target "$(uname -sm)")
base=$PWD/build/release/bloodpact-$target
for file in /usr/bin/bloodpact /usr/local/bin/bloodpact; do
    [[ ! -e $file && ! -L $file ]] || { echo "Refusing to replace $file."; exit 1; }
done
if [[ $target == macos-arm64 ]]; then
    if [[ ! -e $base.pkg && ${PRIVATE_BUILD:-} == true ]]; then exit 0; fi
    if pkgutil --pkg-info org.local.bloodpact.cli >/dev/null 2>&1; then exit 1; fi
    cli=/usr/local/bin/bloodpact
    sudo -n installer -pkg "$base.pkg" -target /
else
    if dpkg-query -W bloodpact >/dev/null 2>&1; then exit 1; fi
    cli=/usr/bin/bloodpact
    sudo -n dpkg -i "$base.deb"
fi
verify_cli() { tar -xzOf "$base.tar.gz" bloodpact/bloodpact | cmp "$cli" -; }
verify_cli
bash tests/real-install.sh "$cli" --packaged
verify_cli
if [[ $target == macos-arm64 ]]; then
    sudo -n pkgutil --forget org.local.bloodpact.cli
    sudo -n rm "$cli" /usr/local/share/doc/bloodpact/{LICENSE,THIRD-PARTY-NOTICES}
    sudo -n rmdir /usr/local/share/doc/bloodpact
else
    sudo -n dpkg --purge bloodpact
fi
[[ ! -e $cli ]]
echo "Verified package installation and removal on $target."
