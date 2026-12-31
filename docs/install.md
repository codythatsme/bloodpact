# Install Bloodpact

The same executable serves both roles. **Joining?** Install it as your own user, then [accept the invitation](#join-a-host). **Hosting?** Install it once, check the [host prerequisites](#host-prerequisites) and [run setup](#set-up-a-host). Installing a package alone starts no service.

| System | Release files | Runtime |
| --- | --- | --- |
| macOS 15+ on Apple silicon | `bloodpact-macos-arm64` with `.pkg` or `.tar.gz` | macOS system libraries |
| Linux x86-64 | `bloodpact-linux-x64` with `.deb`, `.rpm` or `.tar.gz` | glibc 2.28+, TLS-enabled libcurl 7.64.0+, CA certificates |
| Linux ARM64 | `bloodpact-linux-arm64` with `.deb`, `.rpm` or `.tar.gz` | Same Linux requirements |

Check `uname -sm`. Linux `x86_64` uses x64 and `aarch64` uses ARM64. Use a 64-bit OS. The Linux builds target glibc. Alpine's default musl environment is outside this beta.

Linux needs `libcurl.so.4` with [HTTP/0.9 controls](https://curl.se/libcurl/c/CURLOPT_HTTP09_ALLOWED.html) from libcurl 7.64.0 or later. For [certificate pins](maintenance.md#certificate-pins) the host needs [libcurl 7.80.0 or later](https://curl.se/libcurl/c/CURLOPT_PREREQFUNCTION.html). Packages check the basic requirement. For an archive run `bloodpact doctor` before joining or hosting. On a fresh computer, “No connection here” means the library check passed.

## Get the program

Check [Releases](https://github.com/codythatsme/bloodpact/releases) for a published version. **If no release is available**, follow the [source build](build.md#build-locally). On a client you can install the tested result as follows.

```sh
mkdir -p "$HOME/.local/bin"
install -m 755 build/bloodpact "$HOME/.local/bin/bloodpact"
export PATH="$HOME/.local/bin:$PATH"
bloodpact --version
```

On a host, run `sudo ./build/bloodpact host setup` directly after the build. Setup installs the CLI in `/usr/local/bin`. Keep just one executable on your `PATH`.

### Published public releases

Choose a tag from Releases. Use Bash, curl, tar and [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/). Use the download script from a trusted checkout or an independently reviewed copy of the standalone `download.sh` release asset. The script checks the [Sigstore signature](https://docs.sigstore.dev/cosign/verifying/verify/) on the release manifest against this project's publishing workflow on `main`, the requested tag and the exact asset digest. You still need to trust the script and workflow.

Run the following from a trusted checkout. With the standalone script use `bash ./download.sh` in place of `bash tools/download.sh`. Enter the actual tag, including its `v`.

```sh
printf 'Release tag: '
read -r tag
```

For a client, this installs the verified binary without sudo and refuses to overwrite an existing file.

```sh
bash tools/download.sh "$tag" local
export PATH="$HOME/.local/bin:$PATH"
bloodpact --version
```

For a system install, choose **one** format. The script detects the architecture and writes a verified file into the current directory. Start in a clean directory. In the Linux examples, replace `linux-x64` with `linux-arm64` on ARM64.

```sh
# Apple silicon
bash tools/download.sh "$tag" pkg &&
  sudo installer -pkg ./bloodpact-macos-arm64.pkg -target /
```

```sh
# Debian or Ubuntu
bash tools/download.sh "$tag" deb &&
  sudo apt install ./bloodpact-linux-x64.deb
```

```sh
# Fedora or another RPM-based system with dnf
bash tools/download.sh "$tag" rpm &&
  sudo dnf install ./bloodpact-linux-x64.rpm
```

For an archive, choose the filename from the table for your system. This example uses Linux x86-64. On a Mac use `bloodpact-macos-arm64.tar.gz`.

```sh
bash tools/download.sh "$tag" tar.gz &&
  tar -xzf bloodpact-linux-x64.tar.gz &&
  sudo ./bloodpact/bloodpact host setup
```

For Homebrew, the release provides a pinned formula. With an existing [local tap](https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap), set `tap` to its name and use the following. Create the tap once with `brew tap-new local/bloodpact` if needed.

```sh
tap=local/bloodpact
bash tools/download.sh "$tag" brew &&
  install -m 644 bloodpact.rb "$(brew --repo "$tap")/Formula/bloodpact.rb" &&
  brew install "$tap/bloodpact"
```

### Private releases

For an immutable private release, use a signed-in GitHub CLI with repository access and [asset verification](https://cli.github.com/manual/gh_release_verify-asset). Private builds omit the public transparency-log entry and may ship the Mac archive alone. Choose the exact filename in the table. For example, on a Linux ARM64 client, start in an empty directory.

```sh
repo=codythatsme/bloodpact
file=bloodpact-linux-arm64.tar.gz
tag=$(gh release view -R "$repo" --json tagName --jq .tagName) &&
  gh release download "$tag" -R "$repo" --pattern "$file" &&
  gh release verify-asset "$tag" "$file" -R "$repo" &&
  tar -xzf "$file" &&
  mkdir -p "$HOME/.local/bin" &&
  install -m 755 bloodpact/bloodpact "$HOME/.local/bin/bloodpact"
```

For a host skip the last two commands and use `sudo ./bloodpact/bloodpact host setup`. Stop if verification fails.

## Host prerequisites

Run setup via `sudo` from the account whose programs should have local access. The first run creates an isolated service account and installs a service. Keep the computer awake during use. Have the [HTTPS forwarding rule](address.md), your iPhone and a dedicated 1Password vault ready.

- **macOS** uses launchd. Install the [official 1Password CLI](https://www.1password.dev/cli/get-started) first, for example with `brew install --cask 1password-cli`. Setup checks the signing identity before using it. With Homebrew, use `sudo "$(brew --prefix bloodpact)/bin/bloodpact" host setup` to select the installed program explicitly.
- **Linux** needs a running systemd, Bash, sudo, standard system tools including `flock`, `getent`, `useradd`, `userdel`, `groupdel` and `timeout`, OpenSSL, curl and unzip. Setup uses a pinned 1Password CLI build for this CPU. It verifies a locally installed match or downloads it from 1Password and verifies the archive and executable. On a standard Debian or Ubuntu system, `sudo apt install sudo openssl curl unzip ca-certificates util-linux passwd` covers the host tools. On Fedora use `sudo dnf install sudo openssl curl unzip ca-certificates util-linux shadow-utils`. Packages install the CLI at `/usr/bin/bloodpact`.

Only the host needs vault access. Leave the password manager's desktop integration signed out on agent machines. Setup uses its own service credential.

**Optional clipboard delivery** needs a desktop on the requesting computer. On Linux install `wl-clipboard` for Wayland or `xclip` or `xsel` for X11, plus `timeout`. Use a command's standard input on a headless system.

## Set up a host

Quit agents and run `sudo bloodpact host setup` from your own account. For a source build use `sudo ./build/bloodpact host setup`. You can also specify the address and port up front.

```sh
sudo bloodpact host setup --origin https://approve.example.org --port 7790
```

Use the same browser on your iPhone to enroll and approve. Keep the passkey off computers your agents control. The [service account token](providers.md#connect-1password) can read the vault directly. Never give it to an agent or save it in that vault.

Setup installs a background service and verifies the HTTPS address. Scan the QR code, approve the test and paste the service account token at the hidden terminal prompt. If you stop, run setup again to resume. Allow eight seconds between approval prompts.

**Bookmark the approval page.** Open it to see pending requests. For alerts, run `sudo bloodpact host notifications` or follow the [webhook recipes](notifications.md).

## Join a host

[Install the client](#get-the-program) as your own user. Only the host needs 1Password. You can invite up to 16 computers.

1. On the host, run `bloodpact invite "Linux box"`. Choose a distinct name for the new computer.
2. Within ten minutes, run the printed command in your own terminal on the new computer. To keep the code out of shell history, run `bloodpact join https://approve.example.org` with your host's address and enter the code at the prompt.
3. Compare **all eight characters** on the computer's screen with the phone before approving the join. Only approve a join you started. If disconnected, retry the same invitation within its lifetime.
4. On the new computer run `bloodpact doctor`, then [try a request](#try-a-request).

## Try a request

Add a disposable login titled `Demo` to the dedicated vault. Open the approval page on your iPhone and run these commands on the host or a joined computer as your own user.

```sh
bloodpact status      # expect ready
bloodpact test        # deny this request to check that nothing proceeds
```

Wait eight seconds after denying the test. Look up the disposable login, then choose **Approve** on the phone when the delivery request appears.

```sh
bloodpact list Demo
bloodpact give --title Demo --for "Check local delivery" -- /usr/bin/grep -q . &&
  echo "Received a nonempty password"
```

The last command checks for a nonempty password on standard input. A successful check prints only the confirmation. For connection problems, run `bloodpact doctor`. On the host, `bloodpact doctor --provider` also makes a live inventory request.

## What an approval allows

- **Without approval**, programs running as the owner or a joined user can see titles, types, websites and ordinary usernames. Every joined computer can request every eligible login. Put only appropriate items in this vault.
- **`give`** delivers real values to a command's input, environment or clipboard. Trust the receiving program and computer. **`use`** sends an HTTPS request from the host to an origin saved on that login. The caller gets the response, which may include a working session. **`create`** saves a login after approval.
- **Once** limits approval to one request. **15 minutes** allows the same computer to reuse the login. For `give` the same set of fields can go to another command or destination. For `use` any path, method or supported field at that origin can be used. Choose once if that scope is too broad.
- **`bloodpact revoke`** closes all windows on the host, or that computer's windows when run on a client. Delivered values and existing sessions remain usable. Remove a lost computer with `bloodpact remove "Linux box"` on the host, rotate exposed credentials and sign out active sessions.

Trust the host administrator, the HTTPS endpoint serving the approval page and every device that can use your passkey. Access through another signed-in password manager can bypass Bloodpact. Read the [trust boundaries](design.md#trust-boundaries) and [privacy and terms](privacy-and-terms.md) before using real credentials.

[Connect an agent](../README.md#connect-an-agent) · [Agent commands and examples](../skill/bloodpact-secrets/SKILL.md) · [Update or remove](maintenance.md)
