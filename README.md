# [![Bloodpact](docs/images/pinky-promise.png)](https://bloodpact.tech/)

Bloodpact lets coding agents request 1Password logins from the command line. You approve on your iPhone with Face ID or Touch ID.

## Install

```sh
curl -fsSL https://github.com/codythatsme/bloodpact/releases/latest/download/install.sh | bash
```

**macOS** — This build has no Apple Developer ID signature or notarization.

Hosts run on Linux with systemd or macOS 15+ on Apple silicon. [Check prerequisites](docs/install.md#host-prerequisites) and use disposable logins during the beta.

## Set up a host

1. [Forward a dedicated HTTPS hostname](docs/address.md) to `http://127.0.0.1:7790`. The host and your iPhone must both reach it.
2. Give a [1Password service account](docs/install.md#connect-1password) read access to one dedicated vault. Never share its token with agents.
3. Quit your agents and run setup.

```sh
sudo bloodpact host setup
```

Scan the QR code with your iPhone, approve the test and paste the token at the terminal prompt. Bookmark the approval page.

## Connect Claude Code or Codex

```sh
bloodpact skill --install
```

Add the printed line to your agent instructions.

[Try a request](docs/install.md#try-a-request) · [Join a host](docs/install.md#join-a-host) · [Other agents](skill/bloodpact-secrets/SKILL.md) · [Notifications](docs/notifications.md) · [Troubleshooting](docs/maintenance.md) · [Approval scope](docs/install.md#what-an-approval-allows)

## Development

Run [`./build.sh --help`](build.sh) for the app or [`node www/dev.ts --help`](www/dev.ts) for the website (Node.js 22.18+).
