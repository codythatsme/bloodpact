# Password providers

Bloodpact ships one provider, **1Password**, with one authentication method, **service account**. One host has one active connection. The CLI, phone and joined computers share the same operations regardless of how a provider authenticates. [Additional providers and authentication methods are planned](roadmap.md).

## Connect 1Password

Create a dedicated vault for agent-accessible items. Follow [1Password's service account guide](https://www.1password.dev/service-accounts/get-started) to give a new service account read access to that vault alone. Leave environment access and vault administration disabled. Grant write access only if you need `bloodpact create`. Write access can permit changes beyond creating logins. 1Password fixes service account permissions at creation.

During setup, or with `sudo bloodpact pair` on the host, paste the credential into the hidden prompt. Never put a token in command arguments or in the connected vault. The adapter checks for exactly one visible vault. The host verifies that it can read the inventory before committing. An empty vault is valid. This check cannot establish that the account lacks other permissions. Review the grants yourself.

The host stores the vault ID, so a rename of the vault is harmless. The adapter uses the vendor CLI in a dedicated service directory. A Mac needs the signed CLI installed. Linux setup verifies exact per-architecture archive and executable hashes for the pinned release. The package contains [the installer](../pkg/onepassword/install.sh), with separate [signature verification instructions](https://www.1password.dev/cli/verify) for maintainers updating the pins.

## Provider boundary

[The contract](../pkg/provider/contract.blood) is a Blood service. [The descriptor](../pkg/core/provider.blood) declares the method IDs, prompts, help, helper requirements and capabilities. [The host](../pkg/host/vault.blood) validates the catalog. [Production wiring](../pkg/host/serve.blood) installs the matching implementation.

| Operation | What crosses the boundary |
| --- | --- |
| `describe` | Stable provider ID, display name, available authentication methods and capabilities. No credential reads or network access. |
| `connect` | Chosen method and protected input from a local administrator. Returns a candidate scope and display label or a scope error. |
| `open` | Validate the stored binding and protected credential locally. Unknown provider, method or scope fails closed. |
| `list` | Scoped item IDs, titles, categories, website origins and eligibility. The host controls what a client can see. |
| `inspect` | Resolve the selected ID and title to field metadata, website origins and, where appropriate, a public username. |
| `reveal` | Retrieve the requested fields for a validated selection. The host invokes this only after authorization. |
| `create` | Optional approved login write. An uncertain outcome is reported without retrying the write. |

[The 1Password adapter](../pkg/onepassword/adapter.blood) implements this contract. Its package owns `op`, `OP_SERVICE_ACCOUNT_TOKEN`, service-account validation, vendor IDs, raw item JSON, field mappings, subprocess diagnostics and throttling. Other authentication methods can use an opaque handle. The beta interaction supports one protected input per method. A future browser or device authorization flow will require additional typed interaction steps.

The host holds the wrapping key, stores the connection, authorizes machines, validates phone approvals, manages windows and delivers values. Provider code receives no authority to choose a destination or reinterpret a denial. An adapter runs inside the trusted service and must be reviewed as privileged code.

## What prevents a connection switch

[The sealed record](../pkg/core/stored.blood) contains a provider ID, authentication method, opaque scope, a fresh connection ID and the credential. Approved item decisions bind the connection and item ID. The challenge includes the resolved field mapping. The host reopens the connection and checks the item before delivery. A changed title, mismatched field selection or missing website can stop an approved request.

The host validates a replacement before committing it. [The approval board](../pkg/core/board.blood) excludes changes during active lookups and deliveries. A successful change invalidates pending vault requests and reuse windows, including a reconnection to the same vault. A failed candidate leaves the working connection in place.

## Limits and provider usage

[1Password's limits](https://www.1password.dev/service-accounts/rate-limits) depend on account type and apply at both token and account level. For example, Individual and Families plans share 1,000 reads and writes per 24 hours across service accounts. [CLI request costs](https://www.1password.dev/service-accounts/use-with-1password-cli) vary by operation. Looking up an item can require several calls even when the user denies it or an existing window covers it.

Bloodpact enforces short-term limits to prevent floods. Each computer gets one pending prompt, at most six prompts per five minutes with at least eight seconds between them, 30 inventory listings, 30 username lookups and 120 covered requests per five minutes. Unproductive lookups and remote traffic are bounded too. These are in-memory safeguards. They reserve no daily quota. A busy agent can still exhaust a shared provider allowance.

[The CLI runner](../pkg/onepassword/op.blood) serializes calls, limits queue and execution time, bounds output and suppresses raw diagnostics. After an explicit provider throttle, it pauses calls to the affected vault for one minute and reports `provider_limited`. Connection checks have a separate cooldown. A later request may still be refused. There is no automatic retry. `rate_limited` indicates a local safeguard. `bloodpact doctor --provider` tests a live list and consumes provider requests. It does not estimate remaining quota.

## Add an implementation

Start with [the test keyring](../pkg/host/provider_tests.blood). It pairs with a key handle, uses opaque identifiers, refuses creation and OTP, and exercises the production approval gate with an independent provider. The program built for installation excludes this test layer.

1. Implement the typed service in a separate package. Supply a unique descriptor and explicitly register it in the compiled catalog. If a second production choice is added, expose it only in local administrator setup.
2. Keep vendor parsing, authentication semantics and helper verification in that package. Verify scope, ambiguous IDs, missing capabilities, stale fields, cancellation, credential replacement and failed writes.
3. Exercise the real gate for acceptance and denial, including read-only operation and reuse. Confirm helper output and credentials stay out of the protocol, logs and alerts. Run [the complete build](build.md).

## How Pi informed the design

Pi has two useful layers. An extension is a way to register behavior. A provider is a typed implementation of a service. We need the second layer and a small part of the first. The references below are pinned to [Pi revision 6549fef](https://github.com/earendil-works/pi/tree/6549fef836a13f6e9e8a073761c809616e5dd19a).

| How Pi works | What Bloodpact uses |
| --- | --- |
| **Discovery.** Pi can find extensions in user and project directories, via a package's [resource manifest](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/pi-manifest.ts#L4), or through [injected factories](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/resource-loader.ts#L1188). Skills and executable extensions are separate resources. [Project trust](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/resource-loader.ts#L547) gates loading. | Use an explicit catalog of compiled Blood layers like Pi's [built-in provider catalog](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/ai/src/providers/all.ts#L135). Keep the agent skill as documentation. The service never searches working directories, downloads extensions or executes user-installed plugins. |
| **Initialization.** Pi [loads a TypeScript module](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/loader.ts#L619), awaits the default factory with an [ExtensionAPI](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/types.ts#L2106) and [commits or discards staged registrations](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/loader.ts#L674). This cannot undo arbitrary side effects. | Each package supplies a descriptor and typed implementation. Validate the whole catalog before serving requests. Keep construction free of credential reads, prompts and network calls. Reject duplicate IDs and unknown configured providers. |
| **Registration.** [registerProvider](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/types.ts#L1962) accepts a complete provider or a name and config. Early registrations [queue](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/loader.ts#L231), then [startup installs them](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/agent-session-services.ts#L156). Once bound, the [runner](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/runner.ts#L531) routes changes to the live registry. | Use only complete providers. Bind one at host startup. A single entry needs no picker or live registry. Keep installation and pairing explicit admin operations. |
| **Capabilities.** Pi's [Provider](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/ai/src/models.ts#L158) owns identity, authentication, model discovery and request handling, with optional operations. [MiniMax](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/ai/src/providers/minimax.ts#L6) is a compact example. | A common read interface plus optional creation and current authenticator codes. A missing capability has a defined result. Never simulate write support by trying a write. |
| **Authentication.** Pi separates the [interaction, availability, resolution and refresh steps](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/ai/src/auth/types.ts#L223). The runtime coordinates storage and locking. The [GitLab Duo example](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/examples/extensions/custom-provider-gitlab-duo/index.ts#L382) registers its own login and transport together. | Let each provider declare named auth methods and own their semantics. The host supplies local interaction, protected storage, deadlines and cancellation. No universal token field, interactive desktop session, ambient credentials or command strings in config. |
| **Events and reload.** Pi can [intercept tool calls](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/extensions/runner.ts#L1262), [recompose a provider](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/model-runtime.ts#L1008) and [reload session resources](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/agent-session.ts#L3948). | Freeze the selected implementation for a request. No hook may edit the approved action, veto the owner's denial, inspect delivered secrets or choose the destination. Replacing a connection invalidates pending requests and reuse windows. |
| **Failure and testing.** Pi can report diagnostics for one registration and continue loading others. Its [dynamic-provider tests](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/test/agent-session-dynamic-provider.test.ts#L95) exercise the real registration path. | Test through the same service boundary as production. If the configured provider fails, report it locally and refuse vault operations. Never fall back to another account. |

[Pi's security guide](https://github.com/earendil-works/pi/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/docs/security.md#L3) explains the central tradeoff. Loaded code shares the process's permissions. The same is true for a compiled vault integration. Its typed API limits accidental coupling, but the implementation remains trusted with the connected vault. A third-party runtime plugin system would need a separate isolation and distribution design.
