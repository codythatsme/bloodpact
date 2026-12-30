#!/bin/bash
# No network, account, system install or sudo. Optionally exercise the compiled CLI too.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/test user" PATH="$tmp/bin:$PATH" TMPDIR="$tmp/work"
mkdir -p "$HOME/.local/bin" "$tmp/bin" "$tmp/bloodpact" "$TMPDIR"
self=$HOME/.local/bin/bloodpact
export fixture=$tmp tag=v0.10.0 commit=0123456789012345678901234567890123456789
source tools/targets.sh
platform=$(bloodpact_target "$(uname -sm)")
export asset=bloodpact-$platform.tar.gz
[[ $(bloodpact_target "Linux aarch64") == linux-arm64 ]]
[[ $(bloodpact_target "Linux x86_64") == linux-x64 ]]
[[ $(bloodpact_target "Darwin arm64") == macos-arm64 ]]
if bloodpact_target "Linux i686" 2>/dev/null; then exit 1; fi
cat > "$tmp/bin/gh" <<'MOCK'
#!/bin/bash
set -eu
[[ $GH_REPO == github.com/codythatsme/bloodpact && $1 == release ]] || exit 1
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
    printf '#!/bin/bash\necho executed >> "$fixture/ran"\necho "%s"\n' "$1" > "$tmp/bloodpact/bloodpact"
    COPYFILE_DISABLE=1 tar -czf "$tmp/archive" -C "$tmp" bloodpact
    digest=$(hash < "$tmp/archive")
    export digest
}
update() {
    bash -p -c "$(cat tools/targets.sh pkg/app/update.sh)" bloodpact "$1" "${role:-machine}" "$self" "$original" "${version:-0.9.0}" "${revision:-$commit}" https://github.com/codythatsme/bloodpact
}
unchanged() {
    cmp "$self" "$tmp/before"
    [[ -z $(ls -A "$TMPDIR") && $(ls -A "$HOME/.local/bin") == bloodpact ]]
}
refused() {
    if update install > "$tmp/output" 2>&1; then cat "$tmp/output"; exit 1; fi
    unchanged
}

package "0.10.0 $commit"
for path in /usr/bin/bloodpact /opt/homebrew/Cellar/bloodpact/0.9.0/bin/bloodpact; do
    if self=$path update install > "$tmp/output" 2>&1; then exit 1; fi
    grep -q 'package manager' "$tmp/output"
    [[ ! -f $tmp/calls ]]
done
if [[ -n ${1:-} ]]; then
    tag=v999999999.0.0 "$1" update --check > "$tmp/cli"
    grep -Fq "This computer    $("$1" --version)" "$tmp/cli"
fi
update check > "$tmp/output"
grep -q 'Host .*unavailable' "$tmp/output"
grep -q 'Update available' "$tmp/output"
live="ready 0.8.0 $commit" update check > "$tmp/output"
grep -q "Host .*ready 0.8.0 $commit" "$tmp/output"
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
[[ -z $(ls -A "$TMPDIR") && $(ls -A "$HOME/.local/bin") == bloodpact ]]
# On release runners, exercise the packaged executable's own self-location and replacement.
if [[ -n ${1:-} && $("$1" --version) != "0.0.0 "* ]]; then
    cp "$1" "$self"
    package "999999999.0.0 $commit"
    tag=v999999999.0.0 "$self" update
    [[ $("$self" --version) == "999999999.0.0 $commit" ]]
fi
echo 'Update tests passed.'
