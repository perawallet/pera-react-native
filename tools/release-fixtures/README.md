# Release fixtures

Captures the persisted state a release tag writes, so the upgrade harness can replay it against the
current code. Run it once per stable tag; the committed result is the fixture.

```sh
pnpm capture:release-fixtures --tag v8.0.0            # writes release-fixtures/v8.0.0/
pnpm capture:release-fixtures --tag v8.0.0 --verify   # captures again, lists every differing file
pnpm lock:migrations --fixture release-fixtures/v8.0.0/manifest.json

# v8.0.0 booted over the v7.2.3 set, writes release-fixtures/stepped/v7.2.3-to-v8.0.0/
pnpm capture:release-fixtures --tag v8.0.0 --from v7.2.3
```

Exit codes: 0 clean, 1 `--verify` found a difference or the capture itself failed (stderr says which),
2 usage error, unsupported tag or the set already exists. A committed set is never overwritten.

## How it works

`capture.ts` adds a detached worktree of the tag, installs and builds it, copies a driver into the
tag's mobile app, and runs vitest once per platform and scenario. The tag's own
`initRuntime` and `useAppBootstrap` run unmodified; only the native leaves are replaced:

| Leaf                        | Stand-in                                                                       |
| --------------------------- | ------------------------------------------------------------------------------ |
| `react-native-mmkv`         | in-memory instances that record every write                                    |
| `react-native-keychain`     | in-memory store that records every entry                                       |
| `react-native-quick-crypto` | Node WebCrypto                                                                 |
| `expo-sqlite`               | `node:sqlite` files, dumped after the run                                      |
| platform-driver package     | the tag's test services with the real storage, database and migration services |

The package build is part of the capture because workspace packages resolve to `dist/`.

## Stepped sets

A device that installed every release does not hold what a new device on the latest one holds. With
`--from`, the driver starts its stand-ins from the older committed set and creates no accounts, so
the result is what the newer release made of the older state. The older set is always read from
`release-fixtures/`, and it must be captured first. `--verify` takes the same `--from`.

## Determinism

Two captures of one tag are byte-identical. Random bytes come from an HMAC-SHA256 counter generator
seeded with `<tag>/<platform>/<scenario>` (`<from>-to-<tag>/…` for a stepped set), installed over `node:crypto`, `crypto.getRandomValues`,
`randomUUID` and `Math.random`. `Date` is frozen at the tag commit's time. Any HTTP request nothing
mocks fails the run. The capture environment is rebuilt from `PATH`, `HOME` and `TMPDIR`, so a
developer's `CHAINS` or `APP_ENV` cannot change the generated config.

## Layout

```text
release-fixtures/<tag>/          or stepped/<from>-to-<tag>/
  manifest.json                  tag, from, commit, driver, and per-scenario files by sha256
  <platform>/<scenario>/
    mmkv/<instance>.json         one file per MMKV instance
    keychain.json
    database.sql                 sqlite dump
```

Scenarios (`scenarios.ts`): `hd`, `algo25`, `watch`, `ledger`, `joint`, `passkey` (hd plus a passkey)
and `mix` (all six). Platforms are `ios` and `android`; they differ in how the keystore lays out
passkey records.

Every account is derived from the one public mnemonic in `testSeed.ts`. The capture
fails if a stored key is not derived from it.

## Adding a tag or a driver

A tag whose persistence layout an existing driver still boots only needs adding to that driver's
`tags` in `RELEASE_FIXTURE_DRIVERS` (`drivers/index.ts`). The capture's account-kind, seed and
network checks fail the run if the driver does not actually fit.

A tag whose persisted format or runtime wiring differs from `chain-canary21` needs its own driver
under `drivers/<id>/` and an entry in `RELEASE_FIXTURE_DRIVERS` (`drivers/index.ts`) naming the tags
it covers. A driver reads its job from `drivers/contract.ts`, which is copied beside it into the tag,
and writes `run.json` and `pera.db` to the request's output directory.
