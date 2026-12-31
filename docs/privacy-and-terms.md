# Privacy and terms

## Privacy

Bloodpact has no hosted user account, product telemetry or crash reporting. You control the host. The following systems can still receive or retain information.

- **Host and clients.** The host keeps a protected provider credential, passkey registrations, machine keys and settings. Its service log can contain timestamps, item titles, field names, computer names, website paths, command arguments, reasons and outcomes, even for denied requests. Each joined user has a private key on disk. Programs running as that user can use it.
- **Password manager.** The host uses the 1Password CLI to verify a connection, list inventory and inspect items. Metadata queries happen before approval. A request may therefore contact 1Password even when you deny it. After authorization the host requests the values for delivery or submits a new login. The host's service credential itself grants vault access.
- **Requesting computer.** The agent can see metadata and usernames without approval. A `give` destination receives the actual secret. Clipboard history, process environments, output, other applications and their logs may retain it. Output filtering is best effort.
- **Phone and network.** Your HTTPS endpoint serves the approval page. It can see and change the displayed request, including its purpose and the complete unfilled request template. The browser keeps a cookie for viewing and denying requests. An enrolled passkey can restore that cookie. Approval always requires a separate passkey check. A passkey provider may sync credentials to other devices. Machine requests and replies have separate end-to-end protection inside HTTPS, while timing, machine public keys and approximate sizes remain visible.
- **Notifications.** If enabled, the webhook normally receives the login title, computer name, a link and sometimes a website. You can [customize the body](notifications.md). A webhook response cannot grant approval.
- **Destination services.** With `use`, the saved HTTPS destination receives the filled request from the host. Its response goes back to the caller and may contain usable session credentials. With `-o`, Bloodpact creates or replaces a regular file privately (mode 0600) and refuses symbolic links. Protect any copies, shell redirects, pipes and headers printed by `-i` yourself.
- **Installation and updates.** Download and verification tools contact the distribution, identity and signing services they use. Release checks contact GitHub. Linux host setup may download the verified 1Password CLI directly from the vendor. Building from source may fetch toolchains and dependencies.

[Uninstalling the host](maintenance.md#remove-bloodpact) removes its local service and stored state. You control external logs, backups, browser data, webhook accounts, credentials and active sessions separately.

## Terms

- The program is free software under the [MIT licence](../LICENSE). It comes without any warranty, and nobody is liable for
  what it does or fails to do.
- It isn't made by 1Password or connected with them. 1Password is not a party to these terms, makes no warranties with respect
  to this program, and is not liable for it.
- You need your own 1Password account. 1Password's own terms apply to it and to its command line tool, which isn't part of this
  program. Don't reverse engineer 1Password's parts.
