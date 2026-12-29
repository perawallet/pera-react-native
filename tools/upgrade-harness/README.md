# Upgrade harness

Boots the current app over each committed fixture set and checks the stored bytes and LocalNet afterwards.

```sh
pnpm localnet                       # algod on :4001, indexer on :8980
pnpm test:upgrade                   # every set in release-fixtures/ and the Pera 6 sample
pnpm test:upgrade --set v8.0.0/ios  # sets whose id starts with this
```

`pnpm upgrade:affected --base <ref>` prints `affected=true` when the commits since `<ref>` need this run; CI gates the harness job on it. What a new migration needs: [MIGRATIONS.md](../../docs/MIGRATIONS.md#adding-a-migration).

A run of every set takes about four minutes at the default concurrency; the last line prints the time it really took.

Flags: `--sets <dir>` (replaces both default roots), `--set <id prefix>`, `--concurrency <n>` (default 2), `--faults`, `--read-reasons a,b`, `--known-bug <name>`, `--point <site substring>`, `--break <name>`, `--report <file>`. Exit 0 is clean, 1 is a violation, 2 is bad usage or LocalNet down.

## What a boot runs

One vitest process per boot (`apps/mobile/vitest.upgrade.config.ts`). It seeds native stand-ins (MMKV, Keychain, SQLite, crypto, platform driver) from the set, runs the app's own `initRuntime()` and `useAppBootstrap()`, waits until storage and requests are quiet, then dumps the stores in the fixture format and signs one transaction per signable account against LocalNet. The orchestrator in `replay.ts` reads that output and runs the checks in `invariants.ts`.

Each set boots twice. The second boot starts from the state the first one left and must change nothing, since an upgrade is meant to be finished after one launch. It is skipped when the first boot already failed.

A Pera 6 set also runs the app's import and wipe hooks (`apps/mobile/src/__upgrade__/legacyImport.ts`, gated as `RootComponent` gates them). Only the native `LegacyMigration` module and the two remote flags are stand-ins.

## Reading a failure

Each line names the set, the invariant and the account kind or location. `still-signs` with `fetch failed` means LocalNet is not reachable, not that a key was lost. Rerun one boot's inputs from `<workdir>/<set>/<boot>/request.json`.

## Adding a set

A set is its files and an entry in a `manifest.json`; nothing to register in the harness.

| Layout                                      | What the current app upgrades from                              |
| ------------------------------------------- | --------------------------------------------------------------- |
| `release-fixtures/<tag>/`                   | what `<tag>` writes on a new device                             |
| `release-fixtures/stepped/<from>-to-<tag>/` | what `<tag>` makes of `<from>`'s set: one release after another |
| `<root>/pera6/<platform>/<state>/legacy/`   | a Pera 6 store, as the two reads of the native module return it |

The first two are captured with `tools/release-fixtures`. Pera 6 has no tag to capture, so the committed sample under `__fixtures__/pera6-sample/` is built by hand.

## Proving the run catches a bad migration

`--break drop-key-record` and `--break downgrade-to-watch` patch a broken migration into the boot. The run has to exit 1, naming the account kind and the invariant.

## Fault injection

`--faults` discovers injection points from a clean boot, then reboots with one fault per point:

- reads through the migration read kit and Keychain reads, each as `locked`, `unavailable` and `corrupt`
- MMKV, Keychain and SQLite writes
- every `await` in migration-scope code, where the process stops there and the stored state at that moment is booted again

Migration scope is the file list the `no-outcome-logs-in-migrations` override in `.oxlintrc.json` names. The run is bounded to one fault per distinct site (and reason), in the set that reaches it with the most account kinds. A stepped set only takes the sites no other set reaches, so the direct upgrades keep their runs.

A faulted boot is followed by a clean recovery boot unless the faulted state already equals the undisturbed one (`absorbed`). Checks: no secret is deleted, no transient failure becomes a recorded decision, the next clean launch converges to the undisturbed upgrade with every key signing, and a failure that stopped a step is reported. A twin clean boot excludes locations that differ by random draw; `stateDiff.ts` lists the volatile ones with their reason.

`--known-bug locked-keychain-declined` patches in a past defect, a locked Keychain recorded as a declined decision, to show the run catches it. It needs a set where the stranded-record repair has candidates; no committed release set does, so it reports nothing on them.

Pera 6 sets are left out of fault runs, and the run says how many.

`--point` limits the run to sites containing the text, which makes a single fault cheap to reproduce. The full run on one set takes about two and a half minutes.
