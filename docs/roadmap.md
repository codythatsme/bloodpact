# Bloodpact roadmap

## First beta

A new owner should be able to install one program, enroll their phone, connect a dedicated vault and approve a disposable login. A client should be able to join without installing a vault tool or changing system services.

| Area | Scope |
| --- | --- |
| Host and client | macOS 15+ on Apple silicon, Linux x86-64 and Linux ARM64 with glibc 2.28+ and TLS-enabled libcurl 7.64.0+. Linux hosts use systemd. |
| Install | Verified archives for all three targets, Debian and RPM packages for both Linux targets, and a generated Homebrew formula. [Availability depends on published releases.](install.md) |
| Network | Configurable loopback port and a stable owner-managed HTTPS origin. |
| Vault | One active 1Password service account and one dedicated vault. A compiled [provider contract](providers.md) and a test-only read-only keyring. |
| Approval | iPhone with Face ID or Touch ID. One request or a 15-minute reuse window. Optional webhook notifications. |
| Agents | `bloodpact-secrets` in the detected Claude Code and Codex skill folders. `bloodpact skill` prints the full instructions for other agents. |

### Before public distribution

- Run [the release matrix](build.md#release-process) on all three native runners. Verify each fresh installation, update and removal using the exact release artifacts.
- Exercise enrollment, a denied request, a single delivery, reuse, revocation and join on an actual iPhone with a dedicated 1Password test vault. Include a read-only account and an empty vault.
- Validate the public manifest signature and an unauthenticated download on a clean computer. Test the published formula in a clean tap.
- Review the host, provider, approval page, packaging and update trust boundaries independently before recommending production credentials.

## After the first beta

| Work | What should change |
| --- | --- |
| Mac installer | Sign the binary and installer with Developer ID and verify Apple notarization. |
| More password managers | Implement additional compiled providers using the existing contract. Choose the provider locally during setup. Keep agent commands independent of the choice. |
| More authentication methods | Add provider-owned sign-in flows, including typed interaction steps for methods that require a browser or renewal. Keep ambient desktop credentials out of the service. |
| Approval devices | Test Android, other browsers and alternative authenticators. Adopt platform-neutral terminology alongside verified device guidance. |
| Per-machine policies | Let the owner narrow which logins and operations a computer may request. Today every joined computer can request any eligible login. |
| Approval duration | Offer owner-controlled reuse policies. Document the effective scope on the approval page. |
| International machine names | Broaden script support while protecting against invisible characters, lookalikes and misleading direction changes. |
| More install targets | Evaluate OCI images and Compose for hosts, Windows clients and Intel Macs against demand. Each needs its own installation, trust and update tests. |
| Agent integrations | Consider configurable destinations or additional agents after the fixed Claude Code and Codex integrations. |
| Provider usage | Add opt-in reporting where the provider has reliable usage data. Keep quota policy specific to each provider. |

[Start here](../README.md) · [Design](design.md) · [Build and release](build.md)
