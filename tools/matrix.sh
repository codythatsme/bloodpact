#!/bin/bash
# GitHub Actions consumes the same target list as the build, installer and updater.
set -euo pipefail
source "$(dirname "$0")/targets.sh"
sep=
printf '{"include":['
for target in $(bloodpact_targets); do
    runner=$(bloodpact_runner "$target")
    printf '%s{"target":"%s","runner":"%s"}' "$sep" "$target" "$runner"
    sep=,
done
printf ']}\n'
