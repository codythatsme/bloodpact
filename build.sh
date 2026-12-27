#!/bin/bash
# Checks, builds, signs and tests everything. Only a program that passed all of it ends up as build/vault-approval, and installs itself.
# build/vault-approval-linux-x64 is the same program for other computers. Its own tests need a Linux computer: see tests/machines.mjs.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
# Only the full build can promote a program for installation.
if [[ $# == 0 ]]; then
    mode=all
    rm -rf build
elif [[ $1 == --unit || $1 == --blood-only ]]; then
    mode=$1
    shift
else
    echo "Usage: ./build.sh [--unit|--blood-only [blood test options]]" >&2
    exit 2
fi
mkdir -p build/untested build/logs
export BLOOD_TOOLCHAIN=0.0.22 # nothing newer or older: see docs/design.md
blood=~/.blood/bin/blood
# With -w, Blood cannot tell whether the vendored C uses the build clock.
# Fix that clock so every test package can reuse the same native objects.
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-0}

test_blood() {
    # Some tests read fixtures or run programs. Reuse compiled code but always execute the tests.
    LIVE_CERTIFICATES=0 BLOOD_NO_VERDICT_CACHE=1 "$blood" test --timeout 60 "$@"
}

sh pkg/vendor.sh check
$blood pkg fetch # the others never download anything themselves
if [[ $mode == --unit ]]; then
    test_blood pkg/core pkg/p256 pkg/sodium tests/guard "$@"
    exit 0
fi

cp pkg/core/build_info.blood build/defaults
trap 'kill $(jobs -p) 2>/dev/null || true; mv build/defaults pkg/core/build_info.blood' EXIT
bash tools/stamp.sh
sh tools/embed.sh
bash tests/update.sh
$blood run guard.main
$blood check
$blood lint

# The real program, and the same one with settings that a test can change. Nobody is meant to install the second.
$blood build app.main -o build/untested/vault-approval
$blood build trial.main -o build/untested/trial
$blood build fetch.main -o build/untested/fetch # the network tests run this as a child
if [[ $mode == all ]]; then
    codesign --force --sign - --options runtime build/untested/vault-approval
    codesign --verify --strict build/untested/vault-approval
    if tools/linux.sh fetch; then
        tools/linux.sh app.main build/untested/vault-approval-linux-x64
    else
        echo "Skipped the program for Linux, because zig isn't here and couldn't be fetched."
    fi
fi

export REAL=build/untested/vault-approval TRIAL=build/untested/trial FETCH=build/untested/fetch
test_blood "$@"
if [[ $mode == --blood-only ]]; then exit 0; fi

# They share nothing but the processor, so they run at the same time. What each one says is shown in one piece. Nothing is built here
# any more: a compiler would slow them down, and two builds at once can end each other.
tests=(machines integration setup)
echo "Now ${tests[*]}, all at the same time. That takes about 3 minutes."
running=()
for t in "${tests[@]}"; do
    node "tests/$t.mjs" > "build/logs/$t" 2>&1 &
    running+=($!)
done
failed=
for i in "${!tests[@]}"; do
    wait "${running[$i]}" || failed+=" ${tests[$i]}"
    cat "build/logs/${tests[$i]}"
done
if [[ -n $failed ]]; then echo "These failed:$failed. There is nothing to install."; exit 1; fi

mv build/untested/vault-approval* build/
echo "Built, signed and tested. To install it: sudo ./build/vault-approval host setup"
[[ ! -e build/vault-approval-linux-x64 ]] || echo "Built for Linux: build/vault-approval-linux-x64"
