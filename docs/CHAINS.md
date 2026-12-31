# Chains

How a chain plugs into the wallet, which knobs decide what a build ships, how a chain is switched
off in production, and what adding one touches.

## The model

A **chain** is one entry in `CHAIN_IDS`; a **family** is one entry in `CHAIN_FAMILIES`
(`packages/chain-contract/src/models/identity.ts`). Algorand is a family of one. Ethereum, Base, BSC,
Arbitrum, Avalanche, Polygon and Optimism are chains of the `evm` family, all built from
`packages/chain-ethereum`.

Each chain ships a `ChainModule` (`packages/chain-contract/src/models/module.ts`):

| Field                    | Holds                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `descriptor`             | Id, family, networks and their CAIP-2 ids, signing schemes, HD paths, URI schemes, `enabledByDefault` |
| `capabilityDefaults`     | A boolean for every capability: the build layer before env overrides                                  |
| `supportedCapabilities`  | Every capability the chain has code for; no override can switch on any other                          |
| `capabilityRestrictions` | The developer modes a capability is off in                                                            |
| `register(ctx)`          | Adds the chain's adapter to every feature registry it implements                                      |
| `remoteConfigDefaults`   | Chain remote-config keys and no-fetch defaults; names are a wire contract, never change               |

`register` receives a `ChainContext`: the current scope, the chain's endpoints, its Pera backend and
services, request timeouts and the KMS. How endpoints and the Pera backend reach a chain is in
[Architecture: How a chain reaches its backends](ARCHITECTURE.md#how-a-chain-reaches-its-backends).

Every EVM chain is a row in `packages/chain-ethereum/src/chains/table.ts` (`EvmChainRow` in
`chains/types.ts`). `chains/create-evm-chain.ts` turns a row into a descriptor, and
`packages/chain-ethereum/src/module.ts` builds `evmChainModules` from the rows, so an EVM chain has
no registration code of its own. Every EVM chain shares CAIP-2 `eip155:<id>`, the coin-type-60
derivation path, the `ethereum` URI scheme, the Ledger Ethereum app and WalletConnect's `eip155`
namespace.

`enabledByDefault` decides whether a new account is enabled on the chain without being asked: on
create, and as the family's fallback when an import or watch finds no activity. A new EVM chain
starts at `false`.

## Per-family types

Data only one family reads is a union with one member per family, told apart by `family`. Each is
declared as `ChainFamilyUnion<'slot'>` (`packages/chain-contract/src/models/family.ts`), and the
contract writes none of the members:

| Slot              | Union                  | Fields shared code can read |
| ----------------- | ---------------------- | --------------------------- |
| `networkRef`      | `NativeNetworkRef`     |                             |
| `accountNative`   | `ChainAccountNative`   |                             |
| `holdingNative`   | `ChainHoldingNative`   |                             |
| `assetData`       | `ChainAssetData`       |                             |
| `submissionData`  | `ChainSubmissionData`  |                             |
| `accountState`    | `AccountChainState`    | `authAddress`               |
| `transactionData` | `ChainTransactionData` |                             |
| `paymentData`     | `ChainPaymentData`     |                             |
| `actionData`      | `ChainActionData`      | `action`, `sender`          |

A family fills every slot in its package's `src/family.ts`, which the package's `index.ts` imports:

```ts
type ExampleFamily = DefineChainFamily<{
    networkRef: { genesisHash: string }
    // ...the other eight slots
}>

declare module '@perawallet/wallet-core-chain-contract' {
    interface ChainFamilyMembers {
        example: ExampleFamily
    }
}
```

A slot the family has nothing to add to is `NoFamilyData`. One it doesn't have at all is `never`,
which leaves the family out of that union.

What a program sees depends on which chain packages it loads. A generic package can't import one, so
it sees each family as `family` plus the fields in the table: it never builds a member, and asks the
chain's adapter for anything else. The apps load the packages, so they see every field. A program that
only imports a chain package's subpaths, like the conformance harnesses and the benchmarks, never
loads its entry, so its tsconfig lists that package's `src/family.ts` in `include` or it fails to
type-check.

`accountNative`, `holdingNative`, `assetData`, `submissionData` and `accountState` are stored as
JSON, so they hold plain JSON values, plus `Decimal` in every one but `accountNative`. Never a
`bigint`: `JSON.stringify` throws on it.

This is only for data one family reads. A union every chain reads the same way, such as
`TransactionIntent` or `TransactionSummary`, stays chain-neutral and is told apart by `kind` or
`type`, and data nothing outside its chain reads, such as a transaction's `payload`, stays `unknown`.

`packages/chain-solana` declares Solana's members and nothing else: `solana` isn't a `ChainFamily`,
and no app depends on it.

## Fees

A chain prices a send as a `FeeEstimate`: its `FeePreset`s, cheapest first, and its default one's id.
A preset always has a label and an amount, and the fee row renders whatever else it sets (max fee,
rate, parts, wait), so a new chain's fees need no app code. The app reads every chain's presets the
same way, so this isn't a [per-family type](#per-family-types).

A preset id is the chain's own string: only the package that issued it compares it to a literal, and
an unset or unknown one means the default (`feePresetOf`), so the review shows what gets built.

In the descriptor, `canChooseFeePreset` offers the choice between presets, and `signsMaxFee` says the
signed fee is a ceiling the network usually charges less than, which explains the gap on MAX and
marks a pending send's fee as a maximum. What MAX actually holds back is the preset's `maxAmount`,
so such a chain sets it.

## Test networks in totals

Value held on a test-tier network never counts toward a fiat total: the portfolio header, an
account's overview total, or an account-list row. A test-tier network is any network whose
descriptor tier isn't `mainnet`, plus a saved custom network. The account still shows its native
balance.

This holds in every build, whatever `CHAINS` lists. Test funds have no market value, and what a
total means must not change when a build adds a chain.

The decision is `TEST_NETWORK_VALUE_COUNTS_IN_FIAT_TOTALS` in
`packages/chain-contract/src/fiat-totals-policy.ts`, read only through `countsTowardFiatTotals`.
Totals code asks that function, never `isTestTierScope`, which answers the tier fact alone.

## Registration

`apps/mobile/src/bootstrap/chain-adapters.ts` is the composition root. Generic packages define the
adapter registries and never import a chain package; the app picks which chains ship.

1. `buildChainSetup` (`packages/chain-contract/src/chain-registry.ts`) pairs `config.chains` with the
   modules the app supplies, `chainModules` in `apps/mobile/src/bootstrap/chain-modules.generated.ts`. A chain enabled in config without a module throws at startup.
2. `registerChainSetup` skips disabled entries, registers each enabled descriptor with its
   capabilities, then calls `module.register(ctx)`. The descriptor is registered here, not by the
   module, so no module can forget it.
3. `declareChainPlatformInputs` declares `chain_<id>_overrides` for every id in `CHAIN_IDS`, enabled or
   not, so a kill switch reaches a chain the build doesn't register. It must run before remote config
   initialises.

The browser extension's offscreen document runs the same `registerChainAdapters`.

## The generated registry

A chain package describes itself in `packages/chain-<id>/chain-package.cjs`, and
`CHAIN_PACKAGE_DIRS` in `tools/dev/chain-packages.cjs` lists the packages. Together they are the only
hand-written list of chains and families: `pnpm generate:chain-registry` writes every file that only
repeats it, the `*.generated.ts` files among them, and adds what `turbo.json` and
`apps/mobile/package.json` are missing. `pnpm check:chain-registry` names each file that is out of
date or edited by hand, and runs in `tools/pre-push` and, through
`tools/__tests__/chain-registry.test.sh`, in CI Lint.

The descriptor is plain data: it can require a JSON file by relative path, but no TypeScript,
workspace package or anything in `node_modules`, since CI Lint and Metro read it before anything is
installed or built. A chain's `position` is its place in `CHAIN_IDS`, and a family sits where its
first chain does. Both lists are append only: device registration's refusal fallback drops the last
chain first, and a contact's backup record is keyed on its first family.

## Home chain

`homeChainId` in `packages/config/src/main.ts` names the chain currency and totals are read on, and app
code reads it through `useHomeChainScope`. It is the chain whose descriptor says `isHome`, and the
generator refuses a repo with none or two. Config refuses to load when `CHAINS` leaves that chain out,
so another chain never takes its place. It has no env variable, since it's the same in every channel.

Registration order still decides an account's own chain (`accountChainIdOf` in
`packages/accounts/src/hooks/useAccountChain.ts`), so the order of the module map still matters.

## Capability layers

Capabilities (`CHAIN_CAPABILITIES` in `packages/chain-contract/src/models/capabilities.ts`) are
independent booleans: `send`, `receive`, `history`, `dappConnect`, `nft` and the rest. None implies
another. Each one resolves per chain in `resolveCapabilityWithSource`
(`packages/chain-contract/src/capabilities/resolve.ts`), first match wins:

1. **Developer.** The Feature Flags screen. Skipped wherever `areConfigOverridesIgnored()` is true.
2. **Chain mode.** Off when the chain's network is in a developer mode its module's
   `capabilityRestrictions` lists. It sits above remote because remote values are mostly `true` and
   would turn the feature back on in developer mode.
3. **Remote.** The `capabilities` object in `chain_<id>_overrides`.
4. **Build.** `capabilityDefaults`, replaced by `CHAIN_<ID>_CAPABILITIES` when that is set.

The kill switch (`enabled: false` in the same key) is not a layer: every capability keeps resolving
as above. What it does switch off is in
[Architecture: Networks without a Pera backend](ARCHITECTURE.md#networks-without-a-pera-backend).

A layer whose value isn't a boolean falls through rather than being coerced. No layer switches on a
capability outside the module's `supportedCapabilities`: the developer and remote layers drop that
`true`, and `registerChainSetup` throws at startup on a build layer that has one. How a capability
combines with the platform gate and app flags is in
[Architecture: Turning features off per platform](ARCHITECTURE.md#turning-features-off-per-platform).

## The parity rule

A chain may support a capability only if it registers an adapter in every registry that capability
needs. `CAPABILITY_ADAPTERS` (`packages/chain-contract/src/capabilities/adapters.ts`) is the map:
`send` needs `transfer`, `transactionPlanner` and `broadcaster`; `nft` needs `accounts` and `assets`.
A capability with no entry needs no chain adapter of its own.

`capabilityAdapterContractTests` (`packages/chain-contract/src/__tests__/capability-adapter-contract.ts`)
checks it for every capability a chain supports or enables, and also that every registered chain has a
boolean default for every capability and supports every capability it enables.
`apps/mobile/src/__integration__/capability-parity.spec.ts` runs it at the composition root with every
chain enabled.

Because overrides can't reach past `supportedCapabilities`, remote config can switch a supported
capability on as safely as off.

Each chain package also runs `chainModuleContractTests`
(`packages/chain-contract/src/__tests__/chain-module-contract.ts`), which registers its module into
clean registries and checks the wiring and parity, with one test per name in `CHAIN_ADAPTER_NAMES`.
A registry the chain leaves empty has to be listed in `without`.

`packages/chain-fixture` is a made-up family that implements the whole contract, so shared code is
tested against a chain that is neither Algorand nor EVM. A new registry adds its name to
`CHAIN_ADAPTER_NAMES` and its adapter to the fixture, which stops compiling until it has one. Only
specs import the fixture, and Metro refuses to bundle it. It also holds, in `src/skeleton`, the empty
chain `pnpm chain:new` starts a family from, which supports nothing and registers no adapter.

The conformance suites check a chain package against a real node. The cases every chain has to pass
come from `chainConformanceTests` (`packages/conformance-core`), which takes one object of fixtures
and is itself tested on the fixture chain.

## Chain UI slots

App code never branches on a chain; it asks the chain's UI for a slot. `ChainUi`
(`apps/mobile/src/modules/chain-ui/types.ts`) is one family's set: `transactionDetails`,
`assetDetails`, `collectibleDetails`, `sendConfirmation`, `customNode`, `familyLabel`,
`accountOptions`, `watchAccountCopy`, `wrongNetworkAddress`, `passphraseCompatibilityKey`,
`derivationPathHelpKey` and `addressSearchPlaceholder`. Each slot is optional, and a reader handles
its absence.

A single chain may replace only the slots in `ChainUiOverride` (`assetDetails`, `collectibleDetails`,
`sendConfirmation`, `customNode`, `accountOptions`), since only their readers always hold a chain id.
`chainUiFor(family, chainId?)` in `apps/mobile/src/modules/chain-ui/registry.ts` layers a chain's
overrides over its family's slots. The families contribute from
`apps/mobile/src/modules/algorand/chain-ui.ts` and `apps/mobile/src/modules/ethereum/chain-ui.ts`.
Which files may import a chain package is in `apps/mobile/CLAUDE.md` ("Module Boundaries").

## Kill-switch contract

Each chain has a remote-config string `chain_<id>_overrides` (`chainOverridesKey` in
`packages/remote-config/src/utils/readCapabilityOverrides.ts`), holding JSON:

```json
{ "enabled": false, "capabilities": { "send": false } }
```

- Only an explicit `"enabled": false` switches a chain off. A missing `enabled` leaves it on.
- It works for every id in `CHAIN_IDS`, including a chain this build doesn't register.
- An empty string, invalid JSON or a schema mismatch means no overrides: one `warn` per distinct bad
  value, never a throw.
- Unknown capability names, non-boolean values and a `true` for a capability the chain doesn't
  support are dropped one by one, so an older build still honours `enabled: false` next to a
  capability it doesn't know.
- A saved Feature Flags value for the same key beats the remote one, including `enabled`, wherever
  config overrides aren't ignored.

A switched-off chain keeps its accounts listed with `ChainUnavailableNotice`
(`apps/mobile/src/components/ChainNotice/`) instead of hiding them. `useChainAvailability` reports it
unavailable, background sync and submission reconciliation skip it
(`packages/background/src/service/sync-service.ts`), account sync and new-account eligibility leave it
out, and a deeplink to it resolves to `chain-unavailable`.

The switch is all or nothing, for every user on every build, and it can only take a chain away.
Shipping a chain to users is a build decision: the chain goes into a channel's `CHAINS` (see
[Build knobs](#build-knobs)).

## Build knobs

The build bakes these into `packages/config/src/generated-env.ts` through
`tools/dev/generate-config.sh`, which loads the root `.env` (gitignored) and an optional
`PERA_ENV_OVERLAY`. `turbo.json` lists them in `globalEnv` so a change invalidates the cache.

| Knob                          | Effect                                                                                                          | Fails when                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `CHAINS`                      | Comma list of chain ids the build registers. Unset means `algorand`.                                            | An unknown id, or a list without the [home chain](#home-chain), at import.     |
| `CHAIN_<ID>_CAPABILITIES`     | Comma list replacing the chain's build layer: exactly these capabilities are on, every other one is off.        | An unknown capability name, or at startup one the chain doesn't support.       |
| `<CHAIN>_<NET>_RPC_URL`       | Comma list of an EVM network's JSON-RPC URLs: the main node, then at most one public fallback. No default.      | `CHAINS` lists the chain and any of its networks has no URL, or more than two. |
| `<CHAIN>_<NET>_PERA_SERVICES` | Comma list of the Pera services the backend serves for the network. Empty means no Pera backend for that scope. | A service the network's `peraServices.allowed` leaves out.                     |

Each network row in a descriptor has a `config`: its endpoints, explorer, dispenser and other values,
each a fixed string or a value the build bakes and an env var can override. A baked variable is named
`<CHAIN>_<NET>_<FIELD>` unless the descriptor spells the name out, as Algorand's unprefixed ones do.
`tools/dev/chain-packages.cjs` resolves the names, the build script reads them from it, and the
generator writes the same keys into `packages/config/src/scope-configs/scope-configs.generated.ts`,
which is all config knows about any chain. `packages/config/README.md` covers the schema and how each CI channel sets `CHAINS`;
`tools/__tests__/bitrise-chains.test.sh` pins the CI values. How the client fails over between RPC
URLs, how they are checked before a build is signed, and which are pinned is in
[Architecture: How a chain reaches its backends](ARCHITECTURE.md#how-a-chain-reaches-its-backends).

`CHAINS` also decides what Metro bundles: unless it lists one of the chains of a package whose
descriptor sets `isBuildGated`, that package's entry modules resolve to their `.stub.ts` twins, so for
EVM viem stays out of the build.
See [Architecture: Keeping code out of a build](ARCHITECTURE.md#keeping-code-out-of-a-build).

Chain ids must be one word. `chainCapabilitiesEnvKey` in `packages/config/src/main.ts` capitalises
only the first letter, while `chain-packages.cjs` PascalCases each hyphen-separated part, so a
hyphenated id would bake its capability list under a key the app never reads. The table's
`validateChainPackages` fails the build on one.

## Adding an EVM chain

Most EVM wiring reads the descriptor's networks and the chain table, so the list is short.

- [ ] `packages/chain-ethereum/chain-package.cjs`: the chain's `position`, one past the highest in any
      package, and its mainnet and testnet networks, each with its `eip155ChainId` and explorer URL.
      Then `pnpm generate:chain-registry`.
- [ ] `packages/chain-ethereum/src/chains/table.ts`: an `EvmChainRow` with native asset and SLIP-44
      coin type, explorer name, fee strategy, block time, finality, `enabledByDefault: false`,
      and any per-chain `capabilities` or `restrictions`. Update `src/chains/__tests__/table.spec.ts`
      and `src/__tests__/evm-chains.ts` where they enumerate rows.
- [ ] `packages/chain-ethereum/src/signing/known-contracts.ts`: the mainnet's routers, Permit2, wrapped
      native token, Aave V3 pool, Uniswap position managers and Across SpokePool under its EIP-155 id.
      `known-contracts.spec.ts` requires the full set for every mainnet.
- [ ] A fee strategy the existing kinds don't cover: `EvmFeeStrategy` in `src/chains/types.ts`,
      `src/transfer/fees.ts` and `src/transfer/submission.ts`, and [EVM fees](EVM_FEES.md).
- [ ] `apps/mobile/assets/icons/chains/<id>.svg`, and `apps/mobile/src/modules/ethereum/chain-icons.ts`:
      `EVM_CHAIN_ICONS` is partial (a missing logo falls back to initials), `EVM_NATIVE_ASSET_ICONS` is
      total and won't compile without the new chain.
- [ ] `apps/mobile/src/modules/ethereum/native-coin-about.ts`: an `EVM_NATIVE_COIN_ABOUT` entry, also
      total. A native coin not listed yet needs its `asset_details.about.native_description.<coin>`
      text in every locale bundle (`apps/mobile/src/i18n/locales/`).
- [ ] `apps/mobile/src/modules/ethereum/chain-ui.ts`: an `evmChainUiOverrides` entry, only where the
      chain's UI differs from the family's.
- [ ] `.bitrise/bitrise.yml` and `ci/pipelines.yml`: the id in each staging `CHAINS`, and every
      network's `_RPC_URL` (the main node, then a fallback on another provider that takes a JSON-RPC
      batch of 10) and `_PERA_SERVICES`. `tools/__tests__/bitrise-chains.test.sh` checks both.
- [ ] Local EVM network: the chain in `EvmnetChain`, `EVMNET_CHAINS` and `EVMNET`
      (`conformance-evm/src/harness/evmnet.ts`), an Anvil service in `tools/dev/evmnet.compose.yml`,
      `CONTAINERS` in `tools/dev/evmnet.sh`, the expected list in `tools/__tests__/evmnet.test.sh`,
      and the node count in the root `README.md`. An OP Stack chain's node runs Anvil with `--optimism` and
      takes the shared predeploy fixture, `conformance-evm/src/vectors/opStackPredeploys.ts` (captured by
      `tools/dev/capture-op-predeploys.sh`), through `isOpStackEvmnetChain`.
- [ ] Your `.env`: the id in `CHAINS` and an RPC URL per network, or `generate-config.sh` fails.
- [ ] Outside the repo: the Pera backend must accept the chain id for device registration, in
      `muted_chains` too (an EVM chain inherits `muteChannel: 'mutedChains'`, and an id the backend doesn't take
      422s the whole registration), and serve the services listed; the `chain_<id>_overrides` remote key
      needs no code.

No change: composition roots, chain-name translations (names come from the row's `displayName`),
Ledger, WalletConnect, derivation paths, `apps/mobile/package.json`.

## Adding a chain family

Start with the command:

```sh
pnpm chain:new <family>
```

It copies the chain skeleton into `packages/chain-<family>` and the app's chain UI files, from
`apps/mobile/src/modules/chain-ui/skeleton`, into `apps/mobile/src/modules/<family>`. Then it appends
the package to `CHAIN_PACKAGE_DIRS` and runs the generator. The family, its one chain id and its
`uiModule` are all `<family>`, and the package is build gated. It doesn't install, so run
`pnpm install`, `pnpm format` and `pnpm build:packages` next.

`solana` and `bitcoin` need one step before those, which the command prints. They have a hand written
row in `packages/shared/src/utils/redaction.ts`, and the build fails while the generated table holds
the same family. Move the row's shape to `addressFormats.logged` in the new `chain-package.cjs`,
delete the row and run `pnpm generate:chain-registry`.

The name is one lowercase word of letters and digits, starting with a letter. The command refuses
`skeleton`, a family or chain id already in the table, and a name whose package or app module folder
exists. That includes a types-only package such as `packages/chain-solana`: copy its `family.ts` and
specs aside, delete the folder, run the command and put them back. When the command fails, the tree is
left as it was.

The new package's contract tests fail on purpose: once for each adapter, and on the CAIP-2 ids and
explorer URLs. Nothing checks the native asset's name, symbol and decimals, the signing schemes, the
`protocol` flags, `finality` (it starts as `instant`) or the `requestTimeouts` (10 s to read, 30 s to
submit), so set those by hand. These repo-wide checks also stay red until the real values are in:

- `tools/__tests__/bitrise-chains.test.sh`: every CI job lists every chain.
- `packages/chain-contract/src/__tests__/chainPackageDependencyGuard.spec.ts`: it needs `sdks`.
- `resolved-scopes.spec.ts` and `scope-config.spec.ts` in `packages/config`: they pin the scopes.
- `apps/mobile/__tests__/app.config.builder.spec.ts`: it pins the URI schemes.
- `apps/mobile/__tests__/metro-build-gates.spec.ts`: it pins what a build leaves out.
- The app's chain UI registry and `useChainIcon` specs: the family's label and icon.

Before merging a half-built family, note that every build registers its `uriSchemes`, so the app
claims `<family>:` links. A family named after a common word also trips its own lint term in shared
packages until its `lintTerms` are narrowed.

Model the package on `packages/chain-algorand`: `index.ts` exports only the chain id, `chainModule`
and `registerChain`, and everything else is a `package.json` subpath export. The command does the
ticked items below, and what it writes elsewhere holds placeholders.

**Registry**

- [ ] `packages/chain-<id>/chain-package.cjs`: the descriptor, whose fields are documented on
      `ChainPackageDescriptor` in `tools/dev/chain-packages.cjs`. It holds what the rest of the repo
      only repeats: chains with their `position` and networks, URI schemes, request timeouts, per-network
      config, the address shapes the phishing list and the log redaction match, the SDKs only
      this package may depend on and the words lint keeps out of chain-neutral packages.
- [x] `CHAIN_PACKAGE_DIRS` in `tools/dev/chain-packages.cjs`: append the folder name.
- [ ] `pnpm generate:chain-registry` after editing the descriptor, then `pnpm install` if it adds a
      dependency.

**Contract**

- [ ] `packages/chain-<id>/src/family.ts`: the family's [per-family types](#per-family-types).
- [ ] The chain's signing schemes: curve, signature algorithm and derivation, declared once in the
      package's `src/signing-schemes.ts`. Add to `SigningCurve`, `SignatureAlgorithm` or
      `DerivationScheme` in `domain.ts` only if the chain needs a new value. The KMS's
      `createKmsCore.ts` needs a branch for a new derivation, and another for a new curve and
      algorithm pair so it can import a raw key.
- [ ] The HD paths a wallet seed reaches the chain on, with the gap and index limits each walk stops
      at, declared in the package's `src/hd-path.ts`. The first path is the one new accounts derive
      on.

**The package**

- [ ] `packages/chain-<id>/`: `package.json` (`@perawallet/wallet-core-chain-<id>`), the tsconfigs,
      vite and vitest configs, `src/module.ts`, `src/register.ts`, `src/capability-defaults.ts` and
      `src/test-handlers.ts`. `pnpm-workspace.yaml` picks it up; `tools/check-layer-tiers.mjs` checks
      its dependencies.
- [ ] The chain's [fee presets](#fees), from its transfer adapter and its send-flow adapter if it has
      one, and `canChooseFeePreset` and `signsMaxFee` in its descriptor.
- [ ] The module's `supportedCapabilities`, and an adapter for every registry `CAPABILITY_ADAPTERS`
      lists against each of them.
- [ ] A new curve or derivation: a keystore shim under `extensions/provider/src/keystore/shims/`
      (see [where derived keys live](SECURITY.md#where-derived-keys-live)). A new curve also needs a
      library-seam rule like [the secp256k1 one](SECURITY.md#evm).

**Config and build**

- [ ] `packages/chain-<id>/chain-package.cjs`: a `config` on every network row, `hasPartnerServices`,
      and `customNode` if the chain takes a user's node. Config reads the generated table, so it needs
      no edit. `generate-config.sh` bakes `CHAIN_<ID>_CAPABILITIES` and every baked value, and fails a
      build whose `CHAINS` lists the chain without a required one.
- [ ] The package reads its own endpoints: `chainEndpointsFor` lists them under the chain's one
      endpoint name, through `ChainContext`. A chain with `customNode` calls `getChainConfig` on every
      request instead, as `packages/chain-algorand/src/chain-config.ts` does, and may name several
      endpoints. Explorer links use `getExplorerUrl`, which answers for a network with no endpoint.

**App wiring**

- [ ] `apps/browser/package.json`, if the extension ships it: the workspace dependency.
- [ ] A page provider, if dApps reach the family through the extension: `dappProvider` in the
      descriptor, `apps/browser/src/content/providers/<id>.ts` exporting `pageProvider` (the
      `PageProvider` type), and in `apps/browser/src/offscreen/runOffscreenApp.ts` the handler that
      answers requests tagged with that id.
- [ ] `apps/mobile/src/modules/<uiModule>/chain-ui.ts`, exporting `<uiModule>ChainUi` and
      `<family>ChainUiOverrides`, and `chain-icons.ts`, exporting `<uiModule>ChainIcon`,
      `<uiModule>NativeAssetIcon` and `<uiModule>NativeAssetGlyph`; the logo in
      `apps/mobile/assets/icons/chains/`. A build-gated family also needs `chain-ui.stub.ts`.
- [ ] Translations in every locale bundle: `chain_families.<family>`,
      `view_passphrase.compatibility.<family>`, `address_entry.search_placeholder_<family>` and the
      `address_entry.wrong_network` copy.

**CI and tests**

- [ ] `.bitrise/bitrise.yml` and `ci/pipelines.yml`: the id and its env in staging.
      `tools/__tests__/bitrise-chains.test.sh` expects every listed chain there, and pins the services
      and RPC URLs for EVM only.
- [ ] `.github/workflows/ci-pr-checks.yml` only if the package needs its own shard. Nightly coverage,
      the test shards and `e2e/tools/affected_flows.py` pick up `packages/chain-*` on their own.
- [ ] A package that only declares types has no descriptor: it goes in `TYPES_ONLY_CHAIN_PACKAGES`
      (`packages/chain-contract/src/__tests__/chainPackageDependencyGuard.spec.ts`), which keeps it
      out of every `package.json`'s runtime dependencies, and leaves that set when it gets its SDK.
- [x] `src/__tests__/chain-module.contract.spec.ts` in the package, running
      `chainModuleContractTests`. With `without: []` it fails once for each registry the chain
      hasn't filled.
- [ ] A conformance suite that runs `chainConformanceTests` with the chain's fixtures
      (`packages/conformance-core/src/__tests__/fixture-chain.ts` is a small complete set). A chain
      that can't send yet sets `transfers` to `null`, and a key kind nothing outside the app can sign
      for sets `signIndependently` to `null`; both show in the test output.
- [ ] `apps/mobile/src/test-utils/` fixtures and the package's MSW handlers, and integration specs in
      `apps/mobile/src/__integration__/` that enable the chain. `capability-parity.spec.ts` must pass
      with it enabled.
