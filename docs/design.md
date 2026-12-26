# How it is built, and why

For people who want to change Vault Approval or check it. [README.md](../README.md) says how to use it.

## Words

- **Host:** the one computer that holds the access to the vault and asks the owner. It is also a machine for the agents that run on it.
- **Machine:** a computer where agents run, known to the host by a name that the owner approved. Every request comes from exactly one.
- **Owner:** the person whose logins these are, and the only one who can approve.
- **Agent:** a program that asks to use a login. It is never trusted to see a secret.
- **Window:** fifteen minutes in which one machine can repeat an approved request without asking again.

## What it must always do

- **No secret is released without approval.** The approval is a passkey signature over one exact request, checked by the host. Titles, types, websites and usernames are shown without it, because agents would otherwise need two approvals for one sign-in.
- **Face ID alone can release a login or let a machine join. It can't change who approves.** Changing the phone, the address, the vault, the notifications or the trusted certificates needs the computer's password too. Otherwise one signature on a misleading page could hand over the whole vault for good.
- **A notification is only a doorbell.** Nothing in it, and nothing that comes back for it, can approve anything. It never has a secret or an agent's own words. The core knows no service that delivers it: see [notifications.md](notifications.md).
- **Every request names its machine,** in the notification and on the page, and the signature covers it. The page also always says what type of request it is, because an agent can choose a title. Windows, limits and the waiting request are per machine, so one can't use up or block another's.
- **Face ID always means yes to the one request on the screen.** So the page never asks for it just to look. A phone may see what is waiting because it has a cookie from its last approval.
- **The page says when it isn't showing everything.**
- **The real program has no flag, variable or file that weakens any of this.** The tests use a second small program with other settings, `pkg/trial`.

## Cryptography

Blood, the language, is pre-alpha and says that its own cryptography and TLS must not be used in production. So nothing may call `std.crypto`, `pkg/tls` or `pkg/http/tls`, and `tests/guard.mjs` enforces it. Signing, sealing and hashing use libsodium. The passkey check uses the P-256 of HACL*. HTTPS uses the system's own libcurl, and on a Mac the system also has to trust the certificate. C code lives in small packages of its own.

Blood is pinned to 0.0.22. Its main branch is ahead of its releases, so `blood show` from the pinned version is the reference, not the website.

## Messages between a machine and the host

They are sealed end to end, inside HTTPS, so whatever serves the HTTPS sees sizes and times only. `POST /v1/ask`, answered on the same connection:

```
question  machine key[32] | signature[64] | sealed( machine key[32] | reply key[32] | JSON )
          signature over "vault-approval question 1\n" | host sign key | machine key | sealed
answer    0x0A every 15 s while waiting, then 0x01 | signature[64] | sealed( JSON )
          signature over "vault-approval answer 1\n" | SHA-256(sealed question) | sealed
code      "1" + base64url( secret[16] | SHA-256("vault-approval host 1\n" | sign key | seal key)[0..16] )
```

- The JSON is padded with spaces to a multiple of 256 bytes, so its length says little. It holds the same request and reply as the local socket, plus the time and an ID that the host makes at each start. A question with the wrong start ID, or a time more than 120 seconds out, gets a signed `late` answer with the right ones and is asked once more. Repeats are refused.
- Checked in this order: size and host name, signature, known key, time, repeat, limits. Every failure before the time check is the same empty 401. No request with an `Origin` header is accepted. A question that was refused as one too many is refused again later.
- An empty 401 is all that isn't signed, so anyone on the way can send one. A machine never takes it as proof that it was removed.
- The join code carries a fingerprint of the host's keys, so a machine recognises the real host whatever the network does.
- An invite lasts 10 minutes and belongs to the first machine key that uses it, which may retry. Wrong codes don't cancel it. A "no" on the phone does, so nobody can go on ringing it with a code they saw.
- A new computer's key is for one invite. With another code it makes another key. The phone and the new machine both show eight characters made from that key. They are 40 bits, which is enough only as long as nobody has more than minutes to find a second key with the same ones. Four digits were tried on paper and dropped: another key with the same four can be found in under a second.
- Names can be ordinary ("Linux box") and are compared ignoring case, accents, spaces and punctuation. They have only Latin letters, and those that look alike on a phone, such as I, l and 1, count as the same. Otherwise another computer could be called just like the host.
- `remove` counts at once, also if the list can't be saved. Then the command and the log say that it isn't for good yet. The phone is told, because a missing machine is a believable reason for a new join prompt.
- If the host's keys or its list of machines are damaged, only machines are refused, and nothing replaces the damaged file. If the keys are gone, the host makes new ones and forgets its machines, because none could recognise it.
- On the host, `config.json` decides that it is one, and only root can write there. Otherwise any program of the owner's could put a `host.json` in their folder and turn the host into a machine of someone else's.

## 1Password

- Service accounts can't open the built-in Personal, Private, Employee or default Shared vault. So the logins for agents live in a vault of their own.
- One vault for each host, remembered by its ID, so that renaming it is harmless. The token must open that vault and nothing else, or it isn't stored.
- A service account's vault and permissions can't be changed later. That means a new one, and revoking the old one on 1password.com.
- 1Password has no permission that only allows new logins. An account that may save one may also change and delete them.
- The daily limit is for the whole 1Password account: 1,000 requests on Individual and Families plans. All machines other than the host share 600 of them, in equal parts. A request that can only end in `busy` or `rate_limited` is refused before the vault is read. An approved request reads its login by ID the second time, so it costs 4 requests.
- We don't ship 1Password's `op`, because its terms don't allow that. The installer checks 1Password's signature on the one that is here and copies it.

## Other choices

- Agents get their instructions from the program itself (`vault-approval skill`), so the two can't drift apart. `list` reads the vault live, because a copy in the instructions would go stale.
- A request body that is too long to show in full is never cut without a word. The page says how much isn't shown, right above the buttons.
- The program for Linux uses glibc with `BLOOD_CPU=generic`, and loads the system's libcurl when it runs.
- Tailscale Serve passes on a caller that hangs up, also when it is killed, and sends signs of life through as they come.

## Setting up a host

`host setup` is one command for the first time, for carrying on, for updates, for changes and for repairs. It looks at what is there and does what is missing, so whatever went wrong, the answer is to run it again.

It runs as root from the start, through `sudo`, and the program never asks for a password itself. These things keep a program that runs as the owner from using that:

- The only file from the owner's folders that root runs is the program itself. It notes its own SHA-256 before it asks anything, and installs only a file that still has it.
- All that changes the system is `pkg/app/install.sh`, a bash script inside the program. It gets a small fixed environment, and the settings on standard input.
- `op` is copied, and the copy has to be signed by 1Password. Tailscale's program could be anyone's, so it only runs as the owner, and only after `sudo` was told to forget the password.
- In the service's own folder root creates and changes nothing, because it would follow a link that somebody who broke into the service had left there. The service's user does that.
- A settings file is read once. What it changes is shown before anything happens.

What is installed changes in one short step. Before it, the new version has to open the files that are there while the old one still runs. After it, the new version has to answer with what those files mean. If it doesn't, or if anything else goes wrong, the old one is put back. If the run is cut off, the next one puts it back first. Every step can be repeated, `uninstall` included, and a lock that only root can take keeps two runs apart.

The phone comes before the vault. So a setup that was left half done holds no key to anything, and from the moment there is one, the phone guards it.
