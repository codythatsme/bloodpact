#!/bin/bash
# No network, account, system install or sudo. Optionally exercise the compiled CLI too.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/test user" PATH="$tmp/bin:$PATH" TMPDIR="$tmp/work"
mkdir -p "$HOME/.local/bin" "$tmp/bin" "$tmp/vault-approval" "$TMPDIR"
self=$HOME/.local/bin/vault-approval
export fixture=$tmp tag=v0.10.0 commit=0123456789012345678901234567890123456789
case $(uname -sm) in
    'Darwin arm64') export asset=vault-approval-macos-arm64.tar.gz ;;
    'Linux x86_64') export asset=vault-approval-linux-x64.tar.gz ;;
    *) exit 1 ;;
esac
cat > "$tmp/bin/gh" <<'MOCK'
#!/bin/bash
set -eu
[[ $GH_REPO == github.com/codythatsme/vault-approval && $1 == release ]] || exit 1
echo "$2" >> "$fixture/calls"
case $2 in
    view) [[ ${fail:-} != view ]] || exit 1; echo "$tag" ;;
    verify) [[ $3 == "$tag" && ${fail:-} != verify ]] || exit 1; printf '%s\t%s\n' "$commit" "$digest" ;;
    download)
        [[ $3 == "$tag" && $4 == --pattern && $5 == "$asset" && $6 == --dir ]] || exit 1
        cp "$fixture/archive" "$7/$asset"
        [[ ${fail:-} != download ]] || exit 1 ;;
    verify-asset)
        [[ $3 == "$tag" && ${4##*/} == "$asset" && -f $4 && ${fail:-} != signature ]] || exit 1
        if [[ ${fail:-} == swap ]]; then echo corrupt >> "$4"; fi ;;
    *) exit 1 ;;
esac
MOCK
cat > "$self" <<'OLD'
#!/bin/bash
[[ $* == 'status --build' && -n ${live:-} ]] || exit 1
echo "$live"
OLD
chmod +x "$self" "$tmp/bin/gh"
cp "$self" "$tmp/before"
hash() { if [[ $(uname -s) == Darwin ]]; then shasum -a 256; else sha256sum; fi | cut -c1-64; }
original=$(hash < "$self")
package() {
    printf '#!/bin/bash\necho executed >> "$fixture/ran"\necho "%s"\n' "$1" > "$tmp/vault-approval/vault-approval"
    COPYFILE_DISABLE=1 tar -czf "$tmp/archive" -C "$tmp" vault-approval
    digest=$(hash < "$tmp/archive")
    export digest
}
update() {
    bash -p pkg/app/update.sh "$1" "${role:-machine}" "$self" "$original" "${version:-0.9.0}" "${revision:-$commit}" https://github.com/codythatsme/vault-approval
}
unchanged() {
    cmp "$self" "$tmp/before"
    [[ -z $(ls -A "$TMPDIR") && $(ls -A "$HOME/.local/bin") == vault-approval ]]
}
refused() {
    if update install > "$tmp/output" 2>&1; then cat "$tmp/output"; exit 1; fi
    unchanged
}

package "0.10.0 $commit"
if [[ -n ${1:-} ]]; then
    tag=v999999999.0.0 "$1" update --check > "$tmp/cli"
    grep -Fq "This computer    $("$1" --version)" "$tmp/cli"
fi
update check > "$tmp/output"
grep -q 'Mac host .*unavailable' "$tmp/output"
grep -q 'Update available' "$tmp/output"
live="ready 0.8.0 $commit" update check > "$tmp/output"
grep -q "Mac host .*ready 0.8.0 $commit" "$tmp/output"
version=0.10.0 update install | grep -q 'up to date'
version=0.11.0 refused
version=0.0.0 refused
version=0.10.0 revision=different refused
tag='v1.2.3-rc1' refused
tag='v1.2.3;exit 0' refused
fail=view refused
fail=verify refused
if grep -q download "$tmp/calls"; then exit 1; fi

fail=download refused
fail=signature refused
fail=swap refused
[[ ! -e "$tmp/ran" ]]
package "0.10.0 wrong-commit"
refused
package "0.10.0 $commit"
update install
[[ $("$self" --version) == "0.10.0 $commit" ]]
[[ -z $(ls -A "$TMPDIR") && $(ls -A "$HOME/.local/bin") == vault-approval ]]
# On release runners, exercise the packaged executable's own self-location and replacement.
if [[ -n ${1:-} && $("$1" --version) != "0.0.0 "* ]]; then
    cp "$1" "$self"
    package "999999999.0.0 $commit"
    tag=v999999999.0.0 "$self" update
    [[ $("$self" --version) == "999999999.0.0 $commit" ]]
fi
echo 'Update tests passed.'
