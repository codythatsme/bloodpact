# Build and release Bloodpact

For published binaries, see [installation](install.md). The compiler, linker and test tools are build dependencies only.

## Build locally

Use a trusted Git checkout on a [supported platform](install.md). Install Git, Bash, curl, tar, OpenSSL, Python 3 and Node.js (CI uses Node 24). The tests run local servers and invoke `/usr/bin/python3` and `/usr/bin/openssl`. Run as a regular user.

- On macOS install Apple's command line tools. Use an Apple silicon shell.
- On Linux use Clang 16 or newer, a C build environment, TLS-enabled libcurl 7.80.0+ for the certificate pin tests, CA certificates, `xz` and standard GNU utilities. On Ubuntu 24.04 start with `sudo apt install build-essential clang curl git openssl python3 ca-certificates libcurl4t64 xz-utils` and install Node 24 separately.

From the repository root, install the pinned compiler in a fresh directory. Skip this step if [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28) is already on your path. The same [script](../tools/toolchain.sh) verifies the archive hash in CI.

```sh
mkdir -p .blood
bash tools/toolchain.sh "$PWD/.blood/compiler"
export PATH="$PWD/.blood/compiler:$PATH"
```

Then build and test. Keep that directory on `PATH` for future builds.

```sh
./build.sh
./build/bloodpact --version
```

The first build fetches the locked Blood packages. On Linux it also downloads and checks Zig 0.17.1 for the selected builder. To supply it yourself, set `ZIG` to the directory containing the matching `zig` binary. The build checks vendored sources, embeds the skill and scripts, runs guard rules, type checking, lint, Blood tests and end-to-end tests. Temporary test programs stay in `build/untested`. Only a successful full run produces `build/bloodpact`.

The version of a local build starts with `0.0.0 dev-`. It is for development. For the host, run `sudo ./build/bloodpact host setup` from your regular account. For a local client, run `mkdir -p "$HOME/.local/bin" && install -m 755 build/bloodpact "$HOME/.local/bin/bloodpact"` and put that directory on your `PATH`.

## Why three targets need three builds

[Blood can emit code for these targets](https://github.com/anomalyco/blood/blob/c3b7430d145ebedb7248e0b92a86780d14c8c211/docs/targets.md). Shipping the program also involves native C, a runtime environment and OS integration. [Thermite's target builds](https://github.com/anomalyco/thermite/blob/e39961e34e365e26124095090c767dd711dd65bd/.github/workflows/release.yml#L86) exercise both Linux architectures. [Crypt's Linux jobs](https://github.com/anomalyco/crypt/blob/042aa5ff2786e83b51cbd81ee6e31d68906b827a/.github/workflows/ci.yml#L131) link and package on matching runners. Bloodpact builds and tests each release target on its own runner.

| Target | Runner | Native checks |
| --- | --- | --- |
| `macos-arm64` | `macos-15` | macOS 15 floor, launchd, local socket identity, Keychain trust, clipboard, signed provider, installer |
| `linux-x64` | `ubuntu-24.04` | Generic x86-64, glibc 2.28 floor, systemd, libcurl 7.64.0+, amd64 Debian and x86_64 RPM payloads |
| `linux-arm64` | `ubuntu-24.04-arm` | Generic ARM64, same Linux runtime, arm64 Debian and aarch64 RPM payloads |

- [The target list](../tools/targets.sh) drives platform detection, the [CI matrix](../tools/matrix.sh), packaging, downloads and updates.
- [Linux builds](../tools/linux.sh) use `BLOOD_CPU=generic`. [The compiler wrapper](../tools/cc) uses Clang for Blood's IR and Zig's target headers and linker for the requested glibc baseline. Native builds against an arbitrary developer machine can accidentally require its CPU or libc. The package checks inspect the ELF machine, required symbol versions, libcurl dependencies and relocation format. The host's optional certificate pin support requires libcurl 7.80.0+.
- The host needs platform-specific peer credentials, protected paths, account creation, service startup and restart behavior. The 1Password helper has separate verification on each platform. Clients use the platform TLS trust store and optional desktop clipboard tools.
- Mac archives retain the build’s ad hoc signature unless a Developer ID identity is configured. Mac installer packages require Developer ID signing and notarization. Linux archives and packages need matched architectures and dependency metadata. Building a binary alone tests none of these.

To cross-build a Linux program for inspection, use `tools/linux.sh linux-arm64 app.main /tmp/bloodpact-arm64` or the corresponding `linux-x64` command. Test it on the matching system before distribution.

## Tests

| Command | Scope |
| --- | --- |
| `./build.sh --unit` | Core, provider, native library and build guard tests |
| `./build.sh --blood-only` | Checks, test binaries and all applicable Blood tests |
| `./build.sh` | Full native build plus the integration and machine suites. macOS also runs setup simulations and macOS-only tests. |
| `bash tests/update.sh` | Direct update verification, failures and package ownership using local fixtures |
| `bash tests/download.sh` | Publication identity, checksums, tag and local installation with a simulated signature service |
| `bash tests/release-files.sh` | Assemble public and private fixture manifests and reject missing or changed artifacts on Linux. Needs Ruby. |
| `bash tests/releases.sh` | Version selection and release notes with git-cliff 2.14.2 |

Use `-k TEXT` after a partial build mode to select Blood tests. After a full build, `TRIAL=build/untested/trial node tests/machines.mjs` reruns the client tests. Set `TRIAL_CLIENT` to a separate test executable to exercise a different client architecture. These tests create disposable credentials, hosts, phones and websites. Never install the trial program.

For package tests use `./tools/pack.sh --local` followed by `bash tests/packages.sh` on each platform. Linux needs dpkg, rpm, rpm2archive and binutils. The service tests in [real-install.sh](../tests/real-install.sh) and [native-package.sh](../tests/native-package.sh) are only for fresh disposable runners with passwordless sudo. They create and remove actual services and users. The Linux installer can fetch the verified 1Password CLI. These tests intentionally stop before a real enrollment or provider sign-in.

## Release process

Use a [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/) title for a squash merge. The [version rules](../cliff.toml) select features, fixes, performance improvements, reverts and breaking changes. Use a release-bearing commit for changes that users need to receive, including visible UI copy.

1. On changes to `main`, [the workflow](../.github/workflows/release.yml) plans the tag and notes from the latest published release. Enable immutable releases on GitHub. Use a clean revision and the configured repository identity.
2. Read-only build jobs test and stamp the exact revision on each native runner. Separate packaging jobs consume those binaries. Local packages use development versions.
3. Without Apple credentials the workflow publishes only the Mac archive for Apple silicon. To ship a signed binary and notarized `.pkg`, configure `APPLE_CERTIFICATES` (base64 PKCS#12 containing Developer ID Application and Installer identities), `APPLE_CERTIFICATES_PASSWORD`, `APPLE_TEAM_ID`, `NOTARY_KEY` (base64 App Store Connect API key), `NOTARY_KEY_ID` and `NOTARY_ISSUER` in protected release secrets. [The signing script](../tools/sign-mac.sh) creates a temporary keychain and submits the signed installer to Apple. Incomplete signing credentials fail packaging.
4. Fresh runners verify package contents and exercise installation. [Assembly](../tools/release-files.sh) requires the complete target set, checks exact checksums, generates the Homebrew formula, standalone downloader and public Bash installer and creates a manifest bound to tag and revision.
5. Public releases sign that manifest using [Sigstore](https://docs.sigstore.dev/cosign/signing/signing_with_blobs/) and the release workflow's GitHub identity. Private builds omit the public log entry. The publish job checks tag availability, creates the release at the tested commit and verifies each immutable asset.

Before inviting users, complete the [beta checklist](roadmap.md#before-public-distribution). Never use a real customer vault in CI.
