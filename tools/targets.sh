#!/bin/bash
# Shared by native builds, packaging and the embedded updater. No network or compiler required.
bloodpact_target() {
    case "$1" in
        'Darwin arm64') echo macos-arm64 ;;
        'Linux x86_64') echo linux-x64 ;;
        'Linux aarch64'|'Linux arm64') echo linux-arm64 ;;
        *) echo "Unsupported system $1. Bloodpact supports Apple silicon and Linux x86-64 or ARM64." >&2; return 1 ;;
    esac
}

bloodpact_runner() {
    case "$1" in
        macos-arm64) echo macos-15 ;;
        linux-x64) echo ubuntu-24.04 ;;
        linux-arm64) echo ubuntu-24.04-arm ;;
        *) return 1 ;;
    esac
}

bloodpact_targets() { echo 'macos-arm64 linux-x64 linux-arm64'; }
