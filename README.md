# ![Bloodpact](docs/images/pinky-promise.png)

Bloodpact lets coding agents request 1Password logins from the command line. You approve on your iPhone with Face ID or Touch ID.

## Build from source

**Unreleased.** Use disposable logins. Install the [build dependencies](docs/build.md#build-locally) on Linux (x86-64 or ARM64 with systemd) or macOS 15+ (Apple silicon).

```sh
git clone https://github.com/codythatsme/bloodpact.git
cd bloodpact
mkdir -p .blood
bash tools/toolchain.sh "$PWD/.blood/compiler"
export PATH="$PWD/.blood/compiler:$PATH"
./build.sh
```

## Set up a host

1. Install the [host prerequisites](docs/install.md#host-prerequisites).
2. [Forward a dedicated HTTPS hostname](docs/address.md) to `http://127.0.0.1:7790`. Both the host and your iPhone must reach it.
3. Give a [1Password service account](docs/providers.md#connect-1password) read access to one dedicated vault. Never share its token with agents.
4. Quit your agents and run setup from your own account.

```sh
sudo ./build/bloodpact host setup
```

Enter your HTTPS address, scan the QR code with your iPhone and approve the test. Paste the service account token at the hidden terminal prompt. Bookmark the approval page on your phone.

## Connect an agent

Install the [skill](skill/bloodpact-secrets/SKILL.md) for Claude Code or Codex without `sudo`.

```sh
bloodpact skill --install
```

Add the printed line to your agent instructions. Other agents can read `bloodpact skill`.

[Try a request](docs/install.md#try-a-request) · [Join a host](docs/install.md#join-a-host) · [Notifications](docs/notifications.md) · [Troubleshooting](docs/maintenance.md) · [Approval scope](docs/install.md#what-an-approval-allows) · [Security](SECURITY.md)
