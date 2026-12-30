#!/bin/bash
# Exercise the real installer functions with no terminal, service manager or system paths.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
work=$(cd "$work" && pwd -P)
installer=$PWD/pkg/app/install.sh
fail() { echo "$1" >&2; cat "$work/errors" >&2; exit 1; }

run_installer() {
    ROOT="$work/service" STATE="$work/state" UNIT="$work/unit" CLIENT="$work/cli" \
        LOCK="$work/lock" OWNER=1000 NUM=1001 HELPER=provider PLATFORM="$1" \
        /bin/bash -p -c '
            platform_init() { :; }
            stop_service() { :; }
            remove_unit() { :; }
            start_service() { test ! -e "$STATE/blocked" && touch "$STATE/started"; }
            provider_preflight() {
                # Interrupt a transaction after replacing its executable.
                mkdir "$ROOT/before"
                mv "$ROOT/bloodpact" "$ROOT/before/bloodpact"
                printf "incomplete\n" > "$ROOT/bloodpact"
                trap undo EXIT
                exit 130
            }
            source "$0"
        ' "$installer" "$2" </dev/null >&- 2>"$work/errors"
}

for platform in linux macos; do
    mkdir "$work/service" "$work/state"
    printf '1000\n' > "$work/service/installed"
    printf 'working\n' > "$work/service/bloodpact"
    if run_installer "$platform" install; then fail "Interrupted install reported success"; fi
    [[ $(cat "$work/service/bloodpact") == working && -e "$work/state/started" ]] || fail "Service was not restored on $platform"
    [[ ! -e $work/service/before ]] || fail "Recovery did not complete on $platform"
    # A failed service start must leave the pending recovery for the next attempt.
    rm "$work/state/started"
    mkdir "$work/service/before"
    touch "$work/state/blocked"
    if run_installer "$platform" mend; then fail "Failed restart reported success"; fi
    [[ -d $work/service/before && ! -e $work/state/started ]] || fail "Lost recovery state on $platform"
    rm "$work/state/blocked"
    run_installer "$platform" mend
    [[ ! -e $work/service/before && -e $work/state/started ]] || fail "Retry did not complete on $platform"
    rm -rf "$work/service" "$work/state"
done
echo "Installer recovery tests passed."
