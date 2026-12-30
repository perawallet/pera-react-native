# Migrations

Five mechanisms change stored data on upgrade. Each decides when to delete, what a failed read means
and who hears about the outcome. Answering differently per mechanism loses keys in the gaps, so this
record fixes one answer in one kit and the invariants its lint rules enforce.

This is the contract the kit is built to, not a description of code that exists: each piece and each
"Checked by" check lands with its code, so search for a symbol before relying on it.

## Mechanisms

| Id                | Runner                                                                                                                                               | Done marker                                                                                                         | Marker unchanged by                                                                                                                                                         | Where                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `sqlite`          | `initializeDatabase` (`packages/database/src/database.ts`) over `runMigrations` (`packages/database/src/migrator.ts`)                                | A row in `__drizzle_migrations`, written inside the migration's transaction                                         | The transaction rolling back, tag row included                                                                                                                              | `packages/database/src/migrations/`                                                                                     |
| `persisted-store` | `guardedPersist` (`packages/shared/src/utils/guarded-persist.ts`, built on `createGuardedPersist` in `guarded-persist-core.ts`)                      | The `version` stamped on the stored blob                                                                            | Blocking writes until a later hydration reads the blob, so the stored blob is never overwritten; a `migrate` throw is invariant 3's exception                               | Each store's `migrate` option                                                                                           |
| `keystore`        | `@algorandfoundation/provider-migrations`, wired in `extensions/provider/src/keystore/withPeraKeystorePreflight.ts` and `withPeraKeystoreRepairs.ts` | The ledger in the `pera-provider-migrations` MMKV instance (`extensions/provider/src/keystore/migrationsLedger.ts`) | `deferRevisionToNextLaunch` (`extensions/provider/src/keystore/migrations/deferredRevisions.ts`), never a `DeclinedRegister` note for a transient cause, which is permanent | `extensions/provider/src/keystore/migrations/preflight/`, `extensions/provider/src/keystore/migrations/repairs/`        |
| `legacy-import`   | `runMigration` (`packages/migrate/src/migrate/runMigration.ts`)                                                                                      | Step versions under `MIGRATION_STEPS_KEY`, then `MIGRATION_SENTINEL_KEY`                                            | Writing a step's version only after `applied`, or `skipped` for `nothing-to-do`                                                                                             | `packages/migrate/src/migrate/`, `packages/chain-algorand/src/backup/migrate/`, `apps/mobile/native-modules/migration/` |
| `legacy-wipe`     | `wipeMigratedLegacyData` (`packages/migrate/src/migrate/wipeMigratedLegacyData.ts`)                                                                  | None; runs each launch while Pera 6 data exists, behind the remote flag `pera_7_legacy_wipe`                        | Leaving the Pera 6 store as it is                                                                                                                                           | Same as `legacy-import`                                                                                                 |

## Invariants

1. **A secret is deleted only after its replacement is proven to work, or its owner discarded it.**
   In TypeScript migration code, `pera/no-direct-secret-delete` flags a delete of secret material
   unless it runs in the `remove` callback of the imported `deleteVerified`, in a function whose
   first parameter is annotated `DeleteAuthorization`, or, for a keystore record, through the
   `storage` of a keystore revision's `PeraMigrationContext` (the runner supervises that storage).
   The deletes it recognises are the platform wipes, the keystore API deletes (`clearKeystore`,
   `deleteKey`, `removeSecret`, `destroyMasterKey`, `clearAll`, `remove` or `clear` on a `keystore`
   or `secrets` handle) and `remove`, `removeItem` or `delete` of a `k/` or `m/` key. The
   `DeleteAuthorization` parameter must be required and typed exactly that (or `Readonly` of it). A
   platform wipe must pass as its token the first parameter of one of those two functions, held only
   through synchronous array callbacks; another call's `remove` callback counts only if it annotates
   that parameter, since an unannotated one can be handed any value. Inside either function the
   token may only be handed to a call or read as `.proved`: storing, returning or capturing it is an
   error, so it is not replayed after the gate returns (handing it to another function is not
   tracked). A cast to `DeleteAuthorization` is an error: only the gate mints one. `resetLegacyData`
   (Delete all data, where the owner discards everything) stays token-less. Keystore repairs and
   preflight revisions run under a supervisor
   (`extensions/provider/src/keystore/migrations/supervision.ts`) that holds every `remove` of a flat
   copy or `m/` entry and every `k/` rewrite that drops a secret, then drains them through
   `deleteVerified`; a refusal keeps the copy. A refused preflight revision waits for the next
   launch, except the HD-root shadow retirement, which declines the shadow and hides it from
   adoption.

    Native code is checked by `pera/no-direct-native-secret-delete` (lanekeep, text-level; the
    deletes, the `LegacyDataWiper` entry-point shape and the allowlisted sites are in
    `lanekeep/README.md`).

    Not checked: IndexedDB deletes, raw-storage deletes of flat records with no `k/` or `m/` prefix,
    wipe calls and `DeleteAuthorization` casts outside the migration folders, and the text-level
    limits of the native rule (an editor handed between functions, Kotlin `File(dir, "x.db").delete()`,
    `with(prefs.edit()) { clear() }`, a bridge passing a literal `val proved = 1`). No exception is a
    suppression comment: each is a named, spec-pinned constant in the rule. Checked by: lint; each
    rule's spec.

2. **A failed read is never "nothing there".** Every read of pre-existing data in migration code
   yields a `ReadResult`. `failed` becomes `absent` only through `treatFailedAsAbsent`, and never on a
   read that decides a deletion or a done marker. Checked by: lint, with `pera/no-swallowed-migration-errors`
   (oxlint, TypeScript) and `pera/no-swallowed-native-migration-errors` (lanekeep, Swift and Kotlin).
   Both flag a catch that drops the failure, and a default of `[]`, `{}` or `null` (`.orEmpty()` in
   native code) on a read; Swift `try?` is flagged too. A genuinely optional read takes
   `// allow-swallow: <reason>` on the reported line (or first in a TypeScript catch block, where the
   formatter moves it). Locked keystore steps cannot take the marker, so the TypeScript rule skips
   them. Also checked by the `parseBridgedRead` spec.
3. **A transient failure is retried, never recorded as a decision.** A run that ends `deferred`,
   `failed` or `refused` leaves its done marker unchanged and runs again next launch. The one stated
   exception: a store whose `migrate` throws boots on defaults, with its prior bytes kept in
   quarantine and in the snapshot. Checked by: `pnpm test:upgrade --faults` (marker unchanged, retry runs).
4. **Every outcome reaches telemetry.** The runner of each mechanism, never the migration body, emits
   one `run` event for the revision through `reportMigrationOutcome` on every exit path, because SQL files and
   the upstream keystore module cannot emit. Only `legacy-import` and `legacy-wipe` bodies hand counts
   back, the SQLite runner counts what it applied (`changed`) and what needed a recovery
   (`recovered`), the keystore runner derives its counts from the supervisor, and a store reports
   through its `migrationCounts` option; the other runners emit without `counts`. `guardedPersist`
   emits one `run` event whenever it migrates a stored blob, `applied` only once the migrated blob is
   written back. A preflight revision also emits one `deferred` event with reason `undecryptable` per
   record that did not open under the master key, per revision that tried it, so a foreign flat record
   opened by both 0002 and 0004 counts twice. Nothing is emitted for a set marker, a legacy
   mechanism with no legacy data, or a maintenance pass with nothing to do. Checked by: lint.
   `pera/no-outcome-logs-in-migrations` flags `logger.info` and `logger.warn` in migration code (a
   diagnostic uses `logger.debug`). `pera/migration-runners-report` flags a `reportMigrationOutcome`
   call outside the kit and the runners registered in `.oxlintrc.json`, and a registered runner's exit
   that emits nothing; one that emits nothing by design takes
   `// oxlint-disable-next-line pera/migration-runners-report -- <reason>` naming a no-event case. The
   check is syntactic, so a runner's spec covers a throwing callee or a conditionally reporting helper.
5. **A shipped migration never changes; a fix is a new migration.** Checked by: `migrations.lock` at
   the repository root, one `<mechanism> <migrationId> <sha256>` line per migration, which
   `pera/shipped-migrations-unchanged` holds the files to and `tools/check-migration-lock.mjs`
   rejects a changed or removed line of, relative to a base ref. A released-version fixture is a
   `fixture <path> <sha256>` line, written for a captured set (`pnpm capture:release-fixtures`) over its
   `manifest.json`, which pins every file of the set by hash; `releaseFixtureSets.spec.ts` checks
   those file hashes. The hash reads CRLF as LF and drops a leading licence block comment, so the
   yearly header bump is not an edit. The hash covers the SQL file and the keystore
   preflight or repairs module file. Store migrations (inline, `<store>.migration.ts` or `<store>.v<n>.migration.ts`) and
   upstream `keystore-core` revisions are not covered by the rule. A legacy-import step is fixed in
   place and re-run by bumping its version in `stepVersions.ts`, so it is not hashed, and no check
   holds a step-file change to a bump.
6. **Every released persisted format has a fixture, and every key that signed before an upgrade
   signs after it, straight to current or one release at a time.** The upgrade is also finished
   after one launch. Checked by: the harness, replaying each release under "Decided questions" both
   directly and stepped through the release after it, then booting a second time; lint
   (`pera/store-migration-fixtures`) for persisted stores.
7. **The oldest bytes before an unreleased snapshot's migrations are on disk before any migration's
   first write to a store blob or keystore record.** A later migration while the snapshot is held
   does not copy again, so a restore returns to the earliest state. The one exception is a `k/`
   record holding a `SECRET_FIELDS` field, which a rewrite seals through `sealAndVerify` instead of
   copying. Checked by: a kill-midway spec; the harness.
8. **No event carries a secret, address, name, key id or raw error message.** Checked by: the closed
   event type (a type test); `pera/no-secret-in-logs`.

The boot-time passes `resealLegacyMaterial`, `repairQuantumMaterial`, the passkey split and the
master-key check run outside the ledger (`runKeystoreMaintenance` in
`extensions/provider/src/singleton.ts`). They belong to `keystore` as `keystore-maintenance/<pass>`,
are not locked, and their caller is their runner. The master-key check acts when sealed material
exists and no copy of the key reads. If every copy is gone or unusable, it tries the passkey module's
copy and stores it back once it opens the records, emitting `restore` `applied`. Otherwise it emits
`deferred` with the read's reason, or `undecryptable` when no copy exists, and fails the boot instead
of showing accounts that cannot sign. "Keystore generations" has the way on from there. With no
keystore record at all, an `undecryptable` or `corrupt` key seals nothing, so the check deletes every
copy and emits `delete` `applied` (`failed` if the delete throws), and the next write mints a new key.
Device secrets (`device-secret/<deployment>`) can be made again, so they never fail the boot. When
they are all that is sealed and every copy of the key is missing or broken, the check deletes them,
emits `delete` `applied` as `device-secret`, and then treats the key as above. While a copy may still
come back, or the passkey module's copy may still open them, it deletes nothing, emits the `deferred`
event and carries on. Neither launch counts for the keystore snapshot or releases it. The engine mints
a master key only into an empty store. So when every copy is missing or broken, the spare copy is tried
once more before any other key is sealed, and device secrets that still don't open are deleted.

## Outcomes

| Outcome    | Meaning                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------- |
| `applied`  | Changed what it was meant to change.                                                               |
| `skipped`  | Not its turn, or nothing to do: flag off, an earlier step pending, no data.                        |
| `deferred` | Should have run and could not, because of a fault. Nothing changed.                                |
| `failed`   | Started, then a write or call threw. Rolled back where the mechanism can.                          |
| `refused`  | The verified-delete gate refused a delete, or the SQLite runner refused a schema it won't migrate. |

A marker advances on `applied` and on `skipped` with `nothing-to-do`. A skip for `flag-off`,
`waiting-on-step` or `snapshot-exists` is not done, or a step would never run once its flag turned on.
A `deferred` step keeps its marker, except a Pera 6 import step whose source no retry can read (below):
it reports `deferred` with the read's reason and its marker advances, because one step that never
finishes would keep the whole import pending. There is no permanent-failure outcome: anywhere else
`corrupt` and `undecryptable` data defer and report on every launch, because deciding it is gone is the
loss this design prevents. The exception does not decide that either, since the Pera 6 store stays.

Pera 6 account names, order and backed-up marks (`pera_database`, Android) are applied only as an account is
imported. While that file reads `locked`, `unavailable` or `unknown` the import of accounts defers, for two runs
at most (a launch or a Retry each count as one): some of those faults never clear, and missing names cost less than
missing accounts. After that, or at once when it is `corrupt`, the accounts are imported without them and an error
is logged. Muted accounts have a step of their own, so they keep deferring unless `corrupt` or `undecryptable`.

A Pera 6 source that holds no account is an exception: contacts, passkeys and WalletConnect. When its read
is `corrupt` or `undecryptable` the step reports `deferred` with that reason and finishes, because a step
that never finishes would keep the whole import pending. A read that is `locked`, `unavailable` or `unknown`
ends the same way once two runs have waited for it (`MAX_EXTRAS_READ_DEFERRALS`), as for the account names:
some of those faults never clear.

Such a step still owes its data. Before its marker moves, the gate store records it in `stepsWithoutData`
with the version it held, so a crash in between leaves the step pending and never done without its data.
The Pera 6 store then stays: both wipe paths end `steps-pending` while any step is recorded, whatever the
source reads on that launch, because a fault that clears later would otherwise let the wipe delete data
nothing imported. The next import that runs takes the step from the recorded version, so one that never ran
does its first run in full, and the record is dropped only after the marker of a run that got the data is
written. Nothing starts that import: the gate counts markers only, since a source that never reads would
ask the user to import on every launch. A bumped step, which brings the gate back, is what runs it.

The Pera 6 PIN is another exception. A `corrupt` or `undecryptable` PIN finishes the `auth` step, because
the user can replace it and a step that never finishes would keep the whole import pending. The security
store's `legacyPinImport` stays `owed`, and the app asks for a new PIN before it can be used, until one is
set. A PIN that read `locked`, `unavailable` or `unknown` is `owed` too, but its step runs again next launch.

## Migration code (lint scope)

The lint rules apply to these paths, and to nothing else:

| Area            | Paths                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database        | `packages/database/src/migrations/`, `packages/database/src/migrator.ts`                                                                                                                                                                                                                                                                                            |
| Import          | `packages/migrate/src/`, `packages/chain-algorand/src/backup/migrate/`, `extensions/platform-react-native/src/services/migration.ts`, `apps/mobile/native-modules/migration/ios/`, `apps/mobile/native-modules/migration/android/src/main/`                                                                                                                         |
| Keystore        | `extensions/provider/src/keystore/migrations/`, `extensions/provider/src/keystore/withPeraKeystorePreflight.ts`, `extensions/provider/src/keystore/withPeraKeystoreRepairs.ts`, `extensions/provider/src/keystore/repairQuantumMaterial.ts`, `extensions/provider/src/keystore/passkeyCredentials/`, `extensions/provider/src/keystore/resealLegacyMaterial.web.ts` |
| Persisted store | `packages/shared/src/utils/guarded-persist-core.ts`, every `<store>.migration.ts` and `<store>.v<n>.migration.ts` file, and the function passed as the `migrate` option of any `guardedPersist(...)` call                                                                                                                                                           |

Excluded from the TypeScript rules: `__tests__/`, `__fixtures__/`, files named `*Fixture*`, and the
kit's own `src/migration/` folder, where the gate, reader and snapshot work. In the native folders,
`pera/no-swallowed-native-migration-errors` skips files named `*Fixture*`, the iOS and Android
`MigrationSimulator` files and the Android `fixtures/` package. `pera/no-direct-native-secret-delete`
excludes nothing there, since those folders ship whole, simulator and fixtures included.

`.oxlintrc.json` mirrors the TypeScript rows; a persisted-store `migrate` is checked only when it is
inline, declared in the file that calls `guardedPersist`, or in one of the store migration files.

## Read result

```text
ReadFailureReason = 'locked' | 'corrupt' | 'undecryptable' | 'unavailable' | 'unknown'
ReadResult<T> = { status: 'read'; value: T } | { status: 'absent' } | { status: 'failed'; reason: ReadFailureReason }
```

Helpers, all exported from `@perawallet/wallet-core-shared`:

- `readValue<T>(value: T): ReadResult<T>`, `readAbsent(): ReadResult<never>`,
  `readFailed(reason: ReadFailureReason): ReadResult<never>`
- `isRead<T>(result)` and `isFailed<T>(result)` type guards; `matchRead<T, R>(result, { read, absent,
  failed }): R`; `unreachableRead(result: never): never`, the throwing `default` of a `switch`
- `treatFailedAsAbsent<T>(result, because: string): ReadResult<T>`, the only collapse of `failed` into
  `absent`; `because` stays on the device
- `parseBridgedRead<T>(raw: unknown, parseValue: (value: unknown) => T): ReadResult<T>`: a non-object,
  unknown `status` or unknown `reason` gives `failed`/`unknown`; a `read` with a missing or null
  `value`, or a `parseValue` that throws, gives `failed`/`corrupt`.

### Wire shape

The native modules return one of these maps, and `parseBridgedRead` decodes it:

```text
{ "status": "read", "value": … }  |  { "status": "absent" }  |  { "status": "failed", "reason": "<ReadFailureReason>" }
```

Bytes cross as base64 inside a `read` value. How each platform maps its errors onto these results,
what JS receives and how iOS picks the Pera 6 store are in the
[migration native module's README](../apps/mobile/native-modules/migration/README.md).

## Outcome reporter

`reportMigrationOutcome(event)` is the one way a migration reports. Its types, in
`@perawallet/wallet-core-shared`:

```text
MigrationMechanism   = 'sqlite' | 'persisted-store' | 'keystore' | 'legacy-import' | 'legacy-wipe'
MigrationOperation   = 'run' | 'delete' | 'snapshot' | 'restore' | 'release' | 'rebuild'
MigrationOutcome     = 'applied' | 'skipped' | 'deferred' | 'failed' | 'refused'
MigrationAccountKind = 'hd' | 'single-key' | 'post-quantum' | 'hardware' | 'multisig' | 'watch'
MigrationCounts      = { seen, changed, downgraded, failed, refused, recovered, skipped, deferred, declined: number }
MigrationOutcomeEvent = {
  mechanism: MigrationMechanism; migrationId: MigrationId; operation: MigrationOperation
  counts?: Partial<MigrationCounts>; accounts?: Partial<Record<MigrationAccountKind, number>>
} & MigrationOutcomeResult
MigrationOutcomeSink = (event: MigrationOutcomeEvent) => void
```

`MigrationOutcomeResult` pairs each outcome with the reasons its row allows, so a `skipped` cannot
say `threw`. `accounts` counts by custody (a `local` account with no seed is `single-key`):

| Outcome    | Reasons                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `skipped`  | `nothing-to-do`, `flag-off`, `waiting-on-step`, `snapshot-exists`, `opted-out`                                                           |
| `deferred` | any `ReadFailureReason`, `not-hydrated`, `write-failed`                                                                                  |
| `failed`   | `threw`, `write-failed`, `timed-out`                                                                                                     |
| `refused`  | `source-unread`, `replacement-unread`, `no-replacement`, `mismatch`, `proof-threw`, `refused-earlier`, `schema-newer`, `schema-diverged` |

- `reportMigrationOutcome(event): void` never throws. With no sink bound it buffers the first 200
  events (`MIGRATION_EVENT_BUFFER_LIMIT`), because keystore revisions run before `provider.initialize()`.
- `setMigrationOutcomeSink(sink: Nullable<MigrationOutcomeSink>): void` binds and flushes in order.
- `migrationGroupingKey(event)` gives `migration:<mechanism>:<migrationId>:<operation>:<outcome>:<reason|none>`.
- `migrationId(value: string): MigrationId` throws unless `value` matches `/^[a-z0-9][a-z0-9_./-]{0,79}$/i`,
  and its argument is built only from code constants. `MigrationId` is a branded string and casting to
  it is banned by `pera/no-migration-id-cast`, as for `I18nKey`.

Id formats: the SQL tag (`0028_asset_prices_usd_change_24h`), which for a SQLite `run` or `rebuild` is
the newest bundled tag whatever the run did; `<store name>/v<to version>`;
`keystore-preflight/<n>`, `keystore-core/<n>`, `keystore-repairs/<n>` and `keystore-snapshot`;
`legacy-import/<step>/v<step version>` and `legacy-import/gate`; `legacy-wipe/store` and `legacy-wipe/orphaned-secrets`;
`keystore-maintenance/<pass>` with pass `reseal`, `quantum-repair`, `passkey-split`, `master-key`,
`device-secret`, `reconcile`, `reconcile-found-keys`, `reconcile-keyless-records` or `reconcile-removals`.

### What never appears in an event

Key material, addresses, account names, key ids, storage keys, raw error messages or stacks, device
ids, free text. Addresses are out because one ties an event to a person, and counts already answer
"how often".

### Sinks

`createMigrationOutcomeSink(crashReporting: CrashReportingService, analytics: AnalyticsService)`
returns the production sink. It sends:

- Every event to `crashReporting.logBreadcrumb(migrationGroupingKey(event))` and to
  `analytics.logEvent('migration_outcome', payload)`. The payload keys are `mechanism`,
  `migration_id`, `operation`, `outcome`, `reason`, `seen`, `changed`, `downgraded`, `failed`,
  `refused`, `recovered`, `skipped`, `deferred`, `declined` and `accounts_<kind>` (with `-` replaced by `_`).
- `crashReporting.recordNonFatalError(new MigrationOutcomeError(event), migrationGroupingKey(event))`
  as well, when the outcome is `deferred`, `failed` or `refused`, or `counts.downgraded > 0` or
  `counts.failed > 0` or `counts.recovered > 0`: a shipped migration failing in the field must reach
  crash reporting.
  `MigrationOutcomeError` is an `Error` whose message is the grouping key and nothing else.

Crash reporting collects on every signed release whatever the analytics consent, so the outcomes that
explain a lost wallet always arrive; analytics is consent-gated and carries the quiet rates. Not
`logger`: only `error` and `critical` leave the device (`packages/shared/src/utils/logger.ts`).

### Pera 6 import and wipe

How `legacy-import` and `legacy-wipe` map their results, gate decisions and per-account import results
onto events is in the [`@perawallet/wallet-core-migrate` README](../packages/migrate/README.md).

## Verified-delete gate

```text
SecretKind    = 'signing-key' | 'seed' | 'passkey-credential' | 'master-key' | 'session-key'
SecretProof   = { kind: SecretKind; source, replacement: () => Promise<ReadResult<Uint8Array>> }
DeleteRefusal = 'source-unread' | 'replacement-unread' | 'no-replacement' | 'mismatch' | 'proof-threw'
VerifiedDeleteRequest = {
  mechanism: MigrationMechanism; migrationId: MigrationId
  secrets: ReadResult<readonly SecretProof[]>
  remove: (authorization: DeleteAuthorization) => Promise<void>
}
VerifiedDeleteResult =
  | { outcome: 'applied'; proved: number }
  | { outcome: 'skipped'; reason: 'nothing-to-do' }
  | { outcome: 'refused'; reason: DeleteRefusal }
  | { outcome: 'failed'; reason: 'write-failed' }
deleteVerified(request: VerifiedDeleteRequest): Promise<VerifiedDeleteResult>
```

`DeleteAuthorization` is `{ readonly proved: number }` plus a brand keyed by a non-exported
`unique symbol`, so only the gate can mint one. `secrets` enumerates every secret `remove` destroys,
except those the owner discarded (below).

- `secrets` failed gives `refused` with `source-unread`. `secrets` absent gives `skipped`, and `remove`
  is not called. `readValue([])` gives `applied` with `proved: 0` and calls `remove`: a store with only
  watch or hardware accounts holds no secret and is still wiped.
- Per proof, `source` runs first: not `read` is `source-unread`. Then `replacement`: `absent` is
  `no-replacement`, `failed` is `replacement-unread`; a throwing thunk is `proof-threw`; unequal under
  a constant-time compare, empty, or the same buffer from both thunks is `mismatch`.
- All or nothing per call. The first refusal stops it and nothing is deleted.
- Both buffers are zeroed with `.fill(0)` in a `finally` (`pera/secret-buffer-zeroed`); thunks return a
  copy, never a view of a buffer they keep.
- It never throws; a throwing `remove` gives `failed` with `write-failed`. One `delete` event per call.

### What counts as proof

Both thunks return the same derivation, the replacement's coming from actually unsealing it. Presence is never proof.

| Kind                 | Both thunks return                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `signing-key`        | The public key derived from the copy                                                                          |
| `seed`               | The seed or entropy bytes                                                                                     |
| `passkey-credential` | The private key bytes                                                                                         |
| `master-key`         | The plaintext of one record sealed under the kept key, opened with each copy (works for non-extractable keys) |
| `session-key`        | The bytes                                                                                                     |

For keystore records the `signing-key` comparison is on canonical material: a 64-byte libsodium
secret key stored flat and the PKCS#8 re-encoding in `m/` count as the same key. A repair that
proves a copy different, or has no replacement for it, keeps the copy and notes the record as
declined. One whose proof cannot be read keeps the copy and defers the revision to the next launch.

A PIN is not gated: losing it cannot cost funds. The precedent is `sealAndVerify` and
`holdsSameMaterial` in `extensions/provider/src/keystore/migrations/sealing.ts`.

Discarded secrets are the one authority besides a proof, and are left out of `secrets`: keys of an
account the user removed in the app (`removedKeyAddresses` in
`packages/migrate/src/store/migrationGateStore.ts`, and `useAccountRemovalTombstoneStore` in
`packages/accounts`, which names what `reconcileAccountsAndKeys` finishes deleting). A seed saved
before the user confirmed it, still marked provisional and held by nothing, is removed by that pass
outside the gate, on native only. Any other secret
with no replacement refuses with `no-replacement`. A file missing from disk is never a reason to
delete: the orphan path needs the same persisted import results and proofs as the store path.

HD wallets are one proof for the wallet's entropy. The wallet's per-address keys are deleted under
it: each derives from that entropy at the path the import checked against the address before it wrote
a proof-grade result, so equal entropy plus that result is a key deriving the same address.

The platform delete entry points take the token as the first parameter, plus the exact secrets they may
delete:

```text
MigrationService.wipeLegacyData(authorization: DeleteAuthorization, scope: LegacyWipeScope): Promise<void>
MigrationService.wipeOrphanedLegacySecrets(authorization: DeleteAuthorization, secrets: LegacySecretRef[]): Promise<boolean>
MigrationService.getOrphanedLegacySecrets(): Promise<ReadResult<LegacySecretInventory>>
```

Native code that finds a secret outside the scope it was given deletes nothing and throws, and the
gate reports that as `failed`. See the [native module README](../apps/mobile/native-modules/migration/README.md#wipe-scope).

## Snapshot

A snapshot copies store blobs and keystore records only: a way back, not a backup.

- **SQLite, legacy import:** none. The transaction rolls back and the Pera 6 store is the copy. A
  rebuild keeps the old file as `<name>.aside` (see "SQLite recovery").
- **Persisted store:** `guardedPersist` injects `persistedStoreSnapshots` into the core, which calls
  `takeSnapshot` before `migrate` when the stored version is below the code version, under
  `snapshotKeyFor(name)` in the same storage. If the copy is not on disk, `migrate` does not run and
  the store boots on defaults with writes blocked. Its `removeItem` also calls `discardSnapshot`.
- **Keystore:** `holdUntilSnapshotted` in `withPeraKeystorePreflight.ts` wraps every revision of the
  preflight, upstream and repairs modules. The first to run in a launch calls
  `ensureKeystoreSnapshot()`, which copies the keystore instance into `peraMigrationNoteStore()` under
  `com.perawallet.wallet/snapshots/keystore`, never into the keystore's own instance, which mints its
  master key only while empty and which upstream adoption scans. If the copy fails, all three modules
  defer and nothing is rewritten. The copy holds `m/` values, flat records shaped as a sealed payload
  and the `k/` records that decode with no `SECRET_FIELDS` name, as stored (`keystoreSnapshotKeys`).
  Plaintext flat records, a `k/` record holding a secret name, the ledger, the layout stamp and the
  master key are left out. `clearKeystore()` calls `clearKeystoreSnapshots()`, which discards the copy
  and compacts the note store.
  Removing an account calls `forgetRemovedKeys()` before its live keys go: its records leave the copy
  and `::displaced`, except any a held account's key needs, by the links in the copy and the live
  keystore. When a held key's parent can't be read, or the copy can't be rewritten, nothing leaves and
  the removal's tombstone stays: each boot tries again until it works or the snapshot is released.

```text
MigrationSubject  = { mechanism: MigrationMechanism; migrationId: MigrationId }
MigrationSnapshot = { takenAt: number; launches: number; entries: Record<string, string> }
                    // takenAt is epoch ms; entries maps each key to its value exactly as stored
SNAPSHOT_MIN_AGE_MS = 2_592_000_000 // 30 days
SNAPSHOT_MIN_LAUNCHES = 5

snapshotKeyFor(storeName): string      // `<name>::snapshot`
displacedKeyFor(snapshotKey): string   // `<snapshotKey>::displaced`
snapshotLaunchesKeyFor(snapshotKey): string // `<snapshotKey>::launches`; `snapshotMigratedAtKeyFor` is `::migratedAt`
takeSnapshot({ subject, notes, snapshotKey, source, keys: readonly string[], now }): 'taken' | 'exists' | 'empty'
    // throws SnapshotWriteError if the copy is not on disk; 'empty': no key had a value
readSnapshot(notes, snapshotKey): ReadResult<MigrationSnapshot>
restoreSnapshot({ subject, notes, snapshotKey, target, now, canDisplace? }): ReadResult<number>  // entries restored
noteSnapshotLaunch(notes, snapshotKey): void
releaseSnapshotIfDue({ subject, notes, snapshotKey, now, isMigrationDone, isHealthy }): boolean
discardSnapshot(notes, snapshotKey): void
```

`notes`, `source` and `target` are `QuarantinableStorage` (`guarded-persist-core.ts`, which stays free
of the logger: the kit reaches it through the injected `PersistedStoreSnapshots`). Each function emits
its own `snapshot`, `restore` or `release` event; the release checks are thunks, called once age and
launches pass. The keystore binding, in `@perawallet/wallet-extension-provider`, is
`takeKeystoreSnapshot()`, `restoreKeystoreSnapshot()` and `clearKeystoreSnapshots()`. On the extension,
`AuthenticatedKeyValueStorage` seals the copy of an authenticated key under its own name.

**First snapshot wins until released**: the oldest bytes are the most useful. A later migration inside
the window restarts retention (`::migratedAt`, launch count reset) but is not copied, so a restore
loses what it changed, and a keystore record created after the first copy has no copy at all.
**Release.** `noteSnapshotLaunch` counts one launch per process per snapshot, at a store's first
hydration and in `runKeystoreMaintenance` (`extensions/provider/src/singleton.ts`). A snapshot is
released when all of these hold:

- Migrations are done: the store's blob on disk is at the code version, tracked by `guardedPersist`
  (re-reading the store's key makes `gateWritesOnHydration` drop its writes), checked at the first
  hydration that read a blob (web storage can start locked); no keystore module has a deferred
  revision (`isModuleDeferred`).
- `SNAPSHOT_MIN_AGE_MS` and `SNAPSHOT_MIN_LAUNCHES` have passed, from the later of `takenAt` and
  `::migratedAt`; a clock behind that is never due. A copy that no longer parses is released on launches.
- This launch is healthy: no quarantine or blocked writes; for the keystore, `keystore.ready` resolved
  and `readPersistedKeys().failedIds` is empty (no unsealing needed).

**Restore** is never automatic: a recovery flow or a fixing migration runs it. It first saves what it
displaces under `displacedKeyFor(snapshotKey)`, where an earlier entry wins, never removes a key and
restores nothing if that save fails or `canDisplace` refuses a value (the keystore refuses a record
holding a plaintext key, which the note store must never hold), so it destroys no secret. A keystore
restore does not rewind the migrations ledger: pair it with `resetKeystoreMigrationModule` and a relaunch.

## SQLite recovery

`initializeDatabase` wraps `runMigrations` so a broken local database never keeps the wallet from
launching and never destroys what the network can't rebuild: the cache is disposable,
`submission_attempts`, `transaction_batches` and `review_approvals` are not.

- **Tag check.** Applied tags, ordered by id, must be the first n sorted bundled tags, or
  `runMigrations` throws `DatabaseSchemaMismatchError` before applying anything: `newer` when every
  tag past the matching prefix is unknown and sorts after the newest bundled one (a downgrade or a
  restored backup), `diverged` for a gap, an unknown older tag or reordered ids.
- **Error kinds.** `classifyDatabaseError` reads SQLite's own result text along the `cause` chain:
  `unreadable` (`file is not a database`, `malformed`), `transient` (disk full, I/O, locked, cannot
  open) and `rejected` (anything else). A file iOS keeps closed before first unlock fails to open, so
  it is `transient`: reading it as corrupt would move a healthy database aside.
- **Ladder.** With a `recovery` policy, a failed run reports, then: a `rejected` failure clears the
  cache (never `RESET_PRESERVED_TABLES`) and reruns. A failure that survives that, an `unreadable`
  file and a schema mismatch rebuild the file on a host implementing `moveAside` and `restoreAside`:
  read the salvage, move the file aside, migrate a fresh one, copy the salvage in, call `onReset`. If
  the fresh file can't be built, `restoreAside` puts the original back and the original error
  surfaces. A `transient` error clears nothing and moves nothing; the next launch retries.
- **Salvage.** The three user-state tables only, copied by the columns both schemas share with a
  plain `INSERT`, so a row the new schema rejects is counted as `failed`. The phishing lists reseed
  from the bundled snapshot when empty, and copying them across the bridge would slow the rebuild.
  A `transient` error while reading or copying aborts the rebuild (the original file goes back)
  rather than counting rows as dropped. Salvage copies values as they are: a migration that
  transforms values in a preserved table must also keep reading the old format, or those rows
  arrive unconverted.
- **Kept file.** `moveAside` renames `pera.db` with its `-wal` and `-shm` to `pera.db.aside*`, so
  rows a salvage dropped stay readable. The previous kept copy rotates to `pera.db.aside.prev*`
  first, because a rebuild whose fresh file fails and can't be undone leaves the original only in
  the kept slot, and a part-way move puts every file back. The kept copies cost two file sizes
  until a wipe: Delete All Data and the duress wipe call `discardKeptDatabase`. The browser's
  service has no aside methods: it gets the tag check and the events, not the rebuild. There a
  `newer` schema is reported and the handle published without migrating, so a rolled-back build
  keeps running; `diverged` still fails startup.
- **Open failures.** A failure before the file opened is rebuilt only when `unreadable`, since no
  rows were read to salvage; any other kind surfaces and the next launch retries.
- **Handle.** `getDatabase()` throws until the run and any rebuild finish; `instance` is assigned
  once, and only if no reset or delete orphaned the run.
- **Events.** Id is the newest bundled tag. A run that applied migrations is `run` / `applied` with
  `changed` and `recovered`; an up-to-date launch emits nothing. A failure is `run` / `failed` /
  `threw`, `deferred` / `corrupt` for an unreadable file, or `refused` / `schema-newer` or
  `schema-diverged`. A rebuild adds `rebuild` / `applied` with `seen`, `changed` and `failed` rows, or
  `rebuild` / `failed` / `threw`.

## Accounts store

A legacy record the store's `migrate` cannot decode, or can only decode as a keyless watch account,
is kept as persisted in `preservedRecords`, which has no retention window, unlike the snapshot. The
run event counts them as `failed` and `downgraded`. Only a payload stored at v0 to v4 decodes records.

A hydration whose read or snapshot failed blocks the store's writes, since the stored blob is then
the only copy. `ensureAccountsWritable()` retries a failed hydration once and otherwise throws
`AccountsStorageUnavailableError`; `setAccounts` throws it for an added account meanwhile, so no
account a restart would lose is created.

A failed hydration still leaves `hasHydrated()` true on the defaults, which read as a wallet that
uses no key or seed. So no deletion judged by the accounts store may rest on `hasHydrated()` or the
write block alone: each asks `isAccountsStoreTrustedForDeletion()` and refuses otherwise. That covers
the legacy wipe, the import-seed sweep and discard, seed removal (`requirePasskeyAnchorSeedIds`,
resolved by `removeKeyTree` before its first delete), the removed-account connection sweep and
`deleteAccountKeys`. A key a `preservedRecords` entry names, or an ancestor of one, counts as held
(`heldKeyIds`); the record is searched as text, never parsed.

An authority lives in `account_chain_state`. One recorded before any sync read the account is a row
with `is_synced = 0`, which no balance or sync read sees, and a sync replaces it. v8 moves the store's
old authority maps there in two steps, because the store migrates before the database is open: the
`migrate` puts them in `stagedAuthorities`, in the write that removes them, and
`moveStagedAuthorities` inserts the rows at boot and clears the field once they are in. A row already
there wins. An authority with no network gets the selected one, saved before the insert, so a launch
that dies in between can't file it twice. An entry whose network or chain this build can't place
stays staged. A move that throws reports a `persisted-store` `run` under
`accounts-store/settle-authorities`, `failed` / `write-failed`, and nothing otherwise. The next launch
moves them again.

A recorded row is deleted at boot once no account holds its address. It is not among the tables a
recovery keeps (see "SQLite recovery"), so a database that was cleared or rebuilt has no authority
for an account until its next sync.

`settleCardSession` runs right after it and decides which network the card tokens stored under the
old ids belong to, which the v1 flag never said. The card store's escrow card names it, and failing
that a wallet that only ever registered on mainnet. That is not proof: registration is best effort,
so testnet use it never recorded goes unseen. A store that hasn't hydrated, has a quarantined blob,
blocks its writes, or has a record the storage lists but won't hand out (`isPersistedStoreIntact`) is
no evidence. Until it is settled nothing reads or sends those tokens. It never moves them: mainnet
keeps the old ids, and tokens that can't be shown to be mainnet's are removed, which signs the user
out once. It reports only
`card-session-store/settle-network`, `deferred` / `not-hydrated` or `failed`.

## Accounts and keys reconciliation

The accounts store and the keystore are separate blobs, so one can lose its records while the other
keeps every key. `reconcileAccountsAndKeys` runs at boot, after `backfillAccountRecords()`, and
compares them:

- Keys no account or preserved record names are rebuilt into account records by each chain's
  `recoverKeyRecord`, named and ordered from the quarantined accounts blob or the snapshot, and
  offered on the `FoundWallets` screen. Declining offers them again next launch.
- An account whose key is missing from the keystore is marked, and its screen says to restore it from
  the recovery passphrase.
- On native, a new wallet's seed is saved before it is named, and an HD import may save one before the
  user picks addresses, so both are marked provisional first (`kms-provisional-seeds`). The mark is
  cleared just before the account is written: a kill in between leaves an unused seed rather than a
  mark on a used one. The pass removes a marked seed that no account, preserved record, passkey
  credential or stored accounts blob names, and only unmarks the rest. It removes none while the blob
  is quarantined or damaged, since that hydrates as an empty store. The extension removes none: its
  storage writes can be lost unseen, leaving the mark and not the account. It marks HD imports all the
  same, so the seed of one abandoned there stays, and is not offered as a found wallet.
- Removal writes a tombstone, then drops the record, then the keys. An interruption leaves a key the
  tombstone lets the next boot delete through `deleteVerified`, so a removed account is never offered
  back.
- A removal keeps the account's seed while the seed may derive a held account's missing key: the key's id
  names that seed, or names one that is gone too, since the same phrase may have been imported again
  under another id. A key that is still listed counts as missing when its seed is gone. The tombstone stays, which isn't a failed delete, and each boot tries again until that
  key is back or its account is removed.

The pass only reads `accounts-store::quarantine` and `accounts-store::snapshot`. It classifies nothing
while the accounts store is untrusted or any keystore record failed to decode, and reports one
`deferred` event. Events are `operation: 'run'`, `mechanism: 'keystore'`, and are not emitted at zero:

| Id (`keystore-maintenance/…`) | When                          | Outcome                                                           |
| ----------------------------- | ----------------------------- | ----------------------------------------------------------------- |
| `reconcile`                   | Accounts store untrusted      | `deferred`/`not-hydrated`                                         |
| `reconcile`                   | A keystore record undecodable | `deferred`/`corrupt`                                              |
| `reconcile`                   | The pass throws               | `failed`/`threw`                                                  |
| `reconcile-found-keys`        | Keys with no account          | `applied`, `counts.seen` and `counts.failed`, `accounts` by kind  |
| `reconcile-keyless-records`   | Accounts with no key          | Same shape                                                        |
| `reconcile-removals`          | Tombstones to finish          | `applied` with `seen` and `changed`, or the gate's `write-failed` |

Found and keyless counts go out as `applied` with `counts.failed > 0` because that is what makes the
sink record a non-fatal: they are what a lost wallet looks like.

The extension runs the pass after the vault unlock, and only in a page that is the sole one open: a
key another page has saved but not yet stored an account for would look unused. With another page
open it is left to a later boot, with no event (`reconcileIfOnlyPage.web.ts`). Records the vault key
cannot open count as undecodable there. The offer is a state of the shell, not a route, since the
extension mounts onboarding and the main routes separately.

## Keystore generations

A master key that is gone from an iPhone's Keychain can come back, and until then it is the only
thing that opens the sealed records. So the way past the launch error never clears them: it opens the
next keystore generation beside the old one.

A master key written on iOS stays on its device (`AfterFirstUnlockThisDeviceOnly`). Entries written
without it still travel in encrypted backups and device transfers, and no pass rewrites them, since a
failed rewrite would lose the only copy. No read names an accessibility, so both kinds are found.

- Generation 1 has the names every released version uses. Generation `n` adds `-n` to the keystore
  and note-store MMKV ids and to the Keychain services. `KEYSTORE_GENERATION` is read once per
  process, from a choice kept in two MMKV files because a damaged one
  can read back empty or out of date. A damaged file is read last.
- `canOpenReplacementKeystore` allows it on iOS, for a key that is missing. A locked or unavailable
  Keychain can still return the key. On Android the key and the records share the app's data.
- The app PIN is a keystore record, so it can't be asked for. The device passcode or a biometric
  stands in, and a wallet that had a PIN must set a new one (`oweNewPin`) before the switch.
- `returnToEarlierKeystore` is offered when the old key reads again. It copies this generation's keys
  into the old store without replacing any, checks each, and only then switches back. It goes back one
  readable generation at a time and leaves behind only a record its own key can't open. One whose key
  doesn't read is skipped with a note, and its keys are added to the store in use once it does. The old
  PIN applies again, so nobody reaches the old keys with a PIN set after the loss.
- State that belongs to a keystore secret takes its name from `nameInKeystore`, as the cloud backup's
  id does. A backup id next to another generation's keys would show the wrong recovery phrase, or
  upload the old wallets to a backup set up after the loss.
- The device secret stays behind too. `secretKeystores` names the generation it was made in, so the next
  proof sync replaces the device instead of retrying keys it can't reach, unless a key added since can
  take the secret over. Favorites and price alerts stay with the replaced device for good.
- A later generation never uses the passkey module: its native side knows only generation 1, and
  publishing another key would overwrite its copy of the first.
- `wipeKeystoreStorage` clears every generation. Nothing else deletes from one that is not in use, so a
  removed wallet's key stays in the other generation until a wipe. The wiped app keeps its generation:
  switching needs a restart, and a wallet created before it would be hidden. So passkeys stay off until
  the app is reinstalled.

## Key-value file

`mmkv.default`, the keystore of every generation, its two generation pointers and the migration
ledger open with `recoveryStrategy: 'recover-on-error'`. MMKV's default discards the file when its
length or CRC check fails, so a truncated file reads as an empty store: onboarding shows and the next
write buries the old bytes.

Left alone, recovery is not the first thing MMKV tries. It first falls back to the size and CRC it recorded at
its last full write-back, and that range is usually intact because MMKV only appends after it. When
it checks out, MMKV loads that older state and drops everything appended since, which on a file
never rewritten since it was created is everything. Only when that check fails too does recovery
keep every pair that decodes before the first broken one. Device runs saw all three: a full read
back, a state missing the newest account, and an empty store.

Recovery rewrites the file in place, so `PeraKeyValueIntegrity` runs MMKV's own validity check
before JS opens it and copies a damaged file to `<mmkv dir>/preserved/` first. It then
extends that older state up to the first damaged record, so MMKV loads the newer records too
(layout, repair rules and MMKVCore version: `apps/mobile/native-modules/key-value-integrity/README.md`). The event is a
`persisted-store` `run` under `key-value-file/<instance id>`: `deferred`/`corrupt` when copied,
`failed`/`write-failed` when the copy failed (the keystore then is not opened, the others open as usual), none otherwise. For a keystore file
`deferred` repeats at each launch until its damage is handled. Reset All Data removes the copies.

The keystore package opens its files on import, so its patch owns the check for them: anything that
opens one goes through its `openStorageFile`, never `createMMKV`. The passkey credential service and
the iOS AutoFill extension open `keystore` too, possibly before the app has run. They refuse a damaged
file instead, so no passkey is offered until the app has opened and repaired it.

Unless the check finds `mmkv.default` intact or absent, its provisional seed marks are removed once
it is open. Recovery can bring back a mark while losing the account written after it, and the
reconciliation pass would then remove that account's seed. The check remembers the damage until the
marks are gone, so a launch killed in between removes them at the next one.

A recovered keystore can hold the keys but not the PIN record, or one that no longer opens. The app
asks for the device passcode or a biometric and then for a new PIN (`requireNewPinIfLost`). A note keeps
that due at every launch until a PIN is set. When only records from before the layout migrations came
back, the migration ledger is cleared so that they run again. When some records were already migrated,
only the repairs run again, which adopt the rest.

When a damaged keystore can't be copied, for example on a full disk, the app does
not open it and the launch stops at the "Wallet Data Error" screen. Read-only isn't enough: MMKV can
still unlink a file it can't read, and "Try again" would get the same read-only instance back.

What it does not cover:

- Records after the first damaged one, and `k/` records that can't be read, are only in the preserved
  copy, and nothing in the app reads that back.
- After a lost or zeroed `.crc` nothing says where the records end, so an older value or a removed key can
  come back with them.
- A duress PIN is part of the PIN record, so it is lost with it and has to be set again.
- An older PIN can come back with an older state, and nothing in the file tells its age.
- A removed key stays in a preserved copy, sealed by the master key, until Reset All Data: deleting the copy
  with it could take the only record of another key.

## Device checks

SQL migrations are unit-tested in Node, on a different SQLite build from the one `expo-sqlite` ships
and on a handful of rows. A statement can behave differently on device (version-specific SQL, WAL
with a separate read connection as `RNDatabaseService` sets it up), and a table rewrite that is
instant on ten rows can outlast the launch watchdog on a long-lived wallet. The device check runs
them where they ship:

    pnpm test:upgrade-device <ios|android> [--device <id>] [--skip-build] [--out <dir>] [--timeout <seconds>]

It builds the bench variant with `UPGRADE_CHECK=1`, which swaps the JS entry for
`apps/mobile/entry.upgrade-check.js` (`apps/benchmarks/README.md`), installs it on the one booted
simulator or emulator (or the `--device` given), and resets the app's data first so a run starts at
the first phase. It prebuilds `ios/` or `android/` as the bench variant, as `bench:ios` does. Exit 0
means every case passed, 1 a failed case, build or launch (a launch that dies or outlasts
`--timeout` counts, and so does a case a finished run never reported), 2 a usage or device error,
including a failing `simctl` or `adb`. `report.json` in `--out` holds every record.

The app prints one tagged JSON record per case, and the host reads only those. A relaunch is the only
way MMKV reads a file it has not mapped yet, so each phase is its own launch, with the phase kept in
the app's Documents folder:

- **`sqlite`**: every migration from an empty database, from each committed release's `mix` dump
  (`release-fixtures/<tag>/<platform>/mix/database.sql`) and over a production-sized database. Each
  case checks the applied tags equal the bundled ones in order, `PRAGMA integrity_check` is `ok` and
  `PRAGMA foreign_key_check` is empty. Migrations run without a `recovery` policy, so a failure
  surfaces instead of being rebuilt away. The phase ends by creating an HD wallet with two accounts
  on a clean database.
- **`truncate-keystore`**, **`truncate-default`**: before anything opens MMKV, the entry cuts the last
  16 used bytes off the instance's data file (a write torn part-way), then boots the app and records
  MMKV's last confirmed size, pairs, accounts and keys before and after, preserved copies, the
  outcome events, whether the bench bootstrap threw and what `reconcileAccountsAndKeys` found. Only the
  claims in Key-value file are asserted, among them that at most the torn record is missing; the rest is recorded. The bench variant has no App Group, so on iOS its MMKV files sit
  in `Documents/mmkv`, not in the App Group container the shipped app uses.

**Production size.** The large case loads the `v7.2.3` dump, the oldest committed release, so its
schema is fixed and the raw-SQL fill stays valid whatever the current schema becomes. It fills the
tables to the profile in `apps/benchmarks/src/upgrade-check/largeDatabase.ts` (the bench XL scale for
accounts, assets, holdings and history, plus the bundled phishing snapshot's line counts, which a
fresh install writes), closes the file so the timed run pays the open a launch pays, and times one
`initializeDatabase`. It fails over 10 s, half of iOS's roughly 20 s launch watchdog, so a phone twice
as slow as the simulator still makes it, and names the slowest migration, timed from each tag row's
`created_at`. Anything before `v7.2.3` shipped and cannot change, so the budget covers every
migration a launch from `v7.2.3` on still runs, future ones included. The counts are the bench's
scale, not figures from usage data: replace them when real p99s exist.

## Where the kit lives

| Piece                                                 | Home                                                                                                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read result, reporter, gate, snapshot (pure parts)    | `@perawallet/wallet-core-shared`, `src/migration/`, exported from the package index                                                                                             |
| `createMigrationOutcomeSink`, `MigrationOutcomeError` | `@perawallet/wallet-extension-platform`, `src/reporting/`, beside `createCrashReportingErrorReporter`                                                                           |
| Binding of the sink with `setMigrationOutcomeSink`    | Right after `provider.initialize()` resolves, which awaits crash reporting and analytics, in `apps/mobile/src/useAppBootstrap.ts` and `apps/mobile/src/useWebAppShell.web.ts`   |
| Keystore snapshot binding                             | `@perawallet/wallet-extension-provider`, `src/keystore/migrations/keystoreSnapshot.ts`                                                                                          |
| Bridge helpers                                        | `apps/mobile/native-modules/migration/ios/BridgeUtil.swift` and `apps/mobile/native-modules/migration/android/src/main/java/com/algorand/perarn/migration/bridge/BridgeUtil.kt` |

Pure logic lives in `packages/shared`, which cannot reach `getProvider()`; platform parts bind at startup.

## Adding a migration

Every migration takes its id from code constants through `migrationId`, reads through `ReadResult`
(a `failed` read defers), deletes secret material only through `deleteVerified`, has a colocated spec
and a fixture of the previous format, and never edits a shipped migration. Its runner emits the `run`
event and advances the marker. `pera/migration-has-spec` fails a file in the TypeScript migration
folders that no colocated spec imports. Each mechanism below lists what to add, the kit calls it
uses, its spec and fixture, its `migrations.lock` entry and the check that fails when a step is
skipped. Then run the harness (see "Checking an upgrade").

### SQL

- **Add** `NNNN_name.sql` in `packages/database/src/migrations/` and its entry in that folder's
  `index.ts`, with a one-line comment on what existing rows get.
- **Kit:** none in the file. `runMigrations` runs it in a transaction, which is its snapshot, and
  emits the `run` event. A statement that transforms values in a preserved table must keep the old
  format readable, since a rebuild's salvage copies rows unconverted (see "SQLite recovery").
- **Spec and fixture:** a spec under `packages/database/src/**/__tests__/` that names the tag and
  applies it. Older schemas need no new fixture: the harness and the device check replay each
  release's `release-fixtures/<tag>/<platform>/mix/database.sql`.
- **Lock:** `pnpm lock:migrations` appends `sqlite <tag> <sha256>`.
- **Skipped:** no spec fails `pera/migration-has-spec`. No lock line, or an edit to a shipped file,
  fails `pera/shipped-migrations-unchanged`, and `pnpm lock:migrations` refuses to re-lock the
  edit. A lock line rewritten by hand to match fails `pnpm check:migration-lock`.

### Persisted store

- **Add:** bump `version` in the `guardedPersist(...)` options, add `<store>.v<n>.migration.ts`
  beside the store and a `migrate` branch calling it. Keep `migrate` inline, in the file that calls
  `guardedPersist` or in a `<store>.migration.ts` beside it, or the lint rules don't see it.
- **Kit:** `guardedPersist` takes the snapshot before `migrate` runs and emits the `run` event.
  Counts go through the `migrationCounts` option, diagnostics through `logger.debug`. A `migrate`
  that throws boots the store on defaults with the old bytes quarantined, so throw only on a blob it
  cannot read.
- **Spec and fixture:** `__fixtures__/<name>/v<n>.json` beside the store, holding the
  `{ "state": …, "version": n }` blob it writes, and a row for it in
  `__tests__/<name>.migration.spec.ts` checked with `expectStoreFixture` (`@perawallet/wallet-core-shared/test-utils`). Change each older row's
  expected state to what it migrates to now. A store holding only what it can refetch sets
  `isCache: true` instead. `accounts-store` keeps its payloads in
  `conformance/src/suites/store-migration/`, since they wrap keys minted on LocalNet.
- **Lock:** none. Store migrations are not hashed; the fixtures pin every released format.
- **Skipped:** a missing fixture, a gap between versions, a missing `migrate` or a spec that skips a
  fixture fails `pera/store-migration-fixtures`.

### Keystore revision

- **Add** `NNNN-name.ts` in `extensions/provider/src/keystore/migrations/preflight/` or `repairs/`,
  exporting `migration` with the next `id`, and append it to the array in that folder's `index.ts`.
  Format it before locking with `pnpm exec oxfmt --stdin-filepath x.ts < <file>`, writing the
  output back. `.oxfmtrc.jsonc` ignores `0*.ts` there, even named on the command line, so a later
  format pass can't change a locked hash.
- **Kit:** read and write through the context's `storage`. The supervisor holds every `remove` of a
  flat copy or `m/` entry and drains it through `deleteVerified`, so never delete around it. A
  transient read failure calls `deferRevisionToNextLaunch`, never a declined note.
  `holdUntilSnapshotted` takes the snapshot before the launch's first revision, and the runner emits
  the event.
- **Spec and fixture:** `__tests__/NNNN-name.spec.ts` importing the file, with stored records built
  from `extensions/provider/src/keystore/migrations/__fixtures__/`.
- **Lock:** `pnpm lock:migrations` appends `keystore keystore-<preflight|repairs>/<id> <sha256>`.
- **Skipped:** as for SQL.

### Legacy import step

- **Add:** change the step under `packages/migrate/src/migrate/` and bump its entry in
  `MIGRATION_STEP_TARGET_VERSIONS` (`stepVersions.ts`). The bump re-runs it on every device that
  still holds the Pera 6 store, users who already migrated included, so a step stays idempotent.
- **Kit:** native reads come back through `parseBridgedRead`; a secret is deleted only through
  `deleteVerified` and the platform entry points that take a `DeleteAuthorization`. The step hands
  its counts back and `runMigration` emits the event.
- **Spec and fixture:** a colocated spec importing the step file. The harness runs the whole import
  over the Pera 6 sample (`tools/upgrade-harness/__fixtures__/pera6-sample/`), so a step that needs
  a payload the sample does not hold adds it there.
- **Lock:** none.
- **Skipped:** no spec fails `pera/migration-has-spec`. Nothing fails a step change without a bump,
  so review has to catch it: without the bump, devices that already ran the step never get the change.

### Checking an upgrade

```sh
pnpm upgrade:affected --base origin/main     # affected=true when the branch needs the harness
pnpm localnet
pnpm test:upgrade                            # replay every release and Pera 6 set
pnpm test:upgrade --faults                   # one fault per read, write and await
pnpm test:upgrade --faults --point <site>    # reproduce one fault
pnpm test:upgrade --break drop-key-record    # must fail: shows the run catches a bad migration
pnpm check:migration-lock --base origin/main
```

`upgrade:affected` counts a changed file in the lint scope (`.oxlintrc.json`, the same list the
fault injection reads), a harness or kit path listed in `tools/upgrade-harness/affected.mjs`, or a
file that calls `guardedPersist(`. Flags and how to read a failure are in
[the harness README](../tools/upgrade-harness/README.md). Pre-push runs `check:migration-lock`
against the merge-base with `origin/main` and the lint rules above; what CI runs is in
[CI_AUTOMATION.md](CI_AUTOMATION.md#migration-guardrails). The device check (see "Device checks")
runs SQL migrations on a simulator or emulator.

## Decided questions

**Is `pera_7_migration` on in production?** It defaults to `false` in
`extensions/platform/src/remote-config/models/index.ts`, but its production value lives in Firebase
Remote Config and changes without a release. No rule depends on it: the import counts as reachable for
every user with Pera 6 data.

**Is the Pera 6 store excluded from iOS backups?** Not while it exists. `withExcludeDataFromBackup.js`
keeps the App Group container root in backups when a Pera 6 store file is in it, and excludes every
other entry there. A restore then brings back an importable store instead of Keychain keys with no
store beside them, which the orphan wipe could not tell from keys that were never imported. The cost is
that an unencrypted backup carries Pera 6's addresses, names, contacts and WalletConnect session records
until the wipe removes the store; it carries no keys, which stay in the Keychain. Once the store is gone
the next launch excludes the whole container again. Android keeps `allowBackup=false`: Keystore keys never
restore, so restored Pera 6 rows could not be decrypted.

**Is an accounts-store snapshot sensitive?** It holds addresses, names and key ids, no key material.
It gets the live store's care (same storage, cleared with it, never in events) and is not sealed.

**How many releases back does the harness cover?** Every stable release tag (`vX.Y.Z`, no
pre-release suffix) from `v7.0.0` on, plus every Pera 6 schema from each plan's `oldestSupported`
(`MigrationPlanSummary` in `extensions/platform/src/migration/models/index.ts`). A device can skip
any number of releases, so a fixture retires only with the code that reads its format.
