# bloodpact.tech

[Blood Web](https://github.com/anomalyco/blood-web) builds the public website in a separate workspace. [The builder](builder/main.blood) wraps [the homepage](home.html) with metadata, fingerprints the styles, script and media, and emits a custom 404. The demo simulates a password request, then lets visitors invite a Linux laptop and a build server to the same Mac host. It runs entirely in the page. It never connects to a vault, asks for a passkey or runs a command.

## Work locally

Use Node 22.18+, Git, tar and Clang 16+ on Linux x64, Linux ARM64 or macOS on Apple silicon. From the repository root, run any of these commands.

```sh
node www/dev.ts build
node www/dev.ts serve
node www/dev.ts check
```

The launcher verifies and caches the Blood and npm archives, then installs the locked dependencies. Run `node www/dev.ts setup` after changing the npm lockfile. The local Worker serves [localhost:4750](http://localhost:4750).

The check runs TypeScript, Blood checks and lint, a static build, Chromium tests and an offline Alchemy deployment. Screenshots go to `www/target/screens/`. Set `BLOODPACT_CHROME` to use a local Chromium executable. Use `BLOODPACT_WWW_DOMAIN=bloodpact.tech` to test canonical links, the sitemap and the social card. Use `BLOODPACT_INSTALLER=1` to test the install command and copy action.

## Publishing

[Publish bloodpact.tech](../.github/workflows/www.yml) checks the build and rehearses publishing on pull requests. Changes to the website on main, a manual run from main, or a successful main release workflow trigger a production build. The installer appears when a stable release contains `install.sh`. Its command must match [the project README](../README.md#install).

Production runs the browser tests and uploads the tested directory. [Alchemy](alchemy.run.ts) publishes that artifact as a new version of the existing `bloodpact-www` Cloudflare Worker. The last step checks live files against the artifact. The infrastructure project owns the Worker, custom domain, and the main-only GitHub environment `www-production`. The account ID is an environment variable. Only the publish step receives a secret scoped to this Worker.

The animation is a four-second Blender render with a WebP still for reduced motion. The social image uses the [README artwork](../docs/images/pinky-promise.png). Fontsource licences are in [public/fonts](public/fonts/). The toolchain and deployment scripts are adapted from [Arrtery](arrtery-LICENSE.txt).
