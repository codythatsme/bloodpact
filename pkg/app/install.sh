#!/bin/bash
# What `sudo vault-approval host setup`, `host go-back` and `host uninstall` do to the Mac. tools/embed.sh puts this file into the program, so
# there is nothing beside the program that someone could change or macOS could block. Nobody runs it by hand.
# The program gives it one word, mend, install, go-back or uninstall, and exactly this environment:
#   PATH, ROOT, STATE, PLIST, CLIENT   where everything is, from main.blood
#   LOCK     a folder that only root can open
#   NUM      the number of the service's user      OWNER   the number of the person who uses sudo
#   SELF     the program to install                SUM     its SHA-256 when setup began
#   OPS      where 1Password's program may be, with a : between
#   MOVED    yes if the address changes, which ends every passkey
#   DAMAGED  where it says what to do about a damaged file
# The new config.json comes on standard input.
set -euo pipefail
umask 077
: "${ROOT:?}" "${STATE:?}" "${PLIST:?}" "${CLIENT:?}" "${LOCK:?}" "${NUM:?}" "${OWNER:?}"
exec 3<&0 < /dev/null # so that nothing else in here can read the settings
cd /
NAME=_vaultapproval
LABEL=org.local.vault-approval
LOG=$STATE/vault-approval.log
# When nobody reads the output any more, macOS's bash would keep each line it can't print and add it to the next "$(...)".
function echo { /bin/echo "$@"; }
function quit { echo "$1"; exit 1; }
# Without this, bash forgets a Ctrl-C that comes just as the command it waits for ends well.
function heed { trap 'exit 130' INT TERM HUP; trap - PIPE; }
heed

# ---- the running service
function is_loaded { launchctl print "system/$LABEL" >/dev/null 2>&1; }
# launchctl can answer before the service has ended, and won't start another until then.
function stop_service {
    is_loaded || return 0
    launchctl bootout "system/$LABEL" 2>/dev/null || true
    for attempt in {1..150}; do is_loaded || return 0; sleep .2; done
    echo "The service won't stop."; return 1
}
# It can also refuse the first time, just after another has ended.
function start_service {
    [[ -e "$PLIST" ]] || return 0
    local said
    for attempt in {1..5}; do if said="$(launchctl bootstrap system "$PLIST" 2>&1 9<&-)"; then return 0; fi; sleep 1; done
    echo "The service won't start: $said"; return 1
}
# alarm: a service that never answers would keep the command waiting for six minutes.
function ask_status { { perl -e 'alarm 5; exec @ARGV' "$ROOT/vault-approval" status 2>&1 || true; } 2>/dev/null; }
# Whether the service comes to say what its files mean it should, within $1 seconds. That is "ready" once it is set up.
function is_well {
    local ends=$((SECONDS + $1))
    want=ready
    [[ -e "$STATE/passkeys.json" ]] || want=no_passkey
    [[ -e "$STATE/account.sealed" ]] || want=unpaired
    until [[ "$(ask_status | head -1)" == "$want" ]]; do
        [[ $SECONDS -lt $ends ]] || return 1
        sleep .5
    done
}
# Whether it can also answer other computers. It reads those files only when it starts, so without this a file that was mended would not count.
function has_keys { [[ -e "$STATE/host.sealed" ]] && ! ask_status | grep -q "^Other computers"; }
# An older version gets more time than a new one, because nothing else could take its place. launchd waits 15 seconds between tries.
LONG=90
function service_file { cat <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$ROOT/vault-approval</string>
    <string>host</string>
    <string>serve</string>
  </array>
  <key>UserName</key><string>$NAME</string>
  <key>GroupName</key><string>$NAME</string>
  <key>WorkingDirectory</key><string>$STATE</string>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardErrorPath</key><string>$LOG</string>
  <!-- Without the second one, macOS lets a service have 256 files open, and it takes up to 512 connections. -->
  <key>SoftResourceLimits</key><dict><key>Core</key><integer>0</integer><key>NumberOfFiles</key><integer>2048</integer></dict>
  <key>HardResourceLimits</key><dict><key>Core</key><integer>0</integer></dict>
</dict>
</plist>
END
}

# ---- the version before this one
# Where the passkeys for an address go while another one is tried.
MOVED_KEYS=$STATE/passkeys.json.moved
# Copies of it are in one of two folders. "previous" is what go-back returns to. "before" is what was here when a change began,
# and is only there until the change is done or undone. If it's there at the start, the last run was cut off.
# These are the files that belong to a version, and their names in such a folder.
function each_file {
    "$1" "$ROOT/vault-approval" "$2/vault-approval"
    "$1" "$CLIENT" "$2/client"
    "$1" "$PLIST" "$2/daemon.plist"
}
# What an update also replaces, but go-back doesn't.
function each_setting {
    "$1" "$ROOT/config.json" "$2/config.json"
    "$1" "$ROOT/op" "$2/op"
}
# An empty copy stands for a file that wasn't there.
function keep { if [[ -e "$1" ]]; then cp -p "$1" "$2"; else : > "$2"; fi; }
# Moving needs no room, so it also works when the disk is full. A copy that is gone was put back already.
function put_back { if [[ -s "$2" ]]; then mv -f "$2" "$1"; elif [[ -e "$2" ]]; then rm -f "${1:?}"; fi; }
# What a run that was cut off had half made, and what isn't kept of an earlier version, because the settings may have a key in them.
function clear_new { rm -rf "${ROOT:?}"/*.new "${ROOT:?}"/previous/{config.json,op}; }
# The folder gets its name only once everything is in it.
function begin {
    mkdir "$ROOT/before.new"
    each_file keep "$ROOT/before.new"
    each_setting keep "$ROOT/before.new"
    sync
    mv "$ROOT/before.new" "$ROOT/before"
}
# It loses its name first, because half a folder must not be taken for a whole one.
function forget { mv "$ROOT/before" "$ROOT/before.new"; clear_new; }
# Every step can be repeated, in case this is cut off too.
function restore {
    stop_service
    each_file put_back "$ROOT/before"
    each_setting put_back "$ROOT/before"
    # Never over newer ones: somebody may have shut out a lost phone since a run that was cut off.
    if [[ -e "$MOVED_KEYS" ]]; then sudo -u "$NAME" /bin/mv -n "$MOVED_KEYS" "$STATE/passkeys.json"; rm -f "${MOVED_KEYS:?}"; fi
    start_service
    forget
    if [[ ! -e "$PLIST" ]]; then echo "Nothing was installed before, so nothing runs now."
    elif is_well $LONG; then echo "What was here before is back, and answers: $want"
    else echo "What was here before is back in place but doesn't answer. $LOG may say why."; fi
}
# Whatever goes wrong during a change ends here. PIPE is ignored so that launchctl isn't ended by it when nobody reads the output.
function undo {
    trap - EXIT; trap '' INT TERM HUP PIPE; set +e
    echo "That didn't work, so what was here before is put back. This can take a minute. The last lines of the log:"
    [[ ! -f "$LOG" ]] || tail -3 "$LOG" | sed 's/^/    /'
    restore
    exit 1
}

# Two at once would take each other's files for something half made. The lock ends with this script, however that ends. Any program that
# could open the folder could also hold the lock, and so prevent an update for good.
exec 9< "$LOCK"
perl -e 'open(F, "<&=9") && flock(F, 6) or exit 1' || quit "Vault Approval is being set up or removed in another window. Wait until that has ended, then run this again."

if [[ -e "$ROOT" ]]; then
    [[ -f "$ROOT/installed" ]] || quit "$ROOT belongs to something else."
    by=$(cat "$ROOT/installed")
    [[ "$by" == "$OWNER" ]] || quit "Another account on this Mac set this up: $(id -un "$by" 2>/dev/null || echo "number $by"). Run this from there."
fi

if [[ "$1" == uninstall ]]; then
    [[ -e "$ROOT" || -e "$ROOT.new" ]] || quit "There's nothing to remove."
    # Every step can be repeated, in case this is cut off. Then the user may be gone already.
    ! id -u "$NAME" >/dev/null 2>&1 || [[ "$(id -u "$NAME")" == "$NUM" && "$(id -g "$NAME")" == "$NUM" ]] || quit "The user $NAME isn't the one that was made for this."
    stop_service || quit "Nothing was removed."
    joined=
    ! grep -qs '"machines":\[{' "$STATE/machines.json" || joined=" On each computer that had joined it, run: vault-approval leave"
    rm -f "${PLIST:?}"
    rm -rf "${STATE:?}"
    left=
    for record in "/Users/$NAME" "/Groups/$NAME"; do
        dscl . -read "$record" >/dev/null 2>&1 || continue
        dscl . -delete "$record" || left+=$'\n'"  sudo dscl . -delete $record"
    done
    rm -f "${CLIENT:?}"
    # It loses its name first, because without its marker, half a folder would be taken for something else.
    rm -rf "${ROOT:?}.new"
    [[ ! -e "$ROOT" ]] || mv "$ROOT" "$ROOT.new"
    rm -rf "${ROOT:?}.new"
    echo "Vault Approval removed.$joined"
    [[ -z "$left" ]] || echo "Only its hidden user is left. macOS often doesn't let anyone remove a user over SSH. In Terminal on the Mac itself, run:$left"
    exit 0
fi

# Something half made can also be left of a run that was cut off. It was never used.
clear_new
if [[ -e "$ROOT/before" ]]; then
    trap '' INT TERM HUP PIPE
    echo "The last run was cut off. What was here before it is put back first. This can take a minute."
    restore || true
    echo "If that run was to change a setting, do that again."
    heed
    [[ "$1" != go-back ]] || quit "To go back further, use go-back again."
fi
[[ "$1" != mend ]] || exit 0

if [[ "$1" == go-back ]]; then
    [[ -e "$ROOT/previous" ]] || quit "There's no earlier version to go back to."
    echo "Going back. This can take a minute."
    trap clear_new EXIT
    cp -Rp "$ROOT/previous" "$ROOT/next.new" # while the service still runs, in case the disk is full
    begin
    trap undo EXIT
    stop_service
    each_file put_back "$ROOT/next.new"
    start_service
    is_well $LONG
    trap - EXIT
    forget
    echo "The version from before the last update is back, and answers: $want"
    exit 0
fi

# ---- what an update needs, all of it before anything changes
function verify_op_signature {
    codesign --verify --strict -R='anchor apple generic and identifier "com.1password.op" and certificate leaf[subject.OU] = "2BUA8C4S2C"' "$1"
}
OP=
while read -r -d : f; do if verify_op_signature "$f" 2>/dev/null; then OP=$f; break; fi; done <<< "$OPS:"
[[ -n "$OP" ]] || quit "1Password's command line tool isn't signed by 1Password (${OPS//:/, }), so nothing was installed."
codesign --verify --strict "$SELF"
# A Mac that had joined a host has it there already, put there by hand.
[[ ! -e "$CLIENT" || -f "$ROOT/installed" ]] || cmp -s "$SELF" "$CLIENT" ||
    quit "$CLIENT is there already, and it isn't this version of Vault Approval. If it is an older one, from when this Mac had joined a host, remove it and run this again: sudo rm $CLIENT"
if [[ ! -f "$ROOT/installed" ]]; then
    [[ ! -e "$PLIST" && ! -e "$STATE" ]] || quit "Something is left of an earlier installation: $PLIST or $STATE"
    if dscl . -list /Users UniqueID | awk -v n=$NUM -v u=$NAME '$2==n || $1==u {f=1} END{exit !f}' ||
       dscl . -list /Groups PrimaryGroupID | awk -v n=$NUM -v u=$NAME '$2==n || $1==u {f=1} END{exit !f}'; then
        quit "The user $NAME or its number $NUM is in use already. If an earlier Vault Approval left it here, remove it in Terminal on the Mac itself, and run this again:
  sudo dscl . -delete /Users/$NAME
  sudo dscl . -delete /Groups/$NAME"
    fi
    # A new Mac has no /usr/local/bin. Other programs use these folders too, so everyone may look into them.
    (umask 022; mkdir -p "${ROOT%/*}" "${CLIENT%/*}")
    # It gets its name only once it says whose it is. Without that, it would be taken for something else.
    rm -rf "${ROOT:?}.new"
    install -d -m 755 -o root -g wheel "$ROOT.new"
    echo "$OWNER" > "$ROOT.new/installed"
    mv "$ROOT.new" "$ROOT"
fi
# The next step makes this folder. Until then the user may be half made, and all of this can be repeated.
if [[ ! -e "$STATE" ]]; then
    dscl . -create "/Groups/$NAME"
    dscl . -create "/Groups/$NAME" PrimaryGroupID "$NUM"
    dscl . -create "/Groups/$NAME" Password '*'
    dscl . -create "/Users/$NAME"
    dscl . -create "/Users/$NAME" UniqueID "$NUM"
    dscl . -create "/Users/$NAME" PrimaryGroupID "$NUM"
    dscl . -create "/Users/$NAME" RealName "Vault Approval"
    dscl . -create "/Users/$NAME" UserShell /usr/bin/false
    dscl . -create "/Users/$NAME" NFSHomeDirectory "$STATE"
    dscl . -create "/Users/$NAME" Password '*'
    dscl . -create "/Users/$NAME" IsHidden 1
fi
[[ "$(id -u "$NAME")" == "$NUM" && "$(id -g "$NAME")" == "$NUM" ]] || quit "The user $NAME doesn't have the number $NUM."
install -d -m 711 -o "$NAME" -g "$NAME" "$STATE"
# The service's own user makes what is in there. Root would follow a link that somebody who broke into the service had left.
sudo -u "$NAME" /bin/sh -c 'umask 077; cd "$1"; mkdir -p op tmp; touch "$2"; chmod 700 op tmp; chmod 600 "$2"' sh "$STATE" "$LOG"

# ---- the new version, beside the old one, which still runs
trap clear_new EXIT
# macOS marks what a browser downloaded, and won't start a service that has the mark. The signature is checked first.
function unmark { xattr -d com.apple.quarantine "$1" 2>/dev/null || true; }
install -o root -g "$NAME" -m 750 "$SELF" "$ROOT/vault-approval.new"
[[ "$(openssl dgst -sha256 -r < "$ROOT/vault-approval.new" | cut -c 1-64)" == "$SUM" ]] || quit "$SELF was changed while setup ran, so it wasn't installed."
unmark "$ROOT/vault-approval.new"
install -o root -g "$NAME" -m 750 "$OP" "$ROOT/op.new"
verify_op_signature "$ROOT/op.new"
unmark "$ROOT/op.new"
# An old download would bring back what was mended since.
function version_of { "$1" --version 2>/dev/null | tr -dc '0-9.' || true; }
if [[ -e "$ROOT/vault-approval" ]]; then
    ours=$(version_of "$ROOT/vault-approval") theirs=$(version_of "$ROOT/vault-approval.new")
    [[ "$ours" == "$theirs" || "$(printf '%s\n' "$ours" "$theirs" | sort -t . -k 1,1n -k 2,2n -k 3,3n | tail -1)" == "$theirs" ]] ||
        quit "This Mac has version $ours, and $SELF is the older $theirs, so it wasn't installed. To return to the version before the last update: sudo vault-approval host go-back"
fi
service_file > "$ROOT/daemon.plist.new"
function for_service { chown root:"$NAME" "$1"; chmod 640 "$1"; }
cat <&3 > "$ROOT/config.json.new"
for_service "$ROOT/config.json.new"
if [[ ! -e "$ROOT/wrapping.key" ]]; then
    # Nothing can open what an old one has sealed. That is the 1Password token, which is asked for again, and the host's own keys. The host
    # makes new ones, and other computers have to join again.
    for f in account host; do
        [[ ! -e "$STATE/$f.sealed" ]] || sudo -u "$NAME" /bin/mv -n "$STATE/$f.sealed" "$STATE/$f.sealed.before-$(date +%Y%m%d-%H%M%S)"
    done
    openssl rand 32 > "$ROOT/wrapping.key.new"
    for_service "$ROOT/wrapping.key.new"
    mv "$ROOT/wrapping.key.new" "$ROOT/wrapping.key"
fi
if [[ -e "$ROOT/config.json" ]]; then
    # The program has read the new settings itself. This is about the files that stay.
    said="$(sudo -u "$NAME" "$ROOT/vault-approval.new" host check 2>&1)" ||
        quit "The new version can't use a file that is here now ($said), so it wasn't installed, and the one that is here runs on. If the file is damaged: $DAMAGED"
    if cmp -s "$ROOT/op.new" "$ROOT/op" && cmp -s "$ROOT/vault-approval.new" "$ROOT/vault-approval" && cmp -s "$ROOT/vault-approval" "$CLIENT" &&
       cmp -s "$ROOT/config.json.new" "$ROOT/config.json" && cmp -s "$ROOT/daemon.plist.new" "$PLIST" && is_well 5 && has_keys; then
        echo "Installed already, and answers: $want"
        exit 0
    fi
fi

# ---- the change itself. Whatever goes wrong from here on, Ctrl-C included, the old version is put back
begin
trap undo EXIT
stop_service
for f in config.json op vault-approval; do mv "$ROOT/$f.new" "$ROOT/$f"; done
# A passkey only works at the address it was made for. Without the file, the service says that a phone is missing.
[[ "$MOVED" != yes || ! -e "$STATE/passkeys.json" ]] || sudo -u "$NAME" /bin/mv -f "$STATE/passkeys.json" "$MOVED_KEYS"
install -o root -g wheel -m 755 "$ROOT/vault-approval" "$CLIENT"
install -o root -g wheel -m 644 "$ROOT/daemon.plist.new" "$PLIST"
rm -f "${ROOT:?}/daemon.plist.new"
start_service
is_well 20
trap - EXIT
rm -f "${MOVED_KEYS:?}"
if [[ ! -s "$ROOT/before/daemon.plist" || "$(version_of "$ROOT/vault-approval")" == "$(version_of "$ROOT/before/vault-approval")" ]]; then
    # The first version, or the same one again, with other settings or built again. It doesn't push out the one before it.
    forget
else
    # Also here, half a folder must not be taken for a whole one.
    [[ ! -e "$ROOT/previous" ]] || mv "$ROOT/previous" "$ROOT/previous.new"
    mv "$ROOT/before" "$ROOT/previous"
    clear_new
fi
echo "Installed, and answers: $want"
