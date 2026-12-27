#!/bin/bash
# The last published version, or an empty string on the first run. A stray tag
# (for example after an interrupted publication) must never hide changes.
set -euo pipefail
last=$1
pattern='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
if [[ -n "$last" ]]; then
    [[ "$last" =~ $pattern ]] && git merge-base --is-ancestor "refs/tags/$last" HEAD ||
        { echo "Cannot release from $last on this branch." >&2; exit 1; }
fi

# Read history up to exactly the published tag. Apply the bump to that
# context separately, since the new tag won't match the old tag pattern.
cliff=(git-cliff --no-exec --tag-pattern "^${last//./[.]}$" --unreleased)
"${cliff[@]}" > "$2"
[[ -s "$2" ]] || exit 0
tag=$("${cliff[@]}" --context | git-cliff --no-exec --from-context - --bumped-version)
[[ "$tag" =~ $pattern && "$tag" != "$last" ]] || { echo "Unexpected version: $tag" >&2; exit 1; }
echo "$tag"
