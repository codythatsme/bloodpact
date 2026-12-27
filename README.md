# Vault Approval

Lets AI agents use logins from your 1Password without handing them the vault. Each time an agent needs a secret, your phone shows which one, for what and from which computer, and nothing is released until you say yes with Face ID or a fingerprint.

It is a small personal project, written in a language that is still very young, and nobody outside the project has audited it. Read [Limits](#limits) before you trust it with anything. It isn't made by 1Password or connected with them.

## How it works

Everything is one program, `vault-approval`. A Mac that is always on is the **host**: a service there holds the 1Password access. Agents on it run the command, which asks the service. Any other computer you let join is a **machine**: the same command there asks the host over the network.

When an agent asks for a secret, the host sends you a notification. Tapping it opens a page that shows exactly what is asked. Your approval signs that one request with a passkey that only your phone has. The host checks the signature, and only then reads that one login from 1Password.

There are two ways for an agent to use a login.

| | `give` | `use` |
| --- | --- | --- |
| What happens | Puts a secret into a command, its environment or the clipboard | Sends a web request with the secret filled in |
| Works for | Anything, including signing in with a browser | APIs and simple sign-ins |
| Where it can go | Wherever the agent says. The phone shows the agent's own words | Only websites saved on that login in 1Password |
| Can the agent see it? | It isn't shown it and is told not to look, but it could | No, unless the site sends it back in an unusual form |

## Set it up

You need:

- **A Mac that is always on**, with an M1 or newer and macOS 15 or newer, and an account on it that is an administrator. Your agents have to run in that account too, because the host answers no other.
- **An iPhone** with Face ID or Touch ID. An Android phone should work too, but nobody has tried a real one yet.
- **1Password**, with the right to make a service account. On an individual plan you have it, on a family plan the organizer does, and in a team its owners and admins do.
- **1Password's command line tool** on the Mac: [download it](https://1password.com/downloads/command-line/), or `brew install 1password-cli`.
- **An https address for the Mac** that your phone can open. [Tailscale](https://tailscale.com/download) on the Mac and on the phone gives you one, and is free for personal use. An address of your own works too: see [docs/address.md](docs/address.md).

Quit your agents first. Until this is done, a program that runs as you could take your phone's place, and nothing here can stop a hostile one that already runs as you while you type your password.

Use [GitHub CLI](https://cli.github.com) with access to this repository. In a new, empty folder in Terminal on the Mac, run the following commands together.

```sh
repo=codythatsme/vault-approval &&
tag=$(gh release view -R "$repo" --json tagName --jq .tagName) &&
gh release download "$tag" -R "$repo" -p vault-approval-macos-arm64.tar.gz &&
gh release verify-asset "$tag" vault-approval-macos-arm64.tar.gz -R "$repo" &&
tar -xzf vault-approval-macos-arm64.tar.gz &&
sudo ./vault-approval/vault-approval host setup
```

`sudo` asks for the Mac's password and shows nothing while you type it. The download is [verified](#check-the-download) before it is unpacked.

Setup asks for the address, installs a service with a user of its own, sets up your phone and sends it a test, and then helps you make the key to one vault. If anything goes wrong or you stop it, run that last command again and it carries on.

After that:

1. In 1Password, move the logins that agents may use into the new vault.
2. `vault-approval skill --install` tells Claude Code and Codex how to use this.
3. Connect something that rings your phone, such as Home Assistant, ntfy or a chat app: see [docs/notifications.md](docs/notifications.md). Without it, open the page on your phone to see what is waiting.

Your passkey is kept by your phone's password app. On an iPhone, Apple also puts it on your other devices with the same Apple Account, so those can approve too.

### Check the download

GitHub signs a record of each immutable release, including its tag, commit and files. `gh release verify-asset` checks the archive against that record. This verifies which bytes were published. You still have to trust the repository and its build workflow.

## Everyday use

```sh
vault-approval status    # ready, or what is wrong
vault-approval --version # the version and commit of this executable
vault-approval status --build # the running host’s status, version and commit
vault-approval list      # titles, types and websites; no approval, no secrets
vault-approval username --title TITLE    # that login's username; no approval
vault-approval test      # an approval that releases nothing
vault-approval revoke    # end every 15-minute window now, and stop what is still under way in one
vault-approval skill     # the instructions for agents
sudo tail -20 /private/var/db/org.local.vault-approval/vault-approval.log    # what was used, when and where; never a secret
```

The host's own address, without anything after it, shows what is waiting for you. Your phone can open it once it is set up, in the same browser. Add it to your Home Screen to find a request whose notification you missed. After you set up the phone again, add it again.

`vault-approval skill --install` tells Claude Code and Codex where their instructions are, and prints one line for you to add to `CLAUDE.md` or `AGENTS.md`. For any other agent, tell it to run `vault-approval skill`.

## Other computers

### Adding one

1. Put the program on it, somewhere on its `PATH`, called `vault-approval`. For Linux (x86-64, glibc 2.28 or newer, with libcurl):

   ```sh
   repo=codythatsme/vault-approval &&
   tag=$(gh release view -R "$repo" --json tagName --jq .tagName) &&
   gh release download "$tag" -R "$repo" -p vault-approval-linux-x64.tar.gz &&
   gh release verify-asset "$tag" vault-approval-linux-x64.tar.gz -R "$repo" &&
   tar -xzf vault-approval-linux-x64.tar.gz &&
   sudo install vault-approval/vault-approval /usr/local/bin/
   ```

   For a Mac, use the file from [Set it up](#set-it-up), and `sudo mkdir -p /usr/local/bin` before the last command.
2. On the host: `vault-approval invite "Linux box"`. It prints one command, which works for 10 minutes and for one computer. A name has Latin letters, digits, spaces and a few signs, and no two may look alike.
3. Run that command on the new computer, in a terminal of your own. It shows eight characters.
4. Your phone shows **Linux box**, with the type **New computer**. Compare the eight characters with the new computer's own screen, not with what an agent tells you. If an agent ran the command, `vault-approval status` there shows them too. Then approve.
5. On the new computer: `vault-approval skill --install`.

If the connection breaks during step 3 or 4, run the same command again within the 10 minutes. It doesn't ask again if you had approved already.

### What it can do then

- **Without asking you:** see the titles, types and websites in the vault, and look up usernames, one at a time.
- **With your approval:** `give`, `use` and `create`, with any login in the vault. The notification and the page name the computer.
- **Never:** let in or remove another computer, or change the vault, the notifications or the phone. Those only work on the host.

With `give`, the secret goes to the computer that asked. With `use`, the host sends the web request, so `localhost` in an address means the host, and the computer that asked only gets the reply.

Each computer has its own 15-minute windows, its own limits and its own request waiting for the phone, so one can't use up or block another's. In five minutes a computer can ask for approval 6 times, and for 30 lists, 30 usernames and 120 requests inside a window. At most 16 can join.

1Password itself allows an Individual or Families account 1,000 requests a day. A list takes 2 of them, a username 3, and a `give` or `use` 4. All other computers together get 600 a day, in equal shares, so the host always has the rest.

### Looking after them

```sh
vault-approval machines              # on the host: who joined, when, and when each was last used
vault-approval remove "Linux box"    # on the host: it can't ask any more, from this moment
vault-approval leave                 # on the machine: the same from its side, and deletes its key
```

Either way your phone says that the computer can no longer ask. If you didn't remove it yourself, don't let anything join. `revoke` on a machine ends only its own windows. On the host it ends everyone's.

The host and its machines are updated separately. If their versions differ, `vault-approval status` on the machine says which one to update.

If a computer lost its own file, for example because it was set up again, `remove` it on the host and invite it again. Your phone then says that the name was used before, because a computer that joins again has a new key and can't be told from another one. If you didn't start this yourself, choose Deny.

### If a computer is lost, or you no longer trust it

1. On the host, run `vault-approval remove NAME`. That ends its windows and whatever it was waiting for.
2. Change every password and key that it was given, or that an agent on it saved. This lists them, and also what it used:

   ```sh
   sudo grep "| Linux box |" /private/var/db/org.local.vault-approval/vault-approval.log | grep -E "released|created|sent"
   ```
3. A line with `sent` was a `use`. It didn't get that password, but the reply may have held a session that still works. Sign out of all sessions on that site.
4. Take the computer off your network.

It still knows the titles and usernames that it has seen.

## What protects what

- The service runs as its own user, `_vaultapproval`. Its 1Password token opens one vault only and is sealed in a folder that other users can't read.
- The approval is a passkey signature over the computer that asks, the login, address, method, body and time limit. It works once and expires after 3 minutes, also when the Mac was asleep in between. If a request is too long to show in full, the page says how much isn't shown, right above the buttons.
- The host refuses a passkey that is stored in 1Password itself, because agents' computers often have 1Password too.
- With `use`, a login can only go to websites saved on it in 1Password. Redirects aren't followed. Every site needs a certificate that macOS trusts and that hasn't been revoked, unless you named the exact certificate of your own device in the settings.
- A machine signs every question with a key that it never sends to anyone. The host knows it by that key, not by its address or name. A copied question is refused.
- Questions and answers between a machine and the host are sealed end to end, inside HTTPS. Whoever carries them can see which machine asks, when, and roughly how much is sent. They can hold it up or block it, and no more.
- A notification is only a doorbell. Nothing in it can approve anything, and it never has a secret in it.

## Limits

- The program is written in [Blood](https://github.com/anomalyco/blood), which is an early pre-alpha. A bug in the language could crash the service, or worse. Blood's own cryptography and TLS are unaudited, so they aren't used: sealing and hashing are libsodium's, the passkey check is HACL*'s, and HTTPS goes through the system's own libcurl.
- Any program that runs as you, on the host or on a computer that joined, can list the titles, types and websites in the vault without approval, and look up usernames, at most 30 in 5 minutes. Don't put a secret in a title or a username.
- With `give`, the command or page receives the real value. Anything that runs as you at that moment could read it.
- With `use`, the agent gets whatever the site returns, including a session cookie. That session works until it ends. A site that returns the secret in an unusual encoding could get it past the hiding.
- **The page on your phone isn't sealed end to end.** Whatever serves its HTTPS, such as Tailscale, handles what the page shows: the login's title, the website, the request and the reason. It never has the password.
- A hostile program that runs as you could reroute the page and show you a misleading one. It still couldn't approve anything without your phone. Check the computer, login and site before you approve, and never approve a join that you didn't just start.
- A machine's key is in a file that only its user can read: `~/.config/vault-approval/host.json`, or on a Mac `~/Library/Application Support/vault-approval/host.json`. A program that runs as that user could copy it and ask in that computer's name from elsewhere. It would still need your approval for every secret.
- Someone with the host's admin password can read the 1Password token. That includes a hostile program that already runs as you while you type that password.
- A phone can see what is waiting because its browser keeps a cookie. Browsers send it to every port of the same name, so don't let agents serve https pages under the host's own name. Whoever got that cookie could see what is waiting and say no to it, but not approve.
- If 1Password's own app or `op` is signed in on the same computer, that is a way round this one.

## Change, update and repair

Run these commands from your own account on each computer. Use GitHub CLI signed in to an account with access to this repository.

```sh
vault-approval update --check   # this computer, the running Mac host and the latest release
vault-approval update           # install on this computer only
```

`--check` only reads release metadata and status. An offline Mac is shown as unavailable. On a joined computer you can still update the local program. Run the update on the Mac itself to change what the phone sees. Finish pending approvals first.

The updater verifies the signed GitHub release and the archive for this computer before unpacking it. On the host, it asks for administrator authorization and runs setup. Setup checks the existing files, restarts the service, and restores the previous installation if the service fails its health or build check. On other computers the updater replaces a directly installed executable in `~/.local/bin` or `/usr/local/bin` in one rename. Joined computers stay joined. For other installation locations, use the original installation method.

### Change or repair the Mac host

Most of these commands need the computer's password. Face ID alone can release a login or let a computer join, but never change who approves, the address, the vault or the notifications.

```sh
sudo vault-approval host setup                  # checks everything, and repairs what it can
sudo vault-approval host setup --change FILE    # changes a setting, see below
sudo vault-approval pair                        # gives it the token of another vault
sudo vault-approval enroll                      # sets up one more phone, three at most
sudo vault-approval enroll --replace            # sets up a phone in place of all others, for when one is lost
```

**To change a setting,** put it in a file such as `{"name": "Studio"}`. Setup shows what changes and waits for you. A new value takes the place of the whole old one. `null` takes a setting away. There are five:

| Setting | What it is |
| --- | --- |
| `name` | What the phone calls the host |
| `origin` | The address of the phone's page. A new one means setting up the phone again |
| `notify` | What rings your phone: see [docs/notifications.md](docs/notifications.md) |
| `pins` | Certificates to trust for `use`, such as your router's own: `{"router.home:443": "SHA-256 in small letters"}` |
| `port` | Where the host listens on the Mac itself, 7790 if you don't change it. If your address isn't Tailscale's, whatever serves it has to use the new one too |

For the SHA-256 of a device's certificate: `openssl s_client -connect router.home:443 </dev/null | openssl x509 -outform DER | shasum -a 256`

### If a file is damaged

Setup says which one it is, and nothing changes until it is mended. Files are in `/private/var/db/org.local.vault-approval`, unless it says otherwise. To delete one, use `sudo` and its whole path, for example `sudo rm /private/var/db/org.local.vault-approval/host.sealed`.

| File | What to do |
| --- | --- |
| `account.sealed`, the 1Password token | `sudo vault-approval pair`, with a new token |
| `passkeys.json`, the phones | `sudo vault-approval enroll --replace` |
| `host.sealed` or `machines.json`, what the host knows of other computers | Delete it, then run setup. Every other computer has to `leave` and join again |
| `config.json`, the settings, in `/Library/PrivilegedHelperTools/org.local.vault-approval` | Delete it, then run setup and give the address that the Mac had. Everything else you had changed, such as `notify`, has to be set again |
| `wrapping.key` in the same folder, which seals the others | Delete it, then run setup. It asks for a new token, and every other computer has to `leave` and join again. If nothing rings your phone, also run `sudo vault-approval enroll`, or the phone can't see what is waiting |

If nothing answers at all, the log says why: `sudo tail -20 /private/var/db/org.local.vault-approval/vault-approval.log`

## Stop or remove it

To stop all access at once, from anywhere, revoke the service account on [1password.com](https://start.1password.com/developer-tools/active).

To remove it, run `sudo vault-approval host uninstall` on the host. It removes everything it had put on the Mac and says what is left for you: revoking the service account, deleting the passkey on your phone and giving up the address. On each other computer, run `vault-approval leave` and delete the program. If you had told your agents about it, also delete the `secrets` folder in `~/.claude/skills` and `~/.codex/skills`, and the line in their notes.

## Releases

Use a [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/) for the PR title and squash with that title, or use the same format for commits pushed directly to `main`. For example, `fix(phone): shorten the approval buttons` ships a patch. A change to a visible screen needs a release even if it only changes words.

Each push to `main` checks all commits since the last published release. The largest change wins.

| Change | Release |
| --- | --- |
| `!` after the type or scope, or a `BREAKING CHANGE:` footer | Major |
| `feat` | Minor |
| `fix`, `perf`, `revert` | Patch |
| `docs`, `test`, `refactor`, `chore`, `style`, `build`, `ci` | None on their own |

The first release is `v0.4.0`. GitHub Actions uses git-cliff to calculate the version and write release notes. The build embeds the version and exact commit in both programs. The release job tests the archives on macOS and Linux before publishing those same files and tagging the tested commit. Leave immutable releases enabled. Only the publishing job has write access. A failed build leaves its changes for the next run.

## Build it

`./build.sh` checks, builds and tests everything on a Mac, which takes about 5 minutes. It needs Node, Apple's command line tools and exactly version 0.0.22 of [Blood](https://github.com/anomalyco/blood). For the Linux program it downloads zig once, 54 MB, and checks its hash. It never contacts 1Password or a host that is installed. Then `sudo ./build/vault-approval host setup` installs what it made.

| Folder | What is in it |
| --- | --- |
| `pkg/core` | Every decision, without access to files, network, clock or programs |
| `pkg/host` | The service: its socket, the door for other computers, the phone's page, 1Password and sending requests |
| `pkg/app` | The commands, what happens with a secret, and setup. `install.sh` is root's part of that |
| `pkg/native`, `pkg/sodium`, `pkg/p256` | The only C code: HTTPS, a few system calls and two libraries |
| `pkg/trial` | The program for the tests, with settings from a file. Never install it |
| `skill` | The instructions for agents |
| `tests` | They run the whole thing against a made-up 1Password, phone, website and Mac |

On Linux or a Mac, pick a test run to suit the change. Both commands run the selected tests every time and reuse unchanged compiled code.

| Command | What it runs |
| --- | --- |
| `./build.sh --unit` | Core decisions, the two C libraries and the guard rules. No application builds or test servers |
| `./build.sh --blood-only` | Checks and all Blood tests, including real network timeouts and child processes. Builds each program once in `build/untested` |

Add `-k TEXT` to pick tests by name or `--slowest 5` to see where the time went. The full Mac build still runs every group.

To rerun the tests against the same helpers, use `SOURCE_DATE_EPOCH=0 BLOOD_NO_VERDICT_CACHE=1 blood test --timeout 60`. Rebuild with `./build.sh --blood-only` after changing the programs.

The network tests use local sites. Run `SOURCE_DATE_EPOCH=0 LIVE_CERTIFICATES=1 BLOOD_NO_VERDICT_CACHE=1 blood test -k 'an unknown, self-signed'` to also try real certificates at example.com and badssl.com.

Node supplies the TLS sites and an independent implementation of the messages between computers. It also runs the end-to-end tests with a phone, other computers and the Mac installer. Run `node tests/integration.mjs TEXT`, `node tests/machines.mjs TEXT` or `node tests/setup.mjs TEXT` to pick those groups by name.

[docs/design.md](docs/design.md) says how it works inside and why.

## Licence

[MIT](LICENSE), except for what other people made, which keeps its own licence: the libraries in `pkg/sodium/vendor` and `pkg/p256/vendor`, and three files of test data. [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES) has the list. See also [Privacy and terms](docs/privacy-and-terms.md) and [Security](SECURITY.md).
