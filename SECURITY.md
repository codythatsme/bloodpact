# Security

Please report vulnerabilities privately through this repository's **Security** tab when private reporting is available. If it is unavailable, contact the maintainer privately to arrange a secure channel before sharing details. Keep credentials, machine keys, invitation codes and private logs out of issues and reports.

Include the Bloodpact build from `bloodpact --version`, operating system, affected role and the observed impact. Use disposable credentials and redact identifying information.

This is a small project. There is no bounty or promised response time. Security fixes target the latest release.

## Trust boundaries

- **Host.** The administrator and service can access the vault directly. Use a [dedicated vault](docs/address.md#connect-1password) and keep other password manager sessions off agent machines.
- **Requesting computer.** Any process running as the owner or a joined user can ask for access. It can copy a client key, keep delivered values or reuse a session returned by a website. Output filtering and clipboard expiry offer limited protection.
- **Approval page.** The HTTPS proxy can change what the phone displays. Reserve the entire hostname, including other ports, and keep agents away from its DNS, certificates and proxy settings. Viewing and denying requests require the browser cookie. A passkey can restore the cookie through **Unlock requests**. Approval requires its own passkey check. Protect every device that can use the synced passkey.

## What an approval allows

- **Without approval**, programs running as the owner or a joined user can see titles, types, websites and ordinary usernames. Every joined computer can request every eligible login.
- **`give`** delivers real values to a command's input, environment or clipboard. **`use`** sends an HTTPS request from the host to an origin saved on that login. The caller gets the response, which may include a working session. **`create`** saves a login after individual approval.
- **Once** covers one request. **15 minutes** lets the same computer reuse the login. For `give`, the same fields can go to another command or destination. For `use`, any path, method or supported field at that origin is allowed.
- **`bloodpact revoke`** closes all windows on the host, or just that computer's windows on a client. Delivered values and existing sessions remain usable. [Remove lost devices](docs/maintenance.md#phones-and-computers) separately.

See [privacy and terms](docs/privacy-and-terms.md) for what gets logged or shared.
