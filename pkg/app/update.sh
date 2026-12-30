#!/bin/bash
# Embedded in the CLI. Only the install step below may run under sudo.
set -euo pipefail
umask 077
mode=$1 role=$2 self=$3 original=$4 version=$5 revision=$6 repo=${7#https://github.com/}
export GH_HOST=github.com GH_REPO="github.com/$repo" GH_PROMPT_DISABLED=1
die() { echo "$1" >&2; exit 1; }
platform=$(bloodpact_target "$(uname -sm)")
name=bloodpact-$platform.tar.gz

# The package manager owns both the receipt and the executable. Avoid fetching an unusable update.
if [[ $mode == install ]]; then
    managed=no
    case "$self" in
        /usr/bin/bloodpact|*/Cellar/bloodpact/*/bin/bloodpact) managed=yes ;;
        /usr/local/bin/bloodpact)
            if [[ $platform == macos-arm64 ]] && /usr/sbin/pkgutil --pkg-info org.local.bloodpact.cli >/dev/null 2>&1; then managed=yes; fi ;;
    esac
    if [[ $role == host && ( -f /opt/bloodpact/packaged || -f /Library/PrivilegedHelperTools/org.local.bloodpact/packaged ) ]]; then managed=yes; fi
    if [[ $managed == yes ]]; then
        note='Update Bloodpact with its package manager or installer.'
        if [[ $role == host ]]; then note="$note Then run sudo bloodpact host setup."; fi
        die "$note"
    fi
fi

# A remote host may be offline. Bound the wait and never use its reply to select a download.
running() {
    if [[ $platform == macos-arm64 ]]; then
        /usr/bin/perl -e 'alarm 5; exec @ARGV' "$self" status --build
    else
        /usr/bin/timeout 5 "$self" status --build
    fi
}
echo "This computer    $version $revision"
if [[ $role != standalone ]]; then
    host=$(running 2>/dev/null || true)
    echo "Host             ${host:-unavailable}"
fi

command -v gh >/dev/null || die 'Direct updates need GitHub CLI and access to Bloodpact. For packaged installs, use your package manager.'
tag=$(gh release view --json tagName,isImmutable,isDraft,isPrerelease \
    --jq 'select(.isImmutable and (.isDraft or .isPrerelease | not)) | .tagName') ||
    die 'Cannot read the latest release. Check GitHub access and that a release has been published.'
num='(0|[1-9][0-9]{0,8})'
[[ $tag =~ ^v$num\.$num\.$num$ ]] || die 'No immutable stable release was found.'
latest=${tag#v}

# Take both the expected revision and archive digest from the signed release.
record=$(gh release verify "$tag" --format json --jq "
    .verificationResult.statement | select(.predicate.repository == \"$repo\" and .predicate.tag == \"$tag\") |
    [.subject[].digest.sha1 // empty, (.subject[] | select(.name == \"$name\") | .digest.sha256)] | @tsv") ||
    die 'GitHub could not verify the release.'
[[ $record =~ ^([0-9a-f]{40})[[:blank:]]([0-9a-f]{64})$ ]] || die 'Missing commit or archive in the signed release.'
commit=${BASH_REMATCH[1]} digest=${BASH_REMATCH[2]}
echo "Latest release   $latest $commit"
if [[ $role == machine && -n $host && $host != "ready $latest $commit" ]]; then
    echo 'Check the host separately with bloodpact update --check on the host.'
fi

if [[ $version == "$latest" && $revision == "$commit" ]]; then
    if [[ $role == host && ${host% pending} != "ready $version $revision" ]]; then
        die 'The CLI is current but the running host does not match. Check sudo bloodpact host setup.'
    fi
    echo 'This computer is up to date.'
    exit 0
fi
if [[ $version == 0.0.0 ]]; then
    echo 'Development build. Install a published release to use the updater.'
    [[ $mode == check ]] && exit 0
    exit 1
fi
[[ $version != "$latest" ]] || die 'Same version, different revision. Check the installation.'
IFS=. read -ra here <<< "$version"
IFS=. read -ra there <<< "$latest"
for i in 0 1 2; do
    (( here[i] == there[i] )) && continue
    (( here[i] < there[i] )) || die 'This computer is ahead of the latest release. Nothing changed.'
    break
done
echo "Update available for this computer: $version → $latest"
[[ $mode == check ]] && exit 0

[[ -f $self && ! -L $self ]] || die 'Update the original executable, not a link.'
if [[ $role == host ]]; then
    [[ $self == /usr/local/bin/bloodpact ]] || die 'Run the installed host CLI from /usr/local/bin.'
    [[ $host == "ready $version $revision" ]] || die 'Check the running host and finish any pending approvals first.'
elif [[ $self != "$HOME/.local/bin/bloodpact" && $self != /usr/local/bin/bloodpact ]]; then
    die 'Only direct installs in ~/.local/bin or /usr/local/bin can update themselves.'
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=$work/$name
gh release download "$tag" --pattern "$name" --dir "$work"
gh release verify-asset "$tag" "$archive" || die 'Archive verification failed.'

# Copy into a private staging directory and check the signed digest again there.
# Never execute a path supplied by the caller as root.
install_verified() {
    set -euo pipefail
    umask 077
    export PATH=/usr/bin:/bin:/usr/sbin:/sbin
    unset TAR_OPTIONS
    local role=$1 self=$2 original=$3 expected=$4 digest=$5 dir=${2%/*}
    if [[ $role == host ]]; then
        if [[ $(uname -s) == Darwin ]]; then dir=/private/var/root; else dir=/root; fi
    fi
    stage=$(mktemp -d "$dir/.bloodpact.XXXXXXXX")
    trap 'rm -rf "$stage"' EXIT
    cat > "$stage/archive"
    hash() {
        if [[ $(uname -s) == Darwin ]]; then shasum -a 256; else sha256sum; fi | cut -c1-64
    }
    [[ $(hash < "$stage/archive") == "$digest" ]] || { echo 'Archive changed after verification.' >&2; exit 1; }
    tar -xOzf "$stage/archive" bloodpact/bloodpact > "$stage/program"
    chmod 755 "$stage/program"
    [[ $("$stage/program" --version) == "$expected" ]] || { echo 'Unexpected build in release.' >&2; exit 1; }
    [[ ! -L $self && $(hash < "$self") == "$original" ]] || { echo 'Installation changed during update.' >&2; exit 1; }
    if [[ $role == host ]]; then
        "$stage/program" host setup </dev/null
    else
        mv -f "$stage/program" "$self"
    fi
}
args=("$role" "$self" "$(tr 'A-F' 'a-f' <<< "$original")" "$latest $commit" "$digest")
if [[ $role == host || ( $self == /usr/local/bin/bloodpact && ! -w /usr/local/bin ) ]]; then
    /usr/bin/sudo -k /bin/bash -p -c "$(declare -f install_verified); install_verified \"\$@\"" bloodpact "${args[@]}" < "$archive"
else
    (install_verified "${args[@]}" < "$archive")
fi
[[ $("$self" --version) == "$latest $commit" ]] || die 'The installed build does not match the release.'
if [[ $role == host ]]; then
    host=$(running)
    [[ ${host% pending} == "ready $latest $commit" ]] || die 'The running host does not match the release.'
fi
echo "Installed and verified $latest $commit."
