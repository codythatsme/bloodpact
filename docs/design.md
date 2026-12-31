# How Bloodpact works

The host is the computer with vault access. Agents can run as the installing user on that computer or as a user who has joined from another computer. A machine is identified by its key. Its name helps the owner recognize the request.

## Follow one request

1. The CLI validates the destination and sends a request. A local CLI uses the service's Unix socket. It verifies the socket owner and connected peer against the root-installed UID. The service checks the connecting user's identity. A joined CLI uses the authenticated machine protocol below.
2. [The gate](../pkg/host/gate.blood) checks the caller's role and short-term limits. The host obtains metadata through the [provider](providers.md). A title must resolve unambiguously. For `use` the saved origin must match the HTTPS scheme, host and port. The provider sees lookups before approval.
3. The host checks for an applicable reuse window. Otherwise it creates a single-use [challenge](../pkg/core/approval.blood) with a three-minute lifetime. The signed data covers the requesting machine, action, binding to the login, field selection, request details and reuse choice. A new login's password stays off the phone. A long request is visibly marked when the page omits part of it.
4. The owner uses Face ID or Touch ID on the approval page. The host checks the WebAuthn assertion, including the origin, challenge, registered credential and user verification. A webhook can alert the owner. Its response cannot authorize a request.
5. Before release the host reopens the active connection, checks the item and field mapping again and verifies that the caller is still entitled to a result. For `give` it delivers selected values to the requesting computer. For `use` it fills the request on the host and sends it without following redirects. For `create` it checks for a duplicate title and submits the new login once.

An approved operation can have external effects. Ending a window, killing the caller or removing a client can stop work that has yet to be sent. They cannot undo a login creation, an HTTPS request already received, a copied password or an issued session.

## Authorization

- Local programs running as the owner can list, request, invite and remove machines. Only local administrative commands may enroll phones, replace the provider connection or change service settings. Joined machines can request access, view inventory and ordinary usernames, revoke their own windows and leave. They cannot change host administration.
- Choosing **Approve** authorizes one pending action. **Approve for 15 minutes** opens a window on that computer for that connection and login. `give` binds the resolved field set, across commands, destinations and purposes. `use` binds the HTTPS origin, across paths, methods, bodies and supported fields. `create`, `join` and `test` always require individual approval.
- Each computer has one waiting slot, its own reuse windows and short-term [request limits](providers.md#limits-and-provider-usage). All share the provider's capacity. Windows and pending prompts are in memory. A successful reconnection to a provider invalidates outstanding vault approvals.
- Enrollment requires a time-limited code shown to the administrator. Up to three registrations are supported. [Authenticator policy](../pkg/core/approver.blood) excludes the known 1Password authenticator independently of the active vault. An authenticator identifier alone cannot prove where a passkey is stored. Passkeys may sync to other devices. Protect those devices too.

## Trust boundaries

**Host and administrator.** The service runs as a dedicated system user. The provider credential and machine-facing host keys are sealed at rest. The wrapping key and configuration belong to root and are readable by the service group. An administrator or compromised service can access vault credentials. Use a dedicated vault. Other software signed in to the password manager can provide another route to it.

**Requesting user.** Any process running as that user can act in that user's name. Programs can copy a joined machine's private key and use it elsewhere. A client receiving a `give` can retain the actual value. A `use` response can expose a session cookie or a transformed copy of the secret. Output filtering and clipboard expiry reduce accidental exposure. They cannot contain a malicious recipient.

**Approval page.** The operator of the HTTPS endpoint can read or change the page, including the details it shows before a signature. Trust the proxy and reserve the entire hostname. The enrolled browser's cookie permits viewing and denying requests. Cookies can be sent to other ports on the same hostname. Keep agents away from this address's DNS, certificates, proxy configuration and content. Check the machine, login, requested fields and website every time.

**Notifications and logs.** Login titles, websites, usernames, machine names and request templates are metadata. Keep secrets out of them. The [notification guide](notifications.md) explains how to minimize what an alert reveals. See [privacy and terms](privacy-and-terms.md) for the full data flow.

## Messages between a machine and the host

Joined computers send sealed messages to `POST /v1/ask` inside HTTPS. The reply streams on the same connection. An intermediary can observe the machine public key, timing and approximate sizes, delay messages and terminate connections. The approval page uses a separate web flow.

```
question  machine key[32] | signature[64] | sealed( machine key[32] | reply key[32] | JSON )
          signature over "bloodpact question 1\n" | host sign key | machine key | sealed
answer    0x0A every 15 s while waiting, then 0x01 | signature[64] | sealed( JSON )
          signature over "bloodpact answer 1\n" | SHA-256(sealed question) | sealed
code      "1" + base64url( secret[16] | SHA-256("bloodpact host 1\n" | sign key | seal key)[0..16] )
```

- [The wire implementation](../pkg/core/wire.blood) pads JSON to a multiple of 256 bytes. Each request includes a timestamp and a host startup identifier. A wrong startup identifier or clock difference over 120 seconds yields a signed `late` response and one retry with the host's values. The host rejects replays. An unsigned HTTP 401 alone never proves removal.
- A join code contains a fingerprint of the host keys. It lasts ten minutes and binds to the first machine key to use it. A retry with that key can finish an interrupted join. A denial ends the invitation. Check all eight comparison characters on the new computer's own screen.
- [Names](../pkg/core/machine.blood) use Latin letters and a limited set of punctuation. Comparison ignores case, accents, spaces and punctuation and folds common lookalikes. The phone warns when a recently removed name is reused.
- Removing a client takes effect in memory immediately. If saving the list fails, the command reports the error. Resolve the storage problem before restarting. If the host keys or machine list are damaged, the host refuses remote requests. Local use may still work.

## Host installation

The [setup command](../pkg/app/setup.blood) runs via sudo from the installing owner's account. A fixed environment and embedded [installer](../pkg/app/install.sh) control privileged changes. [Platform functions](../pkg/app/platform.sh) create the service identity and configure launchd or systemd. The provider verifies its own helper. The service listens on IPv4 loopback. The owner controls [HTTPS exposure](address.md).

Setup stages the executable and settings, checks the copied binary's digest, tests existing service files and checks the running build after installation. It can recover from an interrupted transaction. A successful local start is followed by independent HTTPS and phone checks. A failed external check leaves a running installation that can be resumed. On first setup the phone test must pass before the credential prompt.

## Implementation dependencies

The application uses [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28), an early toolchain. Signing, sealing and hashing use libsodium, passkey signature verification uses HACL* P-256, and HTTPS uses system libcurl. The [build guard](../tests/guard/main.blood) restricts native code, system access in the decision layer and direct use of Blood's cryptography or TLS. Test-only settings belong to `pkg/trial` and are excluded from the installed program.

[Build and test](build.md) · [Operate or repair](maintenance.md) · [Roadmap](roadmap.md)
