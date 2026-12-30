# Operate a Bloodpact host

Run CLI commands as the installing owner. Quit agents before running administrative commands, enrolling a phone or entering a provider credential. Use the installed executable's full path with `sudo` if your package manager is outside its search path.

## Diagnose a problem

| Command | What it checks |
| --- | --- |
| `bloodpact --version` | Local executable version and source revision |
| `bloodpact status --build` | Connection and running host build, including stored provider and phone state |
| `bloodpact doctor` | Host service, protected file permissions, public HTTPS route and matching identity, or the authenticated connection from a joined computer |
| `bloodpact doctor --provider` | On the host only, also makes a live inventory request without printing titles |
| `bloodpact test` | Harmless approval using the enrolled browser and any configured webhook |

`ready` means the stored connection and passkeys can be opened. It does not guarantee that the provider still accepts the credential or that an alert reached a phone. The default checks make no provider calls. If an address fails, see [network troubleshooting](address.md#check-the-connection).

Check recent activity on the host. Treat logs as private. They can include item titles, machine names, websites and timestamps.

```sh
# Linux
sudo journalctl -u bloodpact.service -n 30 --no-pager
# macOS
sudo tail -n 30 /private/var/db/org.local.bloodpact/bloodpact.log
```

## Phones and computers

- Run `sudo bloodpact enroll` on the host to add an approval device. Up to three enrollments are allowed. The QR code and manual code grant enrollment for ten minutes. Keep them private.
- For a lost phone, run `sudo bloodpact enroll --replace`. Complete the new enrollment to replace all existing approval devices. Review `bloodpact machines` for unexpected joins. Remove lost devices from passkey sync too.
- Use `bloodpact machines` and `bloodpact remove "Linux box"` on the host. On a client, `bloodpact leave` forgets the local key. If the host did not confirm, remove that computer on the host too. Never copy `host.json` to another user or computer.
- `bloodpact revoke` ends reusable approvals. On the host it covers every machine. On a client it covers just that client. Remove a computer separately to block future requests.

If a machine or the host may be compromised, revoke the service account directly in [1Password](https://start.1password.com/developer-tools/active) from a trusted device. Review the log, rotate any delivered or newly created credentials and sign out affected sessions. A `use` response can grant a session even when the password remained on the host.

## Change settings

Run `sudo bloodpact host setup` to resume setup or check the installed service. Supply `--origin` and `--port` directly, or put a UTF-8 JSON object such as `{"name":"Studio","port":7791}` in a private file and run `sudo bloodpact host setup --change FILE`. Review the preview before pressing Return. Ctrl-C cancels the change at the prompt. Each supplied setting replaces the entire value. Omitted settings stay as they are.

| Key | Meaning |
| --- | --- |
| `name` | Distinct host name on the phone. Use up to 30 characters with Latin letters, digits, spaces and simple punctuation. |
| `origin` | Stable HTTPS name. Changing it requires enrolling the phone again. Remove stale machine registrations, run `leave` on clients and invite them at the new address. |
| `port` | Local listener on `127.0.0.1`. Update the proxy upstream too. `null` resets to 7790. |
| `notify` | One [webhook configuration](notifications.md). `null` disables it. Setup hides the value in the preview. |
| `pins` | Optional map of destinations to certificate hashes. `null` clears all pins. |

Name and origin are required. Setup activates service changes before testing the external route and phone. If a test fails, fix the route or settings and rerun setup. Verify with `bloodpact doctor` and `bloodpact test`.

### Certificate pins

On Linux this feature requires libcurl 7.80.0 or later. For a device with a private certificate, a pin selects the exact leaf certificate that the host will trust for `use` or notifications at that destination. Use the lowercase host and explicit port as the key, for example `router.home:443`. The value is the 64 lowercase hexadecimal digits of the SHA-256 digest of its DER certificate. On Linux, pinning requires libcurl 7.80 or later with certificate information support.

Get a trusted copy of the certificate from the device administrator and check its fingerprint through an independent trusted channel. For a local PEM file use `openssl x509 -in router.pem -outform DER | openssl dgst -sha256`. A pin replaces normal chain and hostname validation for that destination. Update it when the certificate changes. Pins cannot repair the approval page's TLS configuration.

## Change the vault connection

Run `sudo bloodpact pair` in a private terminal. The provider checks the supplied credential before replacing the stored connection. Finish any active deliveries first. A completed change closes reuse windows and cancels pending vault requests. All joined computers can then request logins from the newly connected vault. Remove computers that should lose access **before** pairing.

Run `bloodpact doctor --provider` and check the vault name and inventory. Revoke any superseded service account in 1Password. Clear clipboard history after copying a credential.

## Update

Finish pending approvals first. Update the host on the host itself, then each joined computer.

- For system packages and Homebrew, install the new verified package or formula using the [same installation method](install.md). On the host run `sudo bloodpact host setup` using that package's executable to update the service. The CLI follows its package manager.
- For a directly installed release, `bloodpact update --check` checks release metadata and `bloodpact update` installs on this computer. Run both as your own user with GitHub CLI and repository access. The updater verifies the immutable release, archive and embedded build identity. It may ask for administrator authorization for the install. Direct client installs must be in `~/.local/bin` or `/usr/local/bin`.
- For development builds, [build again](build.md#build-locally). On the host run `sudo ./build/bloodpact host setup`. On clients install the tested executable.

Compare `bloodpact --version` with `bloodpact status --build` and run `bloodpact doctor`. If two copies of the CLI are installed, use `type -a bloodpact` to check which one your shell finds.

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
