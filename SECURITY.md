# Security

Please report vulnerabilities privately through this repository's **Security** tab when private reporting is available. If it is unavailable, contact the maintainer privately to arrange a secure channel before sharing details. Keep credentials, machine keys, invitation codes and private logs out of issues and reports.

Include the Bloodpact build from `bloodpact --version`, operating system, affected role and the observed impact. Use disposable credentials and redact identifying information.

This is a small project. There is no bounty or promised response time. Security fixes target the latest release.

## Trust boundaries

- **Host.** The administrator and service can access the vault directly. Use a [dedicated vault](docs/install.md#connect-1password) and keep other password manager sessions off agent machines.
- **Requesting computer.** Any process running as the owner or a joined user can ask for access. It can copy a client key, keep delivered values or reuse a session returned by a website. Output filtering and clipboard expiry offer limited protection.
- **Approval page.** The HTTPS proxy can change what the phone displays. Reserve the entire hostname, including other ports, and keep agents away from its DNS, certificates and proxy settings. The browser cookie allows viewing and denying requests. Protect every device that can use the synced passkey.

Review [what an approval allows](docs/install.md#what-an-approval-allows), [what gets logged or shared](docs/privacy-and-terms.md) and [what to do if a device goes missing](docs/maintenance.md#phones-and-computers).
