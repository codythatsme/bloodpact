#!/bin/bash
# Only run on a disposable runner. Use the actual installer, service manager and CLI.
set -euo pipefail
program=${1:?Give the path of the tested binary}
[[ -n ${CI:-} && $EUID != 0 ]] || { echo "Run as a non-root CI user on a fresh runner."; exit 1; }
sudo -n true
case $(uname -s) in
    Darwin)
        root=/Library/PrivilegedHelperTools/org.local.bloodpact
        state=/private/var/db/org.local.bloodpact
        unit=/Library/LaunchDaemons/org.local.bloodpact.plist
        name=_bloodpact
        owners() { sudo stat -f '%Su:%Sg %Lp' "$@"; }
        pid() { sudo launchctl print system/org.local.bloodpact | awk '/^\tpid = /{print $3}'; }
        ;;
    Linux)
        root=/opt/bloodpact state=/var/lib/bloodpact unit=/etc/systemd/system/bloodpact.service name=bloodpact
        owners() { sudo stat -c '%U:%G %a' "$@"; }
        pid() { systemctl show bloodpact -p MainPID --value; }
        ;;
    *) exit 2 ;;
esac
cli=/usr/local/bin/bloodpact
clean=("$root" "$state" "$unit")
if [[ ${2:-} == --packaged ]]; then
    cli=$program
    [[ $cli == /usr/bin/bloodpact || $cli == /usr/local/bin/bloodpact ]] || exit 2
    [[ $cli == /usr/local/bin/bloodpact ]] || clean+=(/usr/local/bin/bloodpact)
else
    [[ $# == 1 ]] || exit 2
    clean+=("$cli")
fi
for path in "${clean[@]}"; do
    [[ ! -e $path && ! -L $path ]] || { echo "Refusing to replace $path."; exit 1; }
done
fail() { echo "FAILED: $1"; exit 1; }
answers() { [[ $("$cli" status --build 2>/dev/null || true) == "unpaired $("$program" --version)" ]]; }

# There is no proxy. The service must start locally and setup must stop before enrollment.
setup() {
    said=$(sudo -n "$1" host setup --origin https://approval.invalid --port 17791 </dev/null 2>&1) && fail "Unexpected enrollment"
    echo "$said"
    grep -q "doesn't lead to this host" <<< "$said" || fail "No failed origin check"
}
setup "$program"
grep -q "Installed, and answers: unpaired" <<< "$said" || fail "Service didn't start"
answers || fail "Wrong host build"
if [[ ${2:-} == --packaged ]]; then
    [[ -f $root/packaged ]] || fail "The installer did not recognize the package"
    if [[ $cli == /usr/bin/bloodpact && -e /usr/local/bin/bloodpact ]]; then fail "Shadow CLI installed"; fi
fi
before=$(pid)
[[ $before =~ ^[1-9][0-9]*$ && $(ps -p "$before" -o uid= | tr -d ' ') == "$(id -u "$name")" ]] || fail "Wrong daemon identity"
[[ $(cat "$root/service.uid") == "$(id -u "$name")" ]] || fail "Incorrect socket peer identity"
[[ $(owners "$root/config.json" "$root/wrapping.key" "$root/provider" "$state" | tr '\n' ' ') == "root:$name 640 root:$name 640 root:$name 750 $name:$name 711 " ]] || fail "Wrong owners or permissions"
for file in "$root/wrapping.key" "$root/config.json"; do
    if [[ -r $file ]]; then
        id
        ls -ln "$file"
        fail "The installing user can read $file"
    fi
done
[[ ! -e $state/account.sealed ]] || fail "Unexpected vault connection before enrollment"
[[ $(curl -qfsS --noproxy '*' -H 'Host: approval.invalid' http://127.0.0.1:17791/v1/host | wc -c) -eq 64 ]] || fail "Missing host identity"
[[ $(curl -qsS --noproxy '*' -o /dev/null -w '%{http_code}' http://127.0.0.1:17791/v1/host) == 421 ]] || fail "Unexpected Host accepted"
said=$("$cli" doctor 2>&1) && fail "A missing proxy passed diagnostics"
grep -q 'OK  Service file ownership' <<< "$said" || fail "Permissions were not checked"
grep -q 'Failed  HTTPS address' <<< "$said" || fail "Wrong diagnosis"
sudo -n chmod 600 "$root/config.json"
said=$("$cli" doctor 2>&1) && fail "Unsafe or unreadable configuration passed diagnostics"
sudo -n chmod 640 "$root/config.json"
grep -q 'ownership and permissions of .*config.json' <<< "$said" || fail "Missing permissions diagnosis"
sudo -n chgrp 0 "$root/config.json"
said=$("$cli" doctor 2>&1) && fail "The wrong service group passed diagnostics"
sudo -n chgrp "$name" "$root/config.json"
grep -q 'config.json must belong to the private service group' <<< "$said" || fail "Missing group diagnosis"
setup "$cli"
grep -q "Installed already" <<< "$said" || fail "Repeated a successful install"
[[ $(pid) == "$before" ]] || fail "Unchanged setup restarted the service"
if [[ $name == bloodpact ]]; then
    # Reproduce interruption between useradd and the atomic write of service.uid.
    tag=$(getent passwd "$name" | cut -d: -f5)
    tag=${tag#Bloodpact-}
    [[ $tag =~ ^[a-f0-9]{32}$ && ! -e $root/service.pending ]] || fail "Unexpected account marker"
    sudo -n rm "$root/service.uid"
    sudo -n sh -c 'umask 077; echo 00000000000000000000000000000000 > "$1/service.pending"' sh "$root"
    said=$(sudo -n "$cli" host setup </dev/null 2>&1) && fail "Accepted an unrelated service identity"
    grep -q "isn't the one created by setup" <<< "$said" || fail "Missing service identity diagnosis"
    [[ ! -e $root/service.uid && $(pid) == "$before" ]] || fail "Replaced a live identity"
    echo "$tag" | sudo -n tee "$root/service.pending" >/dev/null
    setup "$cli"
    [[ $(cat "$root/service.uid") == "$(id -u "$name")" && ! -e $root/service.pending ]] || fail "Could not resume account creation"
    [[ $(pid) == "$before" ]] || fail "Recovery restarted a working service"
    systemctl is-enabled --quiet bloodpact
    ss -H -ltn 'sport = :17791' | awk '$4 != "127.0.0.1:17791" {exit 1} END{if(NR!=1)exit 1}' || fail "Expected a loopback-only listener"
fi
sudo -n kill -9 "$before"
for _ in {1..60}; do if answers && [[ $(pid) != "$before" ]]; then break; fi; sleep 1; done
answers && [[ $(pid) != "$before" ]] || fail "The service wasn't restarted"
sudo -n "$cli" host uninstall
for path in "${clean[@]}"; do [[ ! -e $path && ! -L $path ]] || fail "$path is still here"; done
if [[ ${2:-} == --packaged ]]; then [[ -x $cli ]] || fail "Uninstall removed the packaged program"; fi
if id -u "$name" >/dev/null 2>&1; then fail "Service user is still here"; fi
if [[ $name == bloodpact ]]; then
    if getent group "$name" >/dev/null; then fail "Service group is still here"; fi
    if systemctl is-enabled --quiet bloodpact 2>/dev/null; then fail "Service is still enabled"; fi
elif dscl . -read /Groups/_bloodpact >/dev/null 2>&1; then fail "Service group is still here"; fi
echo "Installed, repeated, restarted and removed on $(uname -sm)."
