# Host setup and HTTPS

## Host prerequisites

Choose a computer that stays awake during use. Setup creates a dedicated system user and installs a background service.

- **macOS** uses launchd. Install the [official 1Password CLI](https://www.1password.dev/cli/get-started) first with `brew install --cask 1password-cli` or the vendor installer. If you installed Bloodpact with Homebrew, run setup with `sudo "$(brew --prefix bloodpact)/bin/bloodpact" host setup`.
- **Linux** needs a running systemd and Bash. On Debian or Ubuntu, run `sudo apt install sudo openssl curl unzip ca-certificates util-linux passwd`. On Fedora, use `sudo dnf install sudo openssl curl unzip ca-certificates util-linux shadow-utils`. Setup checks for the pinned 1Password CLI and downloads and verifies it if needed.

### Connect 1Password

Give a new [service account](https://www.1password.dev/service-accounts/get-started) read access to **one dedicated vault**. Leave environment access and vault administration disabled. Grant write access only if you need `bloodpact create`, since it can allow other changes too. Bloodpact checks for exactly one visible vault. Review the account's other permissions yourself.

The token can read the vault directly. Never put it in command arguments, give it to agents or save it in that vault. Keep your approval passkey off computers your agents control.

## HTTPS address

Reserve a hostname you control for Bloodpact. The host, iPhone and joined computers must all be able to reach it and trust its certificate. Use a private network if only your own devices need access.

```text
iPhone or client → https://approve.example.org → your proxy → http://127.0.0.1:7790
```

Run the proxy on the host. In a container, `127.0.0.1` usually points back to the container.

### Example with Caddy

Point your DNS name at the host, substitute it below and reload Caddy.

```caddyfile
approve.example.org {
    reverse_proxy 127.0.0.1:7790 {
        flush_interval 100ms
    }
}
```

[Caddy's HTTPS guide](https://caddyserver.com/docs/automatic-https) explains certificate issuance and private trust. The short positive [flush interval](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming) passes progress through and preserves cancellation when a client disconnects.

A proxy error is expected until [host setup](../README.md#set-up-a-host) starts the service. If you change the local port during setup, change the proxy upstream to match.

### Requirements for any proxy

- Use an HTTPS hostname with an optional port, such as `https://approve.example.org:8443`. Omit paths, queries, credentials and fragments.
- Forward every path and keep the original `Host` header, including a nonstandard external port. Preserve the browser's `Origin`, cookies and response headers. Leave `Origin` absent when the client sends none.
- Forward request and response bodies unchanged, including binary data and streaming responses. Disable caching, retries, challenge pages and redirects. Pass client disconnects upstream. Allow long requests to stay open for several minutes.
- Keep local HTTP on loopback. [Restrict access to the proxy](../SECURITY.md#trust-boundaries). Keep request paths, query strings, bodies, cookies and authorization headers out of logs. Enrollment codes travel in POST bodies.

## Check the connection

Run `bloodpact doctor` on the host to check that HTTPS reaches the local service. Open the approval page on the phone too. It may use a different network or DNS resolver.

| Symptom | Check |
| --- | --- |
| Service fails to start | Check for a local port conflict and read the [service log](maintenance.md#diagnose-a-problem). |
| Certificate or connection error | Check DNS and the full certificate chain from each device, including the host itself. Install your private CA in the appropriate trust stores if needed. |
| HTTP 421 | Preserve the original hostname and external port. |
| Something else answers | Check the upstream, any login page in front of the proxy, redirects and caches. |
| Requests time out or continue after cancellation | Check proxy buffering, idle timeouts, retry settings and disconnect handling. |
| Requests locked | Tap **Unlock requests** and use your existing passkey. If you no longer have the passkey, [enroll again](maintenance.md#phones-and-computers). |

If you [change the public origin](maintenance.md#change-settings), enroll the phone again and reconnect joined computers.
