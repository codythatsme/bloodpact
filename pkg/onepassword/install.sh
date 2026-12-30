#!/bin/bash
# Embedded in the trusted installer. On Linux these are exact vendor releases. Before changing
# pins, verify op.sig over op using the key at https://www.1password.dev/cli/verify.
HELPER=provider
function clean_provider { if [[ -n ${OP_TMP:-} ]]; then rm -rf "${OP_TMP:?}"; fi; }
function prepare_provider {
    sudo -u "$NAME" /bin/sh -c 'umask 077; cd "$1" && mkdir -p provider && chmod 700 provider' sh "$STATE"
}

function op_signature {
    codesign --verify --strict -R='anchor apple generic and identifier "com.1password.op" and certificate leaf[subject.OU] = "2BUA8C4S2C"' "$1"
}

function provider_preflight {
    if [[ $PLATFORM == macos ]]; then
        while read -r -d : file; do
            if op_signature "$file" 2>/dev/null; then PROVIDER_FILE=$file; return; fi
        done <<< "$HELPERS:"
        quit "1Password's command line tool isn't signed by 1Password. Install the official CLI, then run setup again."
    fi

    OP_VERSION=v2.44.0
    case $(uname -m) in
        x86_64)
            OP_ARCH=amd64
            OP_HASH=4e23e0344b4631fbccac1fa70afa133289b341cb3565bbc80d228f66e709a050
            ZIP_HASH=1a4ee124f17d306bb280916be7cb51b0ff897944f776f2110d2d19b05b54824c ;;
        aarch64|arm64)
            OP_ARCH=arm64
            OP_HASH=da0193192e9d03084c20a904a14623ccb0e445af5c1d684472168dfb027d23c0
            ZIP_HASH=8f16080e2a947bdc41b50c1169eb02c1b8a2aacda5a326ffbc67cc3833182c4a ;;
        *) quit "The 1Password provider requires x86-64 or ARM64." ;;
    esac
    while read -r -d : file; do
        if [[ -f $file && $(sha256sum < "$file" | cut -c1-64) == "$OP_HASH" ]]; then PROVIDER_FILE=$file; return; fi
    done <<< "$HELPERS:"
    command -v curl >/dev/null && command -v unzip >/dev/null || quit "Install curl and unzip to fetch the verified 1Password CLI."
    echo "Downloading the 1Password CLI $OP_VERSION for the isolated service."
    OP_TMP=$(mktemp -d)
    trap clean_provider EXIT
    curl -q -fsSL --proto =https --connect-timeout 15 --max-time 120 -o "$OP_TMP/cli.zip" \
        "https://cache.agilebits.com/dist/1P/op2/pkg/$OP_VERSION/op_linux_${OP_ARCH}_$OP_VERSION.zip"
    [[ $(sha256sum < "$OP_TMP/cli.zip" | cut -c1-64) == "$ZIP_HASH" ]] || quit "1Password CLI archive verification failed."
    unzip -p "$OP_TMP/cli.zip" op > "$OP_TMP/op"
    PROVIDER_FILE=$OP_TMP/op
}

function install_provider {
    install -o root -g "$NAME" -m 750 "$PROVIDER_FILE" "$ROOT/$HELPER.new"
    if [[ $PLATFORM == macos ]]; then op_signature "$ROOT/$HELPER.new"
    else
        [[ $(sha256sum < "$ROOT/$HELPER.new" | cut -c1-64) == "$OP_HASH" ]] || quit "1Password CLI verification failed."
        clean_provider
    fi
    unmark "$ROOT/$HELPER.new"
}
