# [![Bloodpact](docs/images/pinky-promise.png)](https://bloodpact.tech/)

Bloodpact lets coding agents request 1Password logins from the command line. You approve on your iPhone with Face ID or Touch ID.

## Install

Run this on the host and each computer you want to [join](#join-a-host). Use disposable logins during the beta.

```sh
curl -fsSL https://github.com/codythatsme/bloodpact/releases/latest/download/install.sh | bash
```

The installer uses sudo to install `/usr/local/bin/bloodpact`. For independent verification, packages or installation without sudo, see [signed downloads](docs/maintenance.md#signed-downloads).

- **macOS** requires Apple silicon and macOS 15+. This build has no Apple Developer ID signature or notarization.
- **Linux** requires x86-64 or ARM64, glibc 2.28+, TLS-enabled libcurl 7.64.0+ and CA certificates. Hosts also need systemd.

## Set up a host

Only the host needs 1Password. [Check host prerequisites](docs/address.md#host-prerequisites) first.

1. [Forward a dedicated HTTPS hostname](docs/address.md#https-address) to `http://127.0.0.1:7790`. The host, iPhone and clients must all reach it.
2. Give a [1Password service account](docs/address.md#connect-1password) read access to one dedicated vault. Never share its token with agents.
3. Quit your agents. From the account whose programs should have local access, run setup.

```sh
sudo bloodpact host setup
```

Scan the QR code with your iPhone, approve the test and paste the token at the hidden terminal prompt. Bookmark the approval page in the same browser. Rerun setup to resume if interrupted.

## Join a host

1. On the host, run `bloodpact invite "Linux box"` with a distinct name for the new computer.
2. Within ten minutes, run `bloodpact join https://approve.example.org` on the new computer using your host's address. Enter the code at the prompt to keep it out of shell history.
3. Only approve a join you started. Compare **all eight characters** on the computer with the phone before approving.

## Try a request

Add a disposable login titled `Demo` to the vault. Open the approval page, run `bloodpact test` and deny it. Wait eight seconds, then approve the following request. It checks for a nonempty password without printing it.

```sh
bloodpact list Demo
bloodpact give --title Demo --for "Check local delivery" -- /usr/bin/grep -q . &&
  echo "Received a nonempty password"
```

## Connect Claude Code or Codex

```sh
bloodpact skill --install
```

Add the printed line to your agent instructions. See [what an approval allows](SECURITY.md#what-an-approval-allows) before using real credentials.

[Other agents](skill/bloodpact-secrets/SKILL.md) · [Notifications](docs/notifications.md) · [Troubleshooting and updates](docs/maintenance.md) · [Privacy and terms](docs/privacy-and-terms.md)

## Development

Run [`./build.sh --help`](build.sh) for the app or [`node www/dev.ts --help`](www/dev.ts) for the website (Node.js 22.18+). Run `npm run` at the repository root to list the [GitHub and Cloudflare commands](infra/README.md). Track future work in [GitHub Issues](https://github.com/codythatsme/bloodpact/issues).
