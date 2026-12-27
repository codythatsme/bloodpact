#!/bin/bash
# Installs PROGRAM on this Mac for real, as far as that goes without a phone and a 1Password account, and removes it again.
# Only for a throwaway Mac such as GitHub's: it needs sudo without a password, and refuses if a host is here already.
#   tests/real-install.sh PROGRAM
set -euo pipefail
program=$1
root=/Library/PrivilegedHelperTools/org.local.vault-approval
state=/private/var/db/org.local.vault-approval
[[ -n "${CI:-}" ]] || { echo "This changes the Mac it runs on, so it only runs where CI is set."; exit 1; }
[[ ! -e $root && ! -e $state ]] || { echo "A host is installed here."; exit 1; }
fail() { echo "FAILED: $1"; sudo tail -5 "$state/vault-approval.log" || true; exit 1; }
answers() { [[ "$(vault-approval status 2>&1 | head -1)" == "$1" ]] || fail "status should be $1: $(vault-approval status 2>&1)"; }

# The address leads nowhere, so setup ends there and says so. By then everything is installed.
said=$(printf 'https://approve.example.com:17790\n' | sudo "$program" host setup 2>&1) && fail "it can't be ready: $said"
echo "$said"
grep -q "Installed, and answers: unpaired" <<< "$said" || fail "it wasn't installed"
grep -q "doesn't lead to this Mac" <<< "$said" || fail "it didn't look at the address"
answers unpaired
[[ "$(vault-approval status --build)" == "unpaired $("$program" --version)" ]] || fail "wrong host build"
[[ "$(ps -axo user=,command= | grep "[h]ost serve" | awk '{print $1}')" == _vaultapproval ]] || fail "the service doesn't run as its own user"
[[ "$(sudo stat -f '%Su:%Sg %Lp' $root/config.json $root/wrapping.key $root/op $state | tr '\n' ' ')" == "root:_vaultapproval 640 root:_vaultapproval 640 root:_vaultapproval 750 _vaultapproval:_vaultapproval 711 " ]] || fail "wrong owners"
! cat $root/wrapping.key 2>/dev/null || fail "anyone can read the key"
! ls /private/var/root >/dev/null 2>&1 || fail "anyone can open the folder with the lock, and so hold up an update"

# Again, with nothing to do. The service isn't restarted.
before=$(pgrep -f "host serve")
said=$(printf '\n' | sudo vault-approval host setup 2>&1) || true
grep -q "Installed already" <<< "$said" || fail "it installed the same thing again: $said"
[[ "$(pgrep -f "host serve")" == "$before" ]] || fail "it restarted the service for nothing"
# launchd starts it again when it ends.
sudo pkill -9 -f "host serve"
for i in {1..60}; do [[ "$(vault-approval status 2>&1 | head -1)" != unpaired ]] || break; sleep 1; done
answers unpaired

sudo vault-approval host uninstall
for f in $root $state /usr/local/bin/vault-approval /Library/LaunchDaemons/org.local.vault-approval.plist; do [[ ! -e $f ]] || fail "$f is still here"; done
! dscl . -read /Users/_vaultapproval >/dev/null 2>&1 || fail "the user is still here"
! dscl . -read /Groups/_vaultapproval >/dev/null 2>&1 || fail "the group is still here"
! pgrep -f "host serve" || fail "the service still runs"
echo "Installed, repeated, restarted and removed on macOS $(sw_vers -productVersion)."
