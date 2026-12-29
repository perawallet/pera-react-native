# Pera 6 import and wipe

`runMigration` imports Pera 6 data and `wipeMigratedLegacyData` deletes it once imported. Both follow
the contract in [MIGRATIONS.md](../../docs/MIGRATIONS.md); this records how their results map onto
migration events. What the native readers send is in the
[migration native module's README](../../apps/mobile/native-modules/migration/README.md).

## `legacy-wipe` mapping

`LegacyWipeOutcome` (`packages/migrate/src/migrate/wipeMigratedLegacyData.ts`) maps to events with id
`legacy-wipe/store`; every outcome of the orphan path (no store file, Keychain keys left) uses
`legacy-wipe/orphaned-secrets`. Each exit emits one `run` event. The deletes go through `deleteVerified`,
whose own `delete` event carries the gate's result, and a refusal that retrying cannot change calls
`setLegacyWipeBlock`, so the next launch is `still-blocked`. A `store-unread` counts as one only when every
failed read is `corrupt` or `undecryptable` or rows were skipped. Any other read fault is not remembered:
the next launch reads again. `steps-pending` also covers a step the gate store holds in `stepsWithoutData`,
on both paths.

`passkeys-not-imported` counts in `refused` the Pera 6 passkeys missing from this device. It ignores a row
without a user name, site or readable id, one whose account Pera 6 no longer holds, one on an account with
no HD seed in Pera 6 or here, and one the user removed, alone or with its account. The remembered refusal
is rechecked each launch without reading Pera 6 data. A passkey whose id the import cannot reproduce is
never written, so it keeps the whole Pera 6 store, secrets included, until its account is removed or a later
import version can write it.

A wallet imported before `removedPasskeyIds` was kept has removals nobody noted. The first wipe that gets
this far derives its missing passkeys once, writing none: one that comes out right was imported, so the
user removed it. One on an account that was removed and came back, or that the keystore still lists, stays
missing. It derives nothing on a replacement keystore, which lost its passkeys without the user removing
any, and leaves them all missing. The `passkeys` step version is not raised for this, since a re-run would
bring those back.

| `LegacyWipeOutcome`                                                                             | Outcome    | Reason                |
| ----------------------------------------------------------------------------------------------- | ---------- | --------------------- |
| `wiped`, `orphaned-secrets-wiped`                                                               | `applied`  |                       |
| `no-legacy-data`                                                                                | none       | no event              |
| `disabled`                                                                                      | `skipped`  | `flag-off`            |
| `steps-pending`                                                                                 | `skipped`  | `waiting-on-step`     |
| `accounts-not-hydrated`                                                                         | `deferred` | `not-hydrated`        |
| `store-unread`, `undecodable-accounts`, `keys-unread`                                           | `refused`  | `source-unread`       |
| `import-not-proven`, `passkeys-not-imported`                                                    | `refused`  | `no-replacement`      |
| `keys-held-as-watch`, `keys-missing-from-keystore`, `keyed-account-removed`, `unscoped-secrets` | `refused`  | `no-replacement`      |
| `gate-refused`                                                                                  | `refused`  | the gate's own reason |
| `delete-failed`                                                                                 | `failed`   | `write-failed`        |
| `still-blocked`                                                                                 | `refused`  | `refused-earlier`     |
| `failed`                                                                                        | `failed`   | `threw`               |

`wiped` and `orphaned-secrets-wiped` count `seen` (the accounts plus the undecodable on the store path,
the inventory entries on the orphan path), `changed` (secrets proved and deleted) and `skipped`
(discarded secrets, deleted without a proof).

## `legacy-import` gate mapping

`useNeedsMigration` and the import splash report each gate decision through
`reportLegacyImportGateDecision` (`packages/migrate/src/migrate/reportLegacyImportGateDecision.ts`)
with id `legacy-import/gate`:

| Decision       | Outcome   | Reason      |
| -------------- | --------- | ----------- |
| `shown`        | `applied` |             |
| `skipped`      | `skipped` | `opted-out` |
| `flag-off`     | `skipped` | `flag-off`  |
| `check-failed` | `failed`  | `threw`     |
| `timed-out`    | `failed`  | `timed-out` |

A `flag-off` decision is provisional: it is re-made when `pera_7_migration` activates, until the
import starts. Settings → Import wallets from the previous version clears the opt-out and runs the
gate again.

## `legacy-import` accounts

The accounts step persists one result per Pera 6 address in `useMigrationGateStore`
(`legacyImportResults`, replaced each run), as the proof the wipe reads. Never a name or an error.

| Result                      | Meaning                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| `carried-over-with-key`     | Imported, and its key is in the keystore                                                           |
| `carried-over-without-key`  | Carried over without a key: Pera 6 held none, or its key is `absent`; not proof for the wipe       |
| `skipped-existing-verified` | Already in the store with its key, or Pera 6 held no key                                           |
| `skipped-removed`           | The user removed it in Pera 7                                                                      |
| `failed`                    | Not carried over; the step stays pending (the run is `deferred`, or `failed` when something threw) |

A key that reads `failed` or empty is `failed`: it can recover, so the import retries. An `absent` key
never recovers (a missing keychain item or Android row), so a standard account whose key is `absent` is
carried over keyless as a watch account, counted as `downgraded` in the step's one `run` event, with
result `carried-over-without-key`. An existing record whose Pera 6 key is `absent` gets the same
result. Any other existing record is skipped only once its key is in the keystore (or when Pera 6 held
none); otherwise, if Pera 6's key reads, it is replaced, and restored if the reimport fails. A failed passkey fails the `passkeys` step, which also
stays pending while accounts failed, since a passkey whose account did not migrate is skipped. A source
collection whose read `failed` fails its step instead of recording an empty one.

## `legacy-import` extras steps

Each other step emits one `run` event with `counts.changed`, the records or values it carried over
(`extrasStepChanges` in `packages/migrate/src/migrate/runExtrasMigration.ts`). As for accounts, a step
that carried something over is `applied` and one that carried nothing is `skipped` with
`nothing-to-do`; a step that threw is `failed` with `threw`, and one whose source read failed is
`deferred` with the read's reason, whether it runs again or finished without its data. `passkeys` is
`skipped` with `waiting-on-step` while accounts failed, since its marker stays unset. So is
`walletConnect`, but only while a session needs an account that failed: `waitingWalletConnectSessions`
in `useMigrationGateStore` names those sessions, and the retry takes no other, because the user may have
ended one that was already imported.

`contacts`, `walletConnect` and `passkeys` also count `skipped`, with the rows the native reader could not
use. The accounts step counts those rows (`reads.android.skippedAccountRows`) in `seen` and `skipped`.
The user is not told about them.
