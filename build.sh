#!/bin/bash
# Build and test this machine's target. Only a complete run promotes build/bloodpact.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
source tools/targets.sh
target=$(bloodpact_target "$(uname -sm)")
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
export BLOOD_TOOLCHAIN=0.0.22
export BLOOD=${BLOOD:-$(command -v blood || echo "$HOME/.blood/bin/blood")}
[[ $("$BLOOD" --version) == "blood $BLOOD_TOOLCHAIN "* ]] || { echo "Blood $BLOOD_TOOLCHAIN is required." >&2; exit 1; }
# Compiler defaults for Linux can require AVX2 or ARMv8.2. Build for the baseline CPU.
if [[ $target == linux-* ]]; then export BLOOD_CPU=generic; fi
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-0}

test_blood() {
    LIVE_CERTIFICATES=0 BLOOD_NO_VERDICT_CACHE=1 "$BLOOD" test --timeout 60 "$@"
}

sh pkg/vendor.sh check
"$BLOOD" pkg fetch
if [[ $mode == --unit ]]; then
    test_blood pkg/core pkg/provider pkg/onepassword pkg/p256 pkg/sodium tests/guard "$@"
    exit 0
fi

cp pkg/core/build_info.blood build/defaults
trap 'kill $(jobs -p) 2>/dev/null || true; mv build/defaults pkg/core/build_info.blood' EXIT
bash tools/stamp.sh
sh tools/embed.sh
bash tests/update.sh
bash tests/recovery.sh
"$BLOOD" run guard.main
"$BLOOD" check
"$BLOOD" lint

export REAL=build/untested/bloodpact TRIAL=build/untested/trial FETCH=build/untested/fetch
if [[ $mode == all && $target == linux-* ]]; then
    tools/linux.sh "$target" app.main "$REAL"
    tools/linux.sh "$target" trial.main "$TRIAL"
else
    "$BLOOD" build app.main -o "$REAL"
    "$BLOOD" build trial.main -o "$TRIAL"
fi
"$BLOOD" build fetch.main -o "$FETCH"
if [[ $mode == all && $target == macos-arm64 ]]; then
    codesign --force --sign - --options runtime,library "$REAL"
    codesign --verify --strict "$REAL"
fi
test_blood "$@"
if [[ $mode == --blood-only ]]; then exit 0; fi

bash tests/update.sh "$REAL"
"$REAL" skill | cmp - skill/bloodpact-secrets/SKILL.md
tests=(machines integration)
if [[ $target == macos-arm64 ]]; then tests+=(setup); fi
echo "Running ${tests[*]} on $target"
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
[[ -z $failed ]] || { echo "Failed:$failed. Nothing was promoted."; exit 1; }
mv "$REAL" build/bloodpact
echo "Built and tested $target. Host setup: sudo ./build/bloodpact host setup"
