# ![Bloodpact](docs/images/pinky-promise.png)

Let an agent use a password with your approval. The agent names a login and a destination. You check the request on your iPhone, then approve with Face ID or Touch ID, or deny it.

One computer runs the **host**. It connects to a dedicated 1Password vault and serves the approval page. Run the same `bloodpact` program on that computer or on up to 16 computers you invite.

**First beta · use disposable accounts while testing.** Both roles target Apple silicon Macs running macOS 15 or later and Linux x86-64 or ARM64 with glibc 2.28+ and TLS-enabled libcurl 7.64.0+. Linux hosting requires systemd. [Choose an installer or build from source](docs/install.md). Until there's a published build, use the source instructions.

[Set up a host](#set-up-a-host) · [Join a host](#join-a-host) · [Try it](#try-it) · [Connect an agent](#connect-an-agent)

## Set up a host

Use a computer you trust that will be awake whenever you need approvals. Quit agents before setup. You need administrator access and three things.

1. **A dedicated HTTPS name.** Forward it to `http://127.0.0.1:7790` on this computer. Your host, phone and any invited computers must be able to open it. A private network works. [See a reverse proxy example](docs/address.md).
2. **An iPhone with Face ID or Touch ID.** Use the same browser to enroll and approve. Keep the passkey away from computers your agents control.
3. **One dedicated 1Password vault.** Start with a disposable login titled `Demo`. Give a [service account](https://www.1password.dev/service-accounts/get-started) read access to that vault alone. Add write access only if you want agents to create logins. Leave other permissions and environments off. The token can read the vault directly. Never give it to an agent or save it in that vault.

After [installing the program and host prerequisites](docs/install.md), run this from your own account.

```sh
sudo bloodpact host setup
```

For a source build use `sudo ./build/bloodpact host setup`. You can also supply the address and local port up front.

```sh
sudo bloodpact host setup --origin https://approve.example.org --port 7790
```

Setup installs a background service, checks the address reaches this exact host and shows a QR code. Enroll your phone, approve the harmless test, then paste your service account token at the hidden prompt. If you stop, run setup again to resume. Allow eight seconds between approval prompts.

**Bookmark the approval page.** Open it to see pending requests. For alerts, run `sudo bloodpact host notifications` or follow the [webhook recipes](docs/notifications.md).

## Join a host

You only need the [client executable and its runtime dependencies](docs/install.md), network access to the host and an invitation. A user-local install works without administrator access. The password manager stays on the host.

1. On the host, run `bloodpact invite "Linux box"`. Choose a distinct name for the new computer.
2. Within ten minutes, run the printed command in your own terminal on the new computer. To keep the code out of shell history, run `bloodpact join https://approve.example.org` with your host's address and enter the code at the prompt.
3. Compare **all eight characters** on the computer's screen with the phone before approving the join. Only approve a join you started. If disconnected, retry the same invitation within its lifetime.
4. On the new computer run `bloodpact doctor`, then [try a request](#try-it).

## Try it

Open the approval page first. Run these from your own account on either computer.

```sh
bloodpact status      # expect ready
bloodpact test        # deny this request to check that nothing proceeds
```

Wait eight seconds after denying the test. Look up the disposable login, then choose **Approve** on the phone when the delivery request appears.

```sh
bloodpact list Demo
bloodpact give --title Demo --for "Check local delivery" -- /usr/bin/grep -q . &&
  echo "Received a nonempty password"
```

The last command checks for a nonempty password on standard input. A successful check prints only the confirmation. For connection problems, run `bloodpact doctor`. On the host, `bloodpact doctor --provider` also makes a live inventory request.

## Connect an agent

Run `bloodpact skill --install` as the user who runs Claude Code or Codex on each computer. It installs `bloodpact-secrets` in detected agent folders and prints a line you can add to your agent instructions. Other agents can read `bloodpact skill`. [See the full instructions and examples](skill/bloodpact-secrets/SKILL.md).

## What an approval allows

- **Without approval**, programs running as the owner or a joined user can see titles, types, websites and ordinary usernames. Every joined computer can request every eligible login. Put only appropriate items in this vault.
- **`give`** delivers real values to a command's input, environment or clipboard. Trust the receiving program and computer. **`use`** sends an HTTPS request from the host to an origin saved on that login. The caller gets the response, which may include a working session. **`create`** saves a login after approval.
- **Once** limits approval to one request. **15 minutes** allows the same computer to reuse the login. For `give` the same set of fields can go to another command or destination. For `use` any path, method or supported field at that origin can be used. Choose once if that scope is too broad.
- **`bloodpact revoke`** closes all windows on the host, or that computer's windows when run on a client. Delivered values and existing sessions remain usable. Remove a lost computer with `bloodpact remove "Linux box"` on the host, rotate exposed credentials and sign out active sessions.

Trust the host administrator, the HTTPS endpoint serving the approval page and every device that can use your passkey. Access through another signed-in password manager can bypass Bloodpact. Read the [trust boundaries](docs/design.md) and [privacy and terms](docs/privacy-and-terms.md) before using real credentials.

## More

[Install](docs/install.md) · [Network setup](docs/address.md) · [Notifications](docs/notifications.md) · [Repairs and removal](docs/maintenance.md) · [Providers](docs/providers.md) · [Build and release](docs/build.md) · [Roadmap](docs/roadmap.md)
