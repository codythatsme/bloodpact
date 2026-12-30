#!/bin/sh
# Puts the instructions for agents and the installation scripts into the program. build.sh runs this first. A test in pkg/app fails if they differ.
set -eu
cd "$(dirname "$0")/.."
embed() { # NAME FROM TO
    { printf '/// Written by tools/embed.sh. Change %s, not this.\nnamespace app\n\npriv const %s: str = r###"' "$2" "$1"; cat "$2"; printf '"###\n'; } > "$3"
}
embed SKILL skill/bloodpact-secrets/SKILL.md pkg/app/skill_text.blood
embed PLATFORM_INSTALL pkg/app/platform.sh pkg/app/platform_text.blood
embed PROVIDER_INSTALL pkg/onepassword/install.sh pkg/app/provider_text.blood
embed INSTALL pkg/app/install.sh pkg/app/install_text.blood
embed TARGETS tools/targets.sh pkg/app/target_text.blood
embed UPDATE pkg/app/update.sh pkg/app/update_text.blood
