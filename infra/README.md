# Bloodpact infrastructure

These [Alchemy](https://alchemy.run) stacks manage the Bloodpact repository on GitHub and the website's Worker on Cloudflare. A maintainer runs them locally. The [website workflow](../.github/workflows/www.yml) publishes new versions with a token that can only change that Worker.

| Stack | Manages |
| --- | --- |
| [github](github.ts) | Merge rules for `main`, the attribution ruleset, auto-merge, secret scanning, push protection, private vulnerability reporting and the `www-production` environment |
| [website](website.ts) | The `bloodpact-www` Worker, `bloodpact.tech` and the publishing token |

[settings.ts](settings.ts) has the names, required checks and secrets. Everybody needs a pull request to change `main`, including admins. Force pushes and deletion are blocked. A solo maintainer can merge without a second reviewer. Only `Check website` and `Check commit attribution` are required, so wait for the other checks yourself before using auto-merge.

Run `npm run` at the repository root to list the infrastructure commands. They install their dependencies in `infra/` when needed.

## Plan and apply

Use Node.js 22.18 or newer. Sign in to GitHub CLI as an administrator of the repository. The website stack also needs Bloodpact and the [saved state](#state).

```sh
npm run infra:plan
npm run infra:apply -- github
npm run infra:plan -- github
```

`plan` only reads. It compares GitHub's current rules and security settings with the policy, and the Worker with its saved state. Read it before you apply, because `apply` doesn't ask again. The last plan should say `no changes`.

- The repository is pinned by its number. Another one with the same name is refused, and so is a private one.
- Stricter rules on `main` stay in place. If a repair would remove one, the plan stops so that you can add it to the policy.
- **Changing or replacing the Worker can put its placeholder online**, a plain 404. Run the website workflow on `main` right afterwards. Replacing it also changes what the token can publish.

Only require a check in [settings.ts](settings.ts) once its job runs on every pull request. Otherwise nothing can merge.

## Secrets

`npm run infra:secrets` compares the secrets on GitHub with [settings.ts](settings.ts). It shows names and dates. GitHub never returns values.

The website stack sets `CLOUDFLARE_API_TOKEN` in the `www-production` environment. It has the Individual Workers Editor permission for `bloodpact-www`, and only `main` can deploy there. If it may have leaked, revoke it in Cloudflare first.

The stack asks Bloodpact for the login named `Bloodpact Cloudflare provisioner`. Its password is an account-owned token that can create other tokens, so never give it to a workflow. It needs two policies.

| Scope | Permissions |
| --- | --- |
| Entire account | Workers Admin, Account API Tokens Write |
| `bloodpact.tech` only | Zone Read, Workers Routes Write |

## State

Alchemy remembers what it manages in `~/.local/state/bloodpact-infra`. **The files contain the publishing token.** Every checkout on the machine shares them, and only you can read them.

- Back the folder up to encrypted storage after each apply. Never commit it or attach it to a workflow.
- Apply from one machine. To move to another, restore the folder there and remove the old copy.
- The website stack refuses to run without its state. Alchemy would otherwise overwrite the live site and issue a second token. Use `--new` only for a Worker that has never existed.
- Stack and resource names in the code identify what is live. Renaming one replaces it.

Treat `infra/.alchemy/log` as private too.

## Test

`npm run infra:test` checks types and runs every command against simulated services. It needs no account. Run `npm run infra:setup` after changing the lockfile.
