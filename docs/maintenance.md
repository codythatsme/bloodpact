# Maintain Bloodpact

Run commands as the installing owner. Quit agents before administrative work. If sudo can't find Bloodpact, use the full path to the installed executable.

## Diagnose a problem

Start with `bloodpact doctor`. If the [HTTPS address](address.md#check-the-connection) works but approvals don't arrive, open the enrolled browser and run `bloodpact test`.

A `ready` status means the host can read its stored connection and passkeys. Run `bloodpact doctor --provider` on the host to test live vault access without printing titles.

Live checks and lookups count toward [1Password limits](https://www.1password.dev/service-accounts/rate-limits), even when you deny a request. Pause on `provider_limited` and check shared usage. `rate_limited` is Bloodpact's own limit.

For clipboard delivery on Linux, install `timeout` and a desktop tool (`wl-clipboard` for Wayland, `xclip` or `xsel` for X11). Run `bloodpact give --help` for other destinations.

Keep logs private. They can include titles, field names, machine names, website paths, command arguments, reasons and timestamps.

```sh
# Linux
sudo journalctl -u bloodpact.service -n 30 --no-pager
# macOS
sudo tail -n 30 /private/var/db/org.local.bloodpact/bloodpact.log
```

## Phones and computers

- **Add a phone** with `sudo bloodpact enroll` on the host. Keep the QR code and manual code private.
- **Cleared browser data** — Tap **Unlock requests** and use your existing passkey. This restores viewing and denial access without approving anything or using another enrollment slot.
- **Lost phone** — Run `sudo bloodpact enroll --replace` on the host. Completing enrollment replaces all existing approval devices. Remove the lost device from passkey sync and check `bloodpact machines` for unexpected joins.
- **Lost computer** — Run `bloodpact remove "Linux box"` on the host using the name from `bloodpact machines`. If the change couldn't be saved, fix the storage problem and retry before restarting. Revoking an approval alone still allows new requests.
- **Leaving a host** — Run `bloodpact leave` on the client. If the host didn't confirm, remove the computer on the host too. Never copy `host.json` between accounts or computers.

If the host can't save a removal, `remove` and `leave` exit with an error. The host blocks the computer immediately and `leave` deletes its local key. A retained key could work again after a restart. Fix storage and retry `bloodpact remove NAME` on the host before restarting, even if the computer has disappeared from the list.

If you suspect compromise, revoke the service account in [1Password](https://start.1password.com/developer-tools/active) from a trusted device. Review the log, rotate exposed credentials and sign out affected sessions.

## Change settings

Run `bloodpact host setup --help` for command options. For multiple settings, save a private JSON file such as `{"name":"Studio","port":7791}` and run `sudo bloodpact host setup --change FILE`. Review the preview before pressing Return. Each supplied key replaces its entire value. Omitted keys stay as they are.

| Key | Meaning |
| --- | --- |
| `name` | Distinct host name on the phone. Use up to 30 characters with Latin letters, digits, spaces and simple punctuation. |
| `origin` | Stable HTTPS name. Changing it requires enrolling the phone again. Remove stale machine registrations, run `leave` on clients and invite them at the new address. |
| `port` | Local listener on `127.0.0.1`. Update the proxy upstream too. `null` resets to 7790. |
| `notify` | One [webhook configuration](notifications.md). `null` disables it. Setup hides the value in the preview. |
| `pins` | Optional map of destinations to certificate hashes. `null` clears all pins. |

Name and origin are required. Setup activates service changes before testing the external route and phone. If a test fails, fix the route or settings and rerun setup. Verify with `bloodpact doctor` and `bloodpact test`.

### Certificate pins

For `use` or notifications to a device with a private certificate, pin the exact leaf certificate. Use the lowercase host and explicit port as the key, for example `router.home:443`. The value is the 64 lowercase hexadecimal digits of the SHA-256 digest of its DER certificate. On Linux, pinning requires libcurl 7.80 or later with certificate information support.

Get a trusted copy of the certificate from the device administrator and check its fingerprint through an independent trusted channel. For a local PEM file use `openssl x509 -in router.pem -outform DER | openssl dgst -sha256`. A pin replaces normal chain and hostname validation for that destination. Update it when the certificate changes. Pins cannot repair the approval page's TLS configuration.

## Change the vault connection

All joined computers can request logins from the replacement vault. **Remove computers that should lose access first.** Finish active deliveries, then run `sudo bloodpact pair` in a private terminal with the [new service account](address.md#connect-1password). A successful change closes reuse windows and cancels pending vault requests.

Verify access with `bloodpact doctor --provider`, revoke the superseded account in 1Password and clear clipboard history.

## Signed downloads

Use [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/) and [the downloader](../tools/download.sh) from a trusted checkout to verify the release workflow's signature on the manifest, the tag and the file digest. Alternatively, review and use the standalone `download.sh` from [Releases](https://github.com/codythatsme/bloodpact/releases).

For a user-local install, replace `vX.Y.Z` with the release tag.

```sh
bash tools/download.sh vX.Y.Z local &&
  export PATH="$HOME/.local/bin:$PATH" &&
  bloodpact --version
```

For a system install, replace `local` with a format below. The downloader selects your architecture. Start in a clean directory and stop if verification fails.

| Format | After verification |
| --- | --- |
| `deb` or `rpm` | Install the printed path with `sudo apt install` or `sudo dnf install`. |
| `tar.gz` | Extract with `tar -xzf FILE`. For a host, run `sudo ./bloodpact/bloodpact host setup`. |
| `brew` | Copy `bloodpact.rb` into the `Formula` directory of a [local tap](https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap) and run `brew install OWNER/TAP/bloodpact`. |

For an immutable private release, use an authenticated GitHub CLI in an empty directory. Download the exact asset with `gh release download TAG -R codythatsme/bloodpact --pattern FILE` and [verify it](https://cli.github.com/manual/gh_release_verify-asset) with `gh release verify-asset TAG FILE -R codythatsme/bloodpact` before opening it.

## Update

Finish pending approvals. Update the host first, then each joined computer.

- **Package or Homebrew** — Use the [same installation method](#signed-downloads). On the host, run `sudo bloodpact host setup` with the new executable to update the service.
- **Direct install** — Run `bloodpact update --check`, then `bloodpact update` as your own user. This requires GitHub CLI and repository access. Use `/usr/local/bin/bloodpact` on hosts. Clients may also use `~/.local/bin/bloodpact`.
- **Development build** — Run [`./build.sh`](../build.sh), then `sudo ./build/bloodpact host setup` on the host. On clients, install the tested executable.

Compare `bloodpact --version` with `bloodpact status --build` and run `bloodpact doctor`. Use `type -a bloodpact` to check for multiple copies.

## If a file is damaged

First confirm the path and diagnosis with `bloodpact doctor` and the service log. Preserve a protected copy before moving aside a file that cannot be read. Never post the file contents or relax permissions. Work only on the file named by the diagnosis.

| Location | Linux | macOS |
| --- | --- | --- |
| Installation directory | `/opt/bloodpact` | `/Library/PrivilegedHelperTools/org.local.bloodpact` |
| State directory | `/var/lib/bloodpact` | `/private/var/db/org.local.bloodpact` |
| Client key directory | `~/.config/bloodpact` | `~/Library/Application Support/bloodpact` |

| File | Recovery on the host |
| --- | --- |
| State `account.sealed` | Run `sudo bloodpact pair` with a replacement credential. Revoke the compromised or lost credential. |
| State `passkeys.json` | Run `sudo bloodpact enroll --replace` to register a trusted phone. |
| State `host.sealed` or `machines.json` | Move the affected file aside, run `sudo bloodpact host setup` and have clients leave and join again. |
| Installation `config.json` | Move it aside, run setup with the same origin and restore your other settings, including notifications and pins. |
| Installation `wrapping.key` | Losing this file prevents recovery of sealed credentials and host keys. Revoke the service credential, move the damaged key aside, run setup, enroll a trusted phone, pair a fresh credential and reconnect clients. |

For an ownership warning, verify the installation and service identity before changing permissions. The root-owned configuration and wrapping key use mode 0640 and the service's private group. State files such as `account.sealed` and `passkeys.json` belong to the service and use mode 0600. The service user is `bloodpact` on Linux and `_bloodpact` on macOS.

## Remove Bloodpact

1. Revoke the service account. On joined computers run `bloodpact leave`.
2. On the host run `sudo bloodpact host uninstall`. This removes the service and local host data. Remove the proxy rule and delete the approval passkey from your password manager.
3. Remove packaged CLIs with the package manager. For the Mac installer, remove `/usr/local/bin/bloodpact` and `/usr/local/share/doc/bloodpact` after confirming they belong to the package, then run `sudo pkgutil --forget org.local.bloodpact.cli`. Delete any user-installed client executable.
4. Remove `bloodpact-secrets` from `~/.claude/skills` and `~/.codex/skills` where installed, and remove any instruction line you added. Revoke webhook credentials and clear backups or logs according to your retention policy.
