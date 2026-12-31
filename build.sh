#!/bin/bash
set -euo pipefail
if [[ $# == 1 && $1 == --help ]]; then
    cat <<'EOF'
./build.sh                Clean build/, build and test the app, then write build/bloodpact
./build.sh --unit         Run the fast unit tests
./build.sh --blood-only   Build test programs and run checks and Blood tests

Both partial modes accept blood test options, e.g. ./build.sh --unit -k approval

Use Git, curl, tar, OpenSSL, Python 3 and Node.js. On macOS install the Command
Line Tools. On Linux use Clang 16+, xz and TLS-enabled libcurl 7.80+.

Install the pinned Blood compiler locally if needed.
  mkdir -p .blood
  bash tools/toolchain.sh .blood/compiler
  export PATH="$PWD/.blood/compiler:$PATH"
EOF
    exit 0
fi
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
    echo "Run ./build.sh --help for build and test options." >&2
    exit 2
fi
mkdir -p build/untested build/logs
export BLOOD_TOOLCHAIN=0.0.28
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
