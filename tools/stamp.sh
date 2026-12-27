#!/bin/bash
# build.sh restores the development defaults on exit. Both targets use this file.
set -euo pipefail
revision=$(git rev-parse HEAD)
if [[ -n "${RELEASE_TAG:-}" ]]; then
    [[ "$RELEASE_TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$revision" == "$GITHUB_SHA" ]] || exit 1
    version=${RELEASE_TAG#v}
    git diff --quiet HEAD || { echo 'Refusing a release build with local changes.' >&2; exit 1; }
else
    version=0.0.0
    revision="dev-$revision"
    if [[ -n "$(git status --porcelain)" ]]; then revision="$revision-dirty"; fi
fi
printf 'namespace core\n\npub const VERSION: str = "%s"\npub const REVISION: str = "%s"\n' "$version" "$revision" > pkg/core/build_info.blood
