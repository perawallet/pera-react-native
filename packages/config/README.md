# Configuration

Zod-validated, type-safe configuration with safe open-source defaults and build-time injection from
environment variables.

## How a value is resolved

`getConfig()` in `src/main.ts` merges two things and validates the result against `configSchema`:

1. `productionConfig`, the committed defaults in `src/main.ts`. These are safe for open-source builds:
   public AlgoNode infrastructure, staging backend URLs, empty API keys.
2. `generatedEnv` from `src/generated-env.ts`, written by `tools/dev/generate-config.sh` from the
   environment at build time. That file is gitignored, so a checkout always starts from the
   committed defaults.

`overrideEnvironmentMap` (bottom of `src/main.ts`) is the authoritative mapping from config field to
environment variable name. Read it rather than any list in this file.

`tools/dev/generate-config.sh` sources `.env` at the repo root, then an optional overlay file named by
`PERA_ENV_OVERLAY` which wins over `.env`.

Environment variable names are **not** prefixed. It is `BACKEND_API_KEY`, not `PERA_BACKEND_API_KEY`.
The only `PERA_`-prefixed variables are `PERA_ENV_OVERLAY` and `PERA_DEFAULT_NETWORK`, the latter a
fallback for `DEFAULT_NETWORK`.

## Build channel

`APP_ENV` selects the channel: `development` (the default when unset), `staging` or `production`. It
picks the Discover base URL, and in a production build the schema **rejects** any first-party URL
that still points at staging, naming the variable you need to set. That is a build-time failure by
design, rather than an app that launches against the wrong backend.

## Adding a config value

A per-network value goes in the `config` of its chain's `chain-package.cjs`, then
`pnpm generate:chain-registry`. Anything else needs four edits, and missing any one of them leaves it
silently unreachable rather than broken:

1. A field on `configSchema` and a default on `productionConfig` (`src/main.ts`).
2. An entry in `overrideEnvironmentMap` mapping that field to its variable name.
3. An `append_config` line in `tools/dev/generate-config.sh`, or the variable never reaches
   `generated-env.ts`.
4. The variable name in `turbo.json`'s `globalEnv`, or turbo will not hash it.

Step 4 is the one that bites. `generated-env.ts` is gitignored, so `$TURBO_DEFAULT$` never hashed it,
and a dist built from staging secrets shared a task hash with one built from production secrets.
`turbo run build` would then restore a stale `dist/**` over a freshly rebuilt copy, and the esbuild
surfaces (service worker, content scripts, db worker) shipped committed defaults while the Metro
bundle, which resolves `packages/*/src` directly, shipped the real values.

## Example build

```sh
APP_ENV=staging \
MAINNET_BACKEND_URL=https://mainnet.staging.api.perawallet.app \
TESTNET_BACKEND_URL=https://testnet.staging.api.perawallet.app \
BACKEND_API_KEY=... \
DEBUG_ENABLED=true \
pnpm build
```

## What the schema covers

Algod and indexer URLs per network, Pera backend URLs, API keys, genesis hashes, explorer and
dispenser URLs, support and external service links, card service configuration, timing and React
Query cache settings, and the debug, profiling and polling flags.

Everything per network comes from the chain packages: each descriptor's `config` becomes the fields
and rows of `src/scope-configs/scope-configs.generated.ts`. Config reads only that table, so a new
network or chain family needs no edit here, and no hand-written source in this package names one.

Each EVM network in `packages/chain-ethereum/chain-package.cjs` carries
JSON-RPC URLs and the list of Pera services the backend serves for it, as
`<CHAIN>_<NETWORK>_RPC_URL` and `<CHAIN>_<NETWORK>_PERA_SERVICES` (`BASE_SEPOLIA_RPC_URL` bakes
`baseSepoliaRpcUrl`). `<CHAIN>_<NETWORK>_RPC_URL` is a comma list: the main node, then at most one public fallback, which the
client falls over to. A paid main node's API key usually rides in its URL, so URLs are never printed
beyond their origin. The fields, env vars and generator lines all come
from that table, so a new network needs no edit here. Its Pera traffic reuses the Pera backend URL of the Algorand network of
the same tier. An empty list leaves the scope with no Pera deployment, so every Pera request for it
is refused. A build whose `CHAINS` lists an EVM chain fails in `tools/dev/generate-config.sh` unless
every one of its networks' RPC URLs is set and baked, so a `CONFIG_ALLOWLIST` that keeps `chainIds`
must keep them too. Each channel workflow in `.bitrise/bitrise.yml` and job in `ci/pipelines.yml`
sets its own `CHAINS`: staging ships every chain, production ships Algorand alone, and
`tools/__tests__/bitrise-chains.test.sh` fails if either drifts. Staging also lists the Pera
services the staging backend serves for each EVM network, which the same test pins. Each EVM network
also gets a fallback on a second provider after its main node, which the test pins too.

Betanet carries chain endpoints only. It has no Pera backend, so its Pera service traffic fails typed
through `createPeraClient`; see [Architecture](../../docs/ARCHITECTURE.md).
