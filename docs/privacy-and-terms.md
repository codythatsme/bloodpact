# Privacy and terms

## Privacy

The program sends nothing to the people who make it. There is no account, no counting and no crash report.

What it handles stays between:

- **your own computers:** the host keeps a log of what was released, when, to which computer, and to which site. It never has a
  secret in it. Only an administrator of the host can read it;
- **1Password**, which the host asks for the login you approved, through 1Password's own command line tool;
- **whatever carries your phone's page**, such as Tailscale;
- **the notification service you chose**, if any. It gets the login's title, the computer's name, for a `use` the
  website, and a link, and never a secret;
- **the website** a login is sent to, after you approved it.

`sudo vault-approval host uninstall` deletes everything the host kept.

## Terms

- The program is free software under the [MIT licence](../LICENSE). It comes without any warranty, and nobody is liable for
  what it does or fails to do.
- It isn't made by 1Password or connected with them. 1Password is not a party to these terms, makes no warranties with respect
  to this program, and is not liable for it.
- You need your own 1Password account. 1Password's own terms apply to it and to its command line tool, which isn't part of this
  program. Don't reverse engineer 1Password's parts.
