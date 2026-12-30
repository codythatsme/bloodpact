# Give your host an HTTPS address

Choose a stable DNS name you control, such as `approve.example.org`. The host, the iPhone and all joined computers must be able to resolve it, reach it and trust its certificate. A private DNS zone and network are fine. Keep the service off the public internet if only your own devices need it.

```text
iPhone or client → https://approve.example.org → your proxy → http://127.0.0.1:7790
```

Bloodpact listens on IPv4 loopback. Put the proxy on the same machine, where `127.0.0.1` reaches the host service. A container's own loopback usually points inside the container. Bloodpact leaves DNS, certificate renewal, firewalls and routing to you.

## Example with Caddy

For a DNS name pointed at this machine, put this site in your Caddyfile and reload Caddy. Replace the example domain everywhere.

```caddyfile
approve.example.org {
    reverse_proxy 127.0.0.1:7790 {
        flush_interval 100ms
    }
}
```

[Caddy's HTTPS guide](https://caddyserver.com/docs/automatic-https) explains certificate issuance and private trust. The short positive [flush interval](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming) passes progress through and preserves cancellation when a client disconnects.

Run on the host from your own account.

```sh
sudo bloodpact host setup --origin https://approve.example.org --port 7790
```

A proxy error before the first setup is expected. Setup starts the service and compares the host identity at both ends before asking you to enroll. If it stops there, fix the route and run setup again. You can change the local port to any free port from 1024 through 65535. Change the upstream port on the proxy to match.

## Requirements for any proxy

- Use a dedicated HTTPS origin, optionally with a port such as `https://approve.example.org:8443`. Supply a hostname, with no path, query, credentials or fragment. [WebAuthn](https://www.w3.org/TR/webauthn-3/) ties the passkey ceremony to the site.
- Forward every path and keep the original `Host` header, including a nonstandard external port. Preserve the browser's `Origin`, cookies and response headers. Leave `Origin` absent when the client sends none.
- Forward request and response bodies unchanged, including binary data and streaming responses. Disable caching, retries, challenge pages and redirects. Pass client disconnects upstream. Allow long requests to stay open for several minutes.
- Avoid logging cookies, bodies, query strings or authorization headers. Limit who can configure this endpoint. The proxy serves the phone UI and can see or change what it displays. Cookies on the same name may reach other ports, so reserve the whole hostname for Bloodpact.
- Keep the local HTTP hop on loopback. `pins` apply to outbound `use` and webhook destinations. They do not change how the phone or client trusts this address.

## Check the connection

Run `bloodpact doctor` on the host. It fetches `/v1/host` locally with the configured Host header and over HTTPS, then checks for identical 64-byte identities. Ordinary diagnosis sends no vault request. Open the same page on the phone too, since the phone may use a different DNS resolver or network.

| Symptom | Check |
| --- | --- |
| Service fails to start | Check for a local port conflict and read the [service log](maintenance.md#diagnose-a-problem). |
| Certificate or connection error | Check DNS and the full certificate chain from each device, including the host itself. Install your private CA in the appropriate trust stores if needed. |
| HTTP 421 | Preserve the original hostname and external port. |
| Something else answers | Check the upstream, any login page in front of the proxy, redirects and caches. |
| Requests time out or continue after cancellation | Check proxy buffering, idle timeouts, retry settings and disconnect handling. |
| Phone says it has no access | Use the browser you enrolled. If its cookie is gone, [enroll again](maintenance.md#phones-and-computers). |

Changing the public origin requires enrolling the phone again and reconnecting joined computers. A local port change alone preserves the public address.

[Return to host setup](../README.md#set-up-a-host)
