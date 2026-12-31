#!/bin/bash
# Run in the folder containing only the release jobs' staged artifacts.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
source "$tools/targets.sh"
: "${RELEASE_TAG:?}" "${GITHUB_SHA:?}"
[[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ && $RELEASE_TAG =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
export LC_ALL=C
files=()
for t in $(bloodpact_targets); do
    sums=SHA256SUMS-$t
    [[ -f $sums && ! -L $sums ]] || { echo "Missing checksums for $t." >&2; exit 1; }
    expected=("bloodpact-$t.tar.gz")
    if [[ $t == linux-* ]]; then expected+=("bloodpact-$t.deb" "bloodpact-$t.rpm")
    elif [[ ${PRIVATE_BUILD:-} != true || -f bloodpact-$t.pkg ]]; then expected+=("bloodpact-$t.pkg"); fi
    for f in "${expected[@]}"; do
        [[ -s $f && -f $f && ! -L $f ]] || { echo "Missing or invalid release asset $f." >&2; exit 1; }
    done
    # Only hash the files we expect. A downloaded manifest cannot name arbitrary paths.
    actual=$(sha256sum "${expected[@]}" | sort)
    [[ $actual == "$(sort "$sums")" ]] || { echo "Unexpected files or checksums for $t." >&2; exit 1; }
    files+=("${expected[@]}")
done
bash "$tools/formula.sh" "$RELEASE_TAG" > bloodpact.rb
cat "$tools/targets.sh" "$tools/download.sh" > download.sh
files+=(bloodpact.rb download.sh)
if [[ ${PRIVATE_BUILD:-} != true ]]; then
    {
        cat "$tools/targets.sh"
        echo "tag=$RELEASE_TAG"
        echo "revision=$GITHUB_SHA"
        echo "checksums='"
        for t in $(bloodpact_targets); do
            sha256sum "bloodpact-$t.tar.gz"
        done
        echo "'"
        cat "$tools/install.sh"
    } > install.sh
    files+=(install.sh)
fi
{
    echo "# $RELEASE_TAG $GITHUB_SHA"
    sha256sum "${files[@]}"
} > SHA256SUMS
sha256sum --strict -c SHA256SUMS
printf '%s\n' "${files[@]}" SHA256SUMS > assets
