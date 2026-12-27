#!/bin/bash
# Exercise the same git-cliff binary and configuration as the release job.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q -b main
git config user.name CI
git config user.email test@example.org
cp "$root/cliff.toml" .
commit() { git commit --allow-empty -qm "$1"; }
expect() {
    local got
    got=$(bash "$root/tools/release-plan.sh" "$last" notes)
    [[ "$got" == "$1" ]] || { echo "Expected '$1', got '$got'"; exit 1; }
}

last=
commit 'docs: setup'
expect ''
commit 'feat(ci): publish releases'
expect v0.4.0
last=v0.4.0
git tag "$last"
expect ''
commit 'chore: housekeeping'
commit 'ci: pin actions'
commit 'test: more cases'
expect ''
commit 'fix(phone): show the approval'
expect v0.4.1
grep -q 'show the approval' notes
if grep -q 'publish releases' notes; then exit 1; fi
git tag v0.4.1
commit 'docs: clarify'
expect v0.4.1
commit 'feat: add a command'
expect v0.5.0
commit 'fix!: change the protocol'
expect v1.0.0
last=v1.0.0
git tag "$last"
commit 'revert: undo a change'
expect v1.0.1
commit 'perf: faster'
expect v1.0.1
commit $'refactor: change the format\n\nBREAKING CHANGE: remove a field'
expect v2.0.0
echo "Release planning passed."
