#!/bin/bash
# Functions prepended to the installer by the build. All paths come from the selected platform.
function platform_init {
    if [[ $PLATFORM == linux ]]; then
        NAME=bloodpact LABEL=bloodpact.service ADMIN_GROUP=root
        [[ -d /run/systemd/system ]] || quit "Hosting on Linux requires systemd. Clients can join without it."
        for tool in systemctl flock useradd userdel groupdel getent sudo openssl timeout sha256sum; do
            command -v "$tool" >/dev/null || quit "Host setup requires $tool."
        done
        install -d -o root -g root -m 700 "$LOCK"
        exec 9< "$LOCK"
        flock -n 9 || quit "Bloodpact is being set up or removed in another window."
    else
        NAME=_bloodpact LABEL=org.local.bloodpact ADMIN_GROUP=wheel
        exec 9< "$LOCK"
        perl -e 'open(F, "<&=9") && flock(F, 6) or exit 1' || quit "Bloodpact is being set up or removed in another window."
    fi
}

function is_loaded {
    if [[ $PLATFORM == linux ]]; then systemctl is-active --quiet "$LABEL"; else mac_loaded; fi
}
function stop_service {
    if [[ $PLATFORM == linux ]]; then
        if [[ -e $UNIT ]] || is_loaded; then systemctl stop "$LABEL"; fi
    else mac_stop; fi
}
function start_service {
    if [[ $PLATFORM == linux ]]; then
        systemctl daemon-reload
        if [[ -e $UNIT ]]; then
            systemctl enable "$LABEL"
            systemctl reset-failed "$LABEL" 2>/dev/null || true
            systemctl start "$LABEL"
        fi
    else mac_start; fi
}
function remove_unit {
    if [[ $PLATFORM == linux && -e $UNIT ]]; then systemctl disable "$LABEL"; fi
    rm -f "${UNIT:?}"
    if [[ $PLATFORM == linux ]]; then systemctl daemon-reload; fi
}
function ask_status {
    if [[ $PLATFORM == linux ]]; then
        timeout 5 "$ROOT/bloodpact" status --build 2>&1 || true
    else
        { perl -e 'alarm 5; exec @ARGV' "$ROOT/bloodpact" status --build 2>&1 || true; } 2>/dev/null
    fi
}

function service_file {
    if [[ $PLATFORM == macos ]]; then mac_unit; return; fi
    cat <<END
[Unit]
Description=Bloodpact approval service
After=network.target
StartLimitIntervalSec=60
StartLimitBurst=10

[Service]
Type=simple
User=$NAME
Group=$NAME
WorkingDirectory=$STATE
ExecStart=$ROOT/bloodpact host serve
Restart=always
RestartSec=3
UMask=0077
LimitCORE=0
LimitNOFILE=2048
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ReadWritePaths=$STATE
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
LockPersonality=yes
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK

[Install]
WantedBy=multi-user.target
END
}

function check_name {
    if [[ $PLATFORM == linux ]]; then
        if getent passwd "$NAME" >/dev/null || getent group "$NAME" >/dev/null; then quit "The user or group $NAME is in use already."; fi
        if systemctl cat "$LABEL" >/dev/null 2>&1; then quit "The service $LABEL is in use already."; fi
    else
        if dscl . -read "/Users/$NAME" >/dev/null 2>&1 || dscl . -read "/Groups/$NAME" >/dev/null 2>&1; then
            quit "The user $NAME or its group is in use already. Check Directory Utility before installing."
        fi
    fi
}

# Save a random tag before invoking useradd. If interrupted before service.uid is committed,
# only the account created by that transaction may be resumed or removed.
function linux_user {
    local pending=$ROOT/service.pending tag name uid comment home shell
    if [[ ! -f $pending ]]; then
        if getent passwd "$NAME" >/dev/null || getent group "$NAME" >/dev/null; then quit "The service account name is already taken."; fi
        openssl rand -hex 16 > "$pending.new"
        mv "$pending.new" "$pending"
    fi
    tag=$(cat "$pending")
    [[ $tag =~ ^[a-f0-9]{32}$ ]] || quit "Invalid pending service identity."
    if ! getent passwd "$NAME" >/dev/null; then
        useradd --system --user-group --no-create-home --home-dir "$STATE" --shell /usr/sbin/nologin --comment "Bloodpact-$tag" "$NAME"
    fi
    IFS=: read -r name _ uid _ comment home shell <<< "$(getent passwd "$NAME")"
    [[ $name == "$NAME" && $comment == "Bloodpact-$tag" && $home == "$STATE" && $shell == /usr/sbin/nologin ]] ||
        quit "The user $NAME isn't the one created by setup."
    NUM=$uid
}

function service_user {
    local actual group
    if [[ -f $ROOT/service.uid ]]; then
        NUM=$(cat "$ROOT/service.uid")
    elif [[ $PLATFORM == linux ]]; then
        linux_user
    else
        if [[ $NUM == 0 ]]; then
            local users groups
            users=$(dscl . -list /Users UniqueID)
            groups=$(dscl . -list /Groups PrimaryGroupID)
            NUM=$(printf '%s\n%s\n' "$users" "$groups" | awk '{used[$2]=1} END{for(i=450;i<500;i++)if(!used[i]){print i;exit}}')
            [[ -n $NUM ]] || quit "No free macOS system user number between 450 and 499."
        fi
        mac_user
    fi
    actual=$(id -u "$NAME")
    group=$(id -g "$NAME")
    [[ $NUM =~ ^[1-9][0-9]*$ && $actual == "$NUM" ]] || quit "The service user has an unexpected identity."
    if [[ $PLATFORM == linux ]]; then
        [[ $(getent group "$NAME" | cut -d: -f3) == "$group" && $(getent group "$NAME" | cut -d: -f4) == "" ]] ||
            quit "The service requires a private group."
        [[ $NUM != "$OWNER" ]] || quit "The owner and service must be separate users."
    else [[ $group == "$NUM" ]] || quit "The service group has an unexpected identity."; fi
    if [[ ! -f $ROOT/service.uid ]]; then
        echo "$NUM" > "$ROOT/service.uid.new"
        chmod 644 "$ROOT/service.uid.new"
        mv "$ROOT/service.uid.new" "$ROOT/service.uid"
    fi
    if [[ $PLATFORM == linux ]]; then rm -f "$ROOT/service.pending"; fi
}

function remove_user {
    if [[ $PLATFORM == linux ]]; then
        if id -u "$NAME" >/dev/null 2>&1; then userdel "$NAME"; fi
        if getent group "$NAME" >/dev/null; then groupdel "$NAME"; fi
    else
        for record in "/Users/$NAME" "/Groups/$NAME"; do
            dscl . -read "$record" >/dev/null 2>&1 || continue
            dscl . -delete "$record" || left+=$'\n'"  sudo dscl . -delete $record"
        done
    fi
}
function unmark {
    if [[ $PLATFORM == macos ]]; then xattr -d com.apple.quarantine "$1" 2>/dev/null || true; fi
}

# macOS
function mac_loaded { launchctl print "system/$LABEL" >/dev/null 2>&1; }
# launchctl can answer before the service has ended, and won't start another until then.
function mac_stop {
    is_loaded || return 0
    launchctl bootout "system/$LABEL" 2>/dev/null || true
    for _ in {1..150}; do is_loaded || return 0; sleep .2; done
    echo "The service won't stop."; return 1
}
# It can also refuse the first time, just after another has ended.
function mac_start {
    [[ -e "$UNIT" ]] || return 0
    local said
    for _ in {1..5}; do if said="$(launchctl bootstrap system "$UNIT" 2>&1 9<&-)"; then return 0; fi; sleep 1; done
    echo "The service won't start: $said"; return 1
}
function mac_unit { cat <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$ROOT/bloodpact</string>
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

function mac_user {
    dscl . -create "/Groups/$NAME"
    dscl . -create "/Groups/$NAME" PrimaryGroupID "$NUM"
    dscl . -create "/Groups/$NAME" Password '*'
    dscl . -create "/Users/$NAME"
    dscl . -create "/Users/$NAME" UniqueID "$NUM"
    dscl . -create "/Users/$NAME" PrimaryGroupID "$NUM"
    dscl . -create "/Users/$NAME" RealName "Bloodpact"
    dscl . -create "/Users/$NAME" UserShell /usr/bin/false
    dscl . -create "/Users/$NAME" NFSHomeDirectory "$STATE"
    dscl . -create "/Users/$NAME" Password '*'
    dscl . -create "/Users/$NAME" IsHidden 1
}
