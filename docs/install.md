# Install Bloodpact

Use the same program to [host](#host-prerequisites) or [join](#join-a-host). Installation alone starts no service.

- **macOS** requires Apple silicon and macOS 15 or later. See the [signing notice](../README.md#install).
- **Linux** requires x86-64 or ARM64, glibc 2.28+, TLS-enabled libcurl 7.64.0+ and CA certificates. [Certificate pins](maintenance.md#certificate-pins) need a newer libcurl.

## Get the program

Run the [installer](../README.md#install) as your own user. It checks the archive against its embedded checksum, verifies the executable version and uses sudo to install `/usr/local/bin/bloodpact`. If you already have a copy, [update it](maintenance.md#update).

### Signed downloads

For independent verification or a user-local install, use [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/) and [the downloader](../tools/download.sh) from a trusted checkout. It verifies the release workflow's signature on the manifest, the tag and the file digest. You can also review the standalone `download.sh` from [Releases](https://github.com/codythatsme/bloodpact/releases) and use it in place of `tools/download.sh`.

For a user-local install, replace `vX.Y.Z` with the release tag.

```sh
bash tools/download.sh vX.Y.Z local &&
  export PATH="$HOME/.local/bin:$PATH" &&
  bloodpact --version
```

For a system install, replace `local` with the format you want. The downloader selects your architecture and writes the verified file to the current directory. Start in a clean directory and stop if verification fails.

| Format | After verification |
| --- | --- |
| `deb` or `rpm` | Install the printed path with `sudo apt install` or `sudo dnf install`. |
| `tar.gz` | Extract with `tar -xzf FILE`. For a host, run `sudo ./bloodpact/bloodpact host setup`. |
| `brew` | Copy `bloodpact.rb` into the `Formula` directory of a [local tap](https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap) and run `brew install OWNER/TAP/bloodpact`. |

For an immutable private release, use an authenticated GitHub CLI in an empty directory. Download the exact asset with `gh release download TAG -R codythatsme/bloodpact --pattern FILE` and [verify it](https://cli.github.com/manual/gh_release_verify-asset) with `gh release verify-asset TAG FILE -R codythatsme/bloodpact` before opening it.

## Host prerequisites

Keep the host awake. Set up a [dedicated HTTPS address](address.md) that the host, iPhone and clients can all reach.

- **macOS** uses launchd. Install the [official 1Password CLI](https://www.1password.dev/cli/get-started) first with `brew install --cask 1password-cli` or the vendor installer.
- **Linux** needs a running systemd and Bash. On Debian or Ubuntu, run `sudo apt install sudo openssl curl unzip ca-certificates util-linux passwd`. On Fedora, use `sudo dnf install sudo openssl curl unzip ca-certificates util-linux shadow-utils`. Setup checks for the pinned 1Password CLI and downloads and verifies it if needed.

### Connect 1Password

Give a new [service account](https://www.1password.dev/service-accounts/get-started) read access to **one dedicated vault**. Leave environment access and vault administration disabled. Grant write access only if you need `bloodpact create`, since it can allow other changes too. Bloodpact checks for exactly one visible vault. Review the account's other permissions yourself.

The token can read the vault directly. Never put it in command arguments, give it to agents or save it in that vault. Only the host needs 1Password.

## Set up a host

Quit agents. From the account whose programs should have local access, run `sudo bloodpact host setup`. For a Homebrew install, use `sudo "$(brew --prefix bloodpact)/bin/bloodpact" host setup`.

Setup creates a dedicated system user, installs the service and verifies the HTTPS address. Scan the QR code, approve a test and paste the token into the hidden terminal prompt. Rerun setup to resume if interrupted.

Keep the passkey off computers your agents control. Bookmark the approval page in the same iPhone browser you used to enroll. For alerts, [connect a webhook](notifications.md).

## Join a host

[Install the client](#get-the-program) on the new computer first.

1. On the host, run `bloodpact invite "Linux box"` with a distinct name for the new computer.
2. On the new computer, run `bloodpact join https://approve.example.org` with your host's address. Enter the code at the prompt to keep it out of shell history. The invitation lasts ten minutes.
3. Compare **all eight characters** on the computer's screen with the phone before approving. Only approve a join you started. If disconnected, retry the same invitation before it expires.
4. Run `bloodpact doctor` on the new computer, then [try a request](#try-a-request).

## Try a request

Add a disposable login titled `Demo` to the vault. Open the approval page on your iPhone. Run `bloodpact test` on the host or a joined computer and deny the request. Wait eight seconds, then run the following and choose **Approve** on the phone.

```sh
bloodpact list Demo
bloodpact give --title Demo --for "Check local delivery" -- /usr/bin/grep -q . &&
  echo "Received a nonempty password"
```

The command checks for a nonempty password without displaying it. For connection problems, [run diagnostics](maintenance.md#diagnose-a-problem).

Run `bloodpact give --help` for other destinations. Clipboard delivery on Linux needs `timeout` and a desktop tool (`wl-clipboard` for Wayland, `xclip` or `xsel` for X11).

## What an approval allows

- **Without approval**, programs running as the owner or a joined user can see titles, types, websites and ordinary usernames. Every joined computer can request every eligible login.
- **`give`** delivers real values to a command's input, environment or clipboard. **`use`** sends an HTTPS request from the host to an origin saved on that login. The caller gets the response, which may include a working session. **`create`** saves a login after individual approval.
- **Once** covers one request. **15 minutes** lets the same computer reuse the login. For `give`, the same fields can go to another command or destination. For `use`, any path, method or supported field at that origin is allowed.
- **`bloodpact revoke`** closes all windows on the host, or just that computer's windows on a client. Delivered values and existing sessions remain usable. [Remove lost devices](maintenance.md#phones-and-computers) separately.

Read the [trust boundaries](../SECURITY.md#trust-boundaries) and [privacy and terms](privacy-and-terms.md) before using real credentials.

[Connect an agent](../README.md#connect-claude-code-or-codex) · [Agent commands and examples](../skill/bloodpact-secrets/SKILL.md) · [Update or remove](maintenance.md)
