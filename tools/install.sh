# The release job prepends the target functions, release identity and archive checksums.
install_bloodpact() {
    set -euo pipefail
    umask 077
    unset TAR_OPTIONS
    local target archive checksum dest=/usr/local/bin/bloodpact
    target=$(bloodpact_target "$(uname -sm)")
    archive=bloodpact-$target.tar.gz
    if command -v bloodpact >/dev/null || [[ -e $dest || -L $dest ]]; then
        echo 'Bloodpact is already installed. Run bloodpact update or use your package manager.' >&2
        exit 1
    fi

    work=$(mktemp -d /tmp/bloodpact.XXXXXXXX)
    trap 'rm -rf "$work"' EXIT
    curl -q -fsSL --proto =https --proto-redir =https --connect-timeout 15 --max-time 180 \
        -o "$work/$archive" "https://github.com/codythatsme/bloodpact/releases/download/$tag/$archive"
    checksum=$(awk -v name="$archive" '$2 == name { print }' <<< "$checksums")
    cd "$work"
    if [[ $target == macos-arm64 ]]; then
        shasum -a 256 -c <<< "$checksum"
    else
        sha256sum -c <<< "$checksum"
    fi
    tar -xOzf "$archive" bloodpact/bloodpact > bloodpact
    chmod 755 bloodpact
    if [[ $(./bloodpact --version) != "${tag#v} $revision" ]]; then
        echo 'The executable does not match this release.' >&2
        exit 1
    fi

    [[ -d /usr/local/bin ]] || sudo /bin/mkdir -p /usr/local/bin
    sudo /usr/bin/install -m 755 "$work/bloodpact" "$dest"
    echo "Installed Bloodpact $tag. To set up a host, run sudo bloodpact host setup"
}

install_bloodpact
