#!/bin/sh
# The C libraries and published test vectors, copied in unmodified from these exact versions.
#   sh pkg/vendor.sh          download, check and copy them again
#   sh pkg/vendor.sh check    only check that the copies here are still those files
# To update: change a version and its hash, run this, then `blood test`, then put the new COPIES hash here.
set -eu
export LC_ALL=C
cd "$(dirname "$0")"
SODIUM=1.0.22 # minisign key RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3
SODIUM_SHA=adbdd8f16149e81ac6078a03aca6fc03b592b89ef7b5ed83841c086191be3349
HACL=f557259007db9933442dde10aa995c1b00bd3446
HACL_SHA=194ea0fe7e79b2a3f385712f9e47258a4a138a3633358a689ce0a52937efd4f4
WYCHEPROOF=cb2308fa39a7451e03405ef4796d62dc9924d82d
WYCHEPROOF_SHA=3ed3b67610083bc895eec0468fbf1cebfa12e7a2aa7607f0921187c30ebf8261
COPIES=9a5a14e05ae3971d6ee330feab867d106e4c7c31f97e2afd5ec748a14e3a3125

if command -v sha256sum >/dev/null; then sha=sha256sum; else sha="shasum -a 256"; fi
copies() { find sodium/vendor p256/vendor sodium/vectors p256/vectors -type f ! -name .DS_Store | sort | tr '\n' '\0' | xargs -0 $sha | $sha | cut -d' ' -f1; }
check() {
    [ "$(copies)" = "$COPIES" ] || { echo "The files in vendor/ or vectors/ aren't the pinned ones: $(copies)" >&2; exit 1; }
}
if [ "${1:-}" = check ]; then check; exit 0; fi

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
get() { # NAME SHA URL
    curl -fsSL --proto =https -o "$tmp/$1.tar.gz" "$3"
    echo "$2  $tmp/$1.tar.gz" | $sha -c - >/dev/null || { echo "$1: the download has the wrong hash" >&2; exit 1; }
    mkdir "$tmp/$1"; tar -xzf "$tmp/$1.tar.gz" -C "$tmp/$1" --strip-components 1
}
get sodium "$SODIUM_SHA" "https://download.libsodium.org/libsodium/releases/libsodium-$SODIUM.tar.gz"
get hacl "$HACL_SHA" "https://codeload.github.com/hacl-star/hacl-star/tar.gz/$HACL"
get wycheproof "$WYCHEPROOF_SHA" "https://codeload.github.com/C2SP/wycheproof/tar.gz/$WYCHEPROOF"

# libsodium: every .c and .h, but not its assembly, which Blood can't build.
to=$PWD/sodium/vendor/libsodium; rm -rf "$to"; mkdir -p "$to"
(cd "$tmp/sodium/src/libsodium" && find . \( -name '*.c' -o -name '*.h' \) -print | cpio -pdm --quiet "$to")
cp "$tmp/sodium/LICENSE" "$to/"; cp "$tmp/sodium/builds/msvc/version.h" "$to/include/sodium/"

# HACL*: P-256, the SHA-2 file it calls, and the headers those two need.
from=$tmp/hacl/dist/gcc-compatible; karamel=$tmp/hacl/dist/karamel
to=$PWD/p256/vendor/hacl; rm -rf "$to"; mkdir -p "$to/internal" "$to/karamel"
for f in Hacl_P256.c Hacl_P256.h Hacl_Hash_SHA2.c Hacl_Hash_SHA2.h Hacl_Krmllib.h Hacl_Streaming_Types.h lib_intrinsics.h \
    Hacl_IntTypes_Intrinsics.h Hacl_IntTypes_Intrinsics_128.h internal/Hacl_P256.h internal/Hacl_P256_PrecompTable.h \
    internal/Hacl_Hash_SHA2.h internal/Hacl_Krmllib.h internal/Hacl_Bignum_Base.h internal/Hacl_Streaming_Types.h; do
    cp "$from/$f" "$to/$f"
done
cp "$tmp/hacl/LICENSE" "$to/"; cp -R "$karamel/include" "$to/karamel/include"
mkdir "$to/karamel/minimal"; cp "$karamel"/krmllib/dist/minimal/*.h "$to/karamel/minimal/"

for f in chacha20_poly1305 ed25519; do cp "$tmp/wycheproof/testvectors_v1/${f}_test.json" sodium/vectors/; done
cp "$tmp/wycheproof/testvectors_v1/ecdsa_secp256r1_sha256_test.json" p256/vectors/

# Blood takes no wildcards, so sodium's manifest lists every file.
(cd sodium && find vendor/libsodium -name '*.c' | sort | sed 's/.*/                "&"/') > "$tmp/list"
awk -v list="$tmp/list" '
    /^            c_sources: \[/ { print; while ((getline line < list) > 0) print line; inside = 1; next }
    /^            \]/ { inside = 0 }
    !inside' sodium/package.blood > "$tmp/package.blood"
mv "$tmp/package.blood" sodium/package.blood
echo "Copied. Hash of the copies: $(copies)"
check
