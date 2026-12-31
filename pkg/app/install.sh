#!/bin/bash
# Embedded after platform and provider functions. All paths are supplied by the binary.
# Settings arrive on descriptor 3. No other program inherits them on standard input.
set -euo pipefail
umask 077
: "${ROOT:?}" "${STATE:?}" "${UNIT:?}" "${CLIENT:?}" "${LOCK:?}" "${NUM:?}" "${OWNER:?}"
exec 3<&0 < /dev/null # so that nothing else in here can read the settings
cd /
LOG=$STATE/bloodpact.log
# When nobody reads the output any more, macOS's bash would keep each line it can't print and add it to the next "$(...)".
function echo { /bin/echo "$@"; }
# A lost terminal must never prevent recovery. Only status messages are best effort.
function report_recovery { /bin/echo "$@" 2>/dev/null || true; }
function quit { echo "$1"; exit 1; }
# Without this, bash forgets a Ctrl-C that comes just as the command it waits for ends well.
function heed { trap 'exit 130' INT TERM HUP; trap - PIPE; }
heed
platform_init
for target in "$ROOT" "$ROOT.new" "$STATE" "$UNIT"; do
    [[ ! -L "$target" ]] || quit "Refusing to follow a symlink at $target."
done
if [[ -e $ROOT.new ]]; then
    [[ -f $ROOT.new/installed && $(cat "$ROOT.new/installed") == "$OWNER" ]] ||
        quit "$ROOT.new belongs to something else."
    rm -rf "${ROOT:?}.new"
fi
if [[ -e $ROOT ]]; then
    [[ -f $ROOT/installed ]] || quit "$ROOT belongs to something else."
    by=$(cat "$ROOT/installed")
    [[ $by == "$OWNER" ]] || quit "Another account on this computer set this up. Run this as $(id -un "$by" 2>/dev/null || echo "number $by")."
fi

# A package manager owns its CLI throughout host setup, repair and uninstall.
function packaged {
    case "$SELF" in
        /usr/bin/bloodpact|*/Cellar/bloodpact/*/bin/bloodpact) return 0 ;;
    esac
    [[ $PLATFORM == macos && $SELF == /usr/local/bin/bloodpact ]] &&
        pkgutil --pkg-info org.local.bloodpact.cli >/dev/null 2>&1
}
function manages_client { [[ ! -e $ROOT/packaged ]]; }
function client_matches { ! manages_client || cmp -s "$ROOT/bloodpact" "$CLIENT"; }
if [[ -e $ROOT ]] && manages_client && [[ -L $CLIENT ]]; then quit "Refusing to replace the symlink at $CLIENT."; fi

# Whether the service comes to say what its files mean it should, within $1 seconds. That is "ready" once it is set up.
function is_well {
    local ends=$((SECONDS + $1))
    want=ready
    [[ -e "$STATE/passkeys.json" ]] || want=no_passkey
    [[ -e "$STATE/account.sealed" ]] || want=unpaired
    local build
    build=$("$ROOT/bloodpact" --version) || return 1
    until [[ "$(ask_status | head -1 | sed 's/ pending$//')" == "$want $build" ]]; do
        [[ $SECONDS -lt $ends ]] || return 1
        sleep .5
    done
}
# Whether it can also answer other computers. It reads those files only when it starts, so without this a file that was mended would not count.
function has_keys { [[ -e "$STATE/host.sealed" ]] && ! ask_status | grep -q "^Other computers"; }

# ---- what is here while a change is made, so that it can be put back
# Where the passkeys for an address go while another one is tried.
MOVED_KEYS=$STATE/passkeys.json.moved
# Copies are in the folder "before" until the change is done or undone. If it's there at the start, the last run was cut off.
# These are the files, and their names in it.
function each_file {
    "$1" "$ROOT/bloodpact" "$2/bloodpact"
    if manages_client; then "$1" "$CLIENT" "$2/client"; fi
    "$1" "$UNIT" "$2/unit"
    "$1" "$ROOT/config.json" "$2/config.json"
    "$1" "$ROOT/$HELPER" "$2/$HELPER"
}
# An empty copy stands for a file that wasn't there.
function keep { if [[ -e "$1" ]]; then cp -p "$1" "$2"; else : > "$2"; fi; }
# Moving needs no room, so it also works when the disk is full. A copy that is gone was put back already.
function put_back { if [[ -s "$2" ]]; then mv -f "$2" "$1"; elif [[ -e "$2" ]]; then rm -f "${1:?}"; fi; }
# What a run that was cut off had half made.
function clear_new { rm -rf "${ROOT:?}"/*.new; }
# The folder gets its name only once everything is in it.
function begin {
    mkdir "$ROOT/before.new"
    each_file keep "$ROOT/before.new"
    sync
    mv "$ROOT/before.new" "$ROOT/before"
}
# It loses its name first, because half a folder must not be taken for a whole one.
function forget { mv "$ROOT/before" "$ROOT/before.new"; clear_new; }
# Every step can be repeated, in case this is cut off too.
function restore {
    stop_service
    if [[ ! -s $ROOT/before/unit && -e $ROOT/before/unit ]]; then remove_unit; fi
    each_file put_back "$ROOT/before"
    # Do not overwrite a phone enrolled since an interrupted change.
    if [[ -e "$MOVED_KEYS" ]]; then sudo -u "$NAME" /bin/mv -n "$MOVED_KEYS" "$STATE/passkeys.json"; rm -f "${MOVED_KEYS:?}"; fi
    start_service
    forget
    if [[ ! -e "$UNIT" ]]; then report_recovery "Nothing was installed before, so nothing runs now."
    elif is_well 90; then report_recovery "Restored the service. Its status is $want."
    else report_recovery "Restored the files, but the service doesn't answer. Run bloodpact doctor."; fi
}
function undo {
    trap - EXIT; trap '' INT TERM HUP PIPE
    report_recovery "Installation failed. Restoring the previous files. This can take a minute."
    if [[ $PLATFORM == linux ]]; then report_recovery 'For service errors, run sudo journalctl -u bloodpact -n 20.'
    else report_recovery "Check the service log at $LOG."; fi
    restore
    exit 1
}

if [[ $1 == uninstall ]]; then
    [[ -e $ROOT ]] || quit "There's nothing to remove."
    if id -u "$NAME" >/dev/null 2>&1; then
        if [[ $PLATFORM == linux && ! -f $ROOT/service.uid && -f $ROOT/service.pending ]]; then service_user; fi
        [[ -f $ROOT/service.uid && $(id -u "$NAME") == "$(cat "$ROOT/service.uid")" ]] ||
            quit "The user $NAME isn't the one created by setup."
    fi
    stop_service || quit "Nothing was removed."
    joined=
    ! sudo -u "$NAME" grep -qs '"machines":\[{' "$STATE/machines.json" 2>/dev/null || joined=" Run bloodpact leave on each connected computer."
    remove_unit
    rm -rf "${STATE:?}"
    left=
    if [[ -f $ROOT/service.uid ]]; then remove_user; fi
    if manages_client && [[ -f $CLIENT && -f $ROOT/bloodpact ]] && client_matches; then rm -f "${CLIENT:?}"; fi
    mv "$ROOT" "$ROOT.new"
    rm -rf "${ROOT:?}.new"
    echo "Bloodpact host removed.$joined"
    [[ -z $left ]] || echo "Only its hidden user is left. Run these commands in Terminal on the Mac$left"
    exit 0
fi

# Something half made can also be left of a run that was cut off. It was never used.
clear_new
if [[ -e "$ROOT/before" ]]; then
    trap '' INT TERM HUP PIPE
    report_recovery "The last run was cut off. What was here before it is put back first. This can take a minute."
    restore
    report_recovery "If that run was to change a setting, do that again."
    heed
fi
[[ "$1" != mend ]] || exit 0
[[ $1 == install ]] || quit "Unknown installation action."
provider_preflight
if [[ $PLATFORM == macos ]]; then codesign --verify --strict "$SELF"; fi
if [[ ! -f $ROOT/installed ]]; then
    [[ ! -e $UNIT && ! -e $STATE ]] || quit "Something else uses $UNIT or $STATE."
    if ! packaged; then
        [[ ! -L $CLIENT ]] && { [[ ! -e $CLIENT ]] || cmp -s "$SELF" "$CLIENT"; } ||
            quit "Another program is already at $CLIENT."
    fi
    check_name
    (umask 022; mkdir -p "${ROOT%/*}" "${CLIENT%/*}")
    install -d -m 755 -o root -g "$ADMIN_GROUP" "$ROOT.new"
    echo "$OWNER" > "$ROOT.new/installed"
    if packaged; then touch "$ROOT.new/packaged"; fi
    mv "$ROOT.new" "$ROOT"
fi
service_user
if [[ ! -e $STATE ]]; then install -d -m 711 -o "$NAME" -g "$NAME" "$STATE"; fi
# Run every write beneath the service's own directory as the service user.
sudo -u "$NAME" /bin/sh -c 'umask 077; cd "$1" && mkdir -p tmp && chmod 700 tmp' sh "$STATE"
if [[ $PLATFORM == macos ]]; then
    sudo -u "$NAME" /bin/sh -c 'umask 077; touch "$1" && chmod 600 "$1"' sh "$LOG"
fi
prepare_provider
trap 'clear_new; clean_provider' EXIT
install -o root -g "$NAME" -m 750 "$SELF" "$ROOT/bloodpact.new"
[[ "$(openssl dgst -sha256 -r < "$ROOT/bloodpact.new" | cut -c 1-64)" == "$SUM" ]] || quit "$SELF was changed while setup ran, so it wasn't installed."
unmark "$ROOT/bloodpact.new"
install_provider
service_file > "$ROOT/unit.new"
# A default ACL on /opt can grant other users read access even after chmod 640.
# Create the files with explicit permissions before writing any private bytes.
function create_private_file { install -o root -g "$NAME" -m 640 /dev/null "$1"; }
create_private_file "$ROOT/config.json.new"
cat <&3 > "$ROOT/config.json.new"
if [[ ! -e "$ROOT/wrapping.key" ]]; then
    # Nothing can open what an old one has sealed. That is the provider credential, which is asked for again, and the host's own keys. The host
    # makes new ones, and other computers have to join again.
    for f in account host; do
        [[ ! -e "$STATE/$f.sealed" ]] || sudo -u "$NAME" /bin/mv -n "$STATE/$f.sealed" "$STATE/$f.sealed.before-$(date +%Y%m%d-%H%M%S)"
    done
    create_private_file "$ROOT/wrapping.key.new"
    openssl rand 32 > "$ROOT/wrapping.key.new"
    mv "$ROOT/wrapping.key.new" "$ROOT/wrapping.key"
fi
if [[ -e "$ROOT/config.json" ]]; then
    # The program has read the new settings itself. This is about the files that stay.
    said="$(sudo -u "$NAME" "$ROOT/bloodpact.new" host check 2>&1)" ||
        quit "The new version can't use a file that is here now ($said), so it wasn't installed, and the one that is here runs on. If the file is damaged: $DAMAGED"
    if cmp -s "$ROOT/$HELPER.new" "$ROOT/$HELPER" && cmp -s "$ROOT/bloodpact.new" "$ROOT/bloodpact" && client_matches &&
       cmp -s "$ROOT/config.json.new" "$ROOT/config.json" && cmp -s "$ROOT/unit.new" "$UNIT" && is_well 5 && has_keys; then
        echo "Installed already, and answers: $want"
        exit 0
    fi
fi

# The owner may have taken time to approve sudo while somebody asked for a login.
if [[ -x "$ROOT/bloodpact" ]] && is_loaded && [[ "$(ask_status | head -1)" == *" pending" ]]; then
    quit "An approval is pending. Finish it before restarting Bloodpact."
fi


# ---- commit the installation as one change, including recovery on Ctrl-C
begin
trap undo EXIT
stop_service
for f in config.json "$HELPER" bloodpact; do mv "$ROOT/$f.new" "$ROOT/$f"; done
# A passkey only works at the address it was made for. Without the file, the service says that a phone is missing.
[[ "$MOVED" != yes || ! -e "$STATE/passkeys.json" ]] || sudo -u "$NAME" /bin/mv -f "$STATE/passkeys.json" "$MOVED_KEYS"
if manages_client; then install -o root -g "$ADMIN_GROUP" -m 755 "$ROOT/bloodpact" "$CLIENT"; fi
install -o root -g "$ADMIN_GROUP" -m 644 "$ROOT/unit.new" "$UNIT"
rm -f "${ROOT:?}/unit.new"
start_service
is_well 20
trap - EXIT
rm -f "${MOVED_KEYS:?}"
forget
echo "Installed, and answers: $want"
