# Migration native module

The Pera 6 readers for iOS and Android. Deleting Pera 6 data is `LegacyDataWiper`'s job, never a
reader's.

Every read crosses the bridge in the wire shape of [MIGRATIONS.md](../../../../docs/MIGRATIONS.md#wire-shape),
with bytes as base64 inside a `read` value: `BridgeMap.putRead` (Swift) and `putBytesRead` (Kotlin).
A bare base64 string or `null` is not a read and decodes as `failed`/`unknown` on both platforms.

## Native mapping

| Result          | Source                                                                                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `absent`        | `errSecItemNotFound`, or a missing file, table, row, preference or NULL column                                                                                                                                                                                                             |
| `locked`        | `errSecInteractionNotAllowed`, `errSecUserCanceled`, `errSecAuthFailed`, `UserNotAuthenticatedException`                                                                                                                                                                                   |
| `undecryptable` | `AEADBadTagException`, `KeyPermanentlyInvalidatedException`, any other `GeneralSecurityException` on decrypt, ciphertext present but its key missing                                                                                                                                       |
| `corrupt`       | Wrong length, a JSON, plist or base64 decode failure, a Keychain result that is not data, SQLite `CORRUPT`, `NOTADB`, `FORMAT` or `ERROR` (a missing column), `SQLiteDatabaseCorruptException`                                                                                             |
| `unavailable`   | `errSecMissingEntitlement`, `errSecNoAccessForItem` (wrong access group), SQLite `CANTOPEN`, `BUSY`, `LOCKED`, `IOERR`, `PERM`, `AUTH`, `READONLY`, `NOMEM` or `FULL`, `SQLiteCantOpenDatabaseException`, `IOException`, `KeyStoreException`, a store that is present but cannot be opened |
| `unknown`       | Anything else                                                                                                                                                                                                                                                                              |

Every iOS Keychain query carries a non-interactive `LAContext`, so an item behind biometrics reads
`locked` instead of prompting. SQLite codes are judged on the primary code (`code & 0xff`). A table the
store never had is `absent`; a row loop that does not end in `SQLITE_DONE` is `failed`, never a shorter list.

## What JS receives

`LegacyMigrationData` (`extensions/platform/src/migration/models/index.ts`) types `secretKey`,
`entropy`, `privateKey` and `auth.pin` as `ReadResult<Uint8Array>`, and carries a `reads` report with a
`ReadResult<number>` per store-level collection, the candidate stores, the selected store and the
skipped-row counts. `extensions/platform-react-native/src/services/migration.ts` decodes every secret
and collection with `parseBridgedRead` on both platforms. `reads` is required: a payload without a
valid one, or whose `reads.accounts` failed, rejects with `LegacyStoreReadError` before any secret is
decoded, and `runMigration` defers with that error's reason. iOS fills `storeCandidates` and
`selectedStore`; Android leaves them empty and fills `reads.android` instead: a schema-version read
per database file, the entry count of the pre-6 account blob, the muted-account count, and the account rows
it skipped.

An account `type` the reader did not understand is `unknown` and counted in `reads.accountTypes`;
nothing defaults it to `standard`. The import treats a `failed` key, or an `absent` one on an account
Pera 6 held a key for, as not carried over and retries; the wipe treats a `failed` key as "may hold a
key".

## Android reads

Every database, table, decrypt and the pre-6 blob returns `LegacyRead` (`read`, `absent` or `failed`),
mirroring Swift's `LegacyRead`. Reader code catches `Exception`, never `Throwable`, and logs only a place,
a reason and the exception class name through `LegacyReadLog`, never a message or a stack trace, which can
quote key material.

- `DefaultDatabaseErrorHandler` deletes a corrupt database file even on a read-only open, so every open
  passes the no-op `LegacyDatabaseErrorHandler`: a file the reader cannot open stays on disk and reads
  `failed`.
- A row that does not parse is counted in `reads.android.skippedAccountRows` rather than dropped silently,
  and a pre-6 blob that does not parse as JSON is `failed`/`corrupt`; a blob with unparseable entries
  reports the entries that parsed in `reads.android.preSixxAccounts` and the lost ones in
  `skippedAccountRows.preSixxBlob`. A blob key for an address that `address_database` lists without a key is
  counted there too: Pera 6 may have removed it on purpose, so it is not imported, but it may be the only
  copy, and the count holds back the wipe.
- The pre-6 blob counts toward `reads.accounts` only while `address_database` holds no account rows.
  Pera 6 copied the blob into that database when it upgraded, and Keystore keys do not survive a
  backup restore while preferences do, so a stale blob that no longer decrypts must not hold back the
  whole import. A failed blob still holds back the wipe, which keeps the blob for anything only it holds.
- The Tink keyset is read by `TinkAeadProvider.openExisting`, which parses the preference itself.
  `AndroidKeysetManager.Builder.build()` (tink-android 1.18) generates a Keystore master key and writes a
  fresh keyset when the preference is absent, so it is only reachable from `fixtures/`.

## Store selection (iOS)

Pera 6 may have its store in the app sandbox (before 6.8.0) or the App Group, and an empty one can sit
beside the real one. `LegacyStoreSelection` inspects every candidate and counts its accounts; the first
match wins:

1. A candidate that failed: nothing is selected and `accounts` is that failure.
2. More than one candidate with accounts: nothing is selected and `accounts` is `failed`/`unknown`.
3. Exactly one with accounts: that store.
4. Otherwise the first store with no accounts.
5. Otherwise nothing, and `accounts` is `absent`.

With nothing selected, every store-level read and `auth.pin` repeat the `accounts` status.
`resolve()` and `hasLegacyData()` stay presence-based.

## Wipe scope

The two post-migration wipes delete only what JS names. Both take the gate's `proved` count first; native
only checks that it is not negative and cannot tell a minted authorization from any other integer.
`forceClear` (Delete all data) takes neither.

- **Secret refs.** `LegacySecretRef` is an `account-key` (address), an `hd-wallet` (wallet id) or an
  `hd-address-key` (wallet id and address). On iOS an item in the `tokenPrivate` or `hdwallet` service of
  this build's access group maps to a ref by its account name (`LegacySecretRef.init(keychainService:account:)`).
  The PIN and the biometric flag are not secrets; any other account name is `unknown`.
- **Store wipe.** `wipeMigrated` lists both secret services silently before it deletes anything. An
  `unknown` item, an item missing from the refs, or a service with items behind Face ID (which cannot be
  listed to be checked) deletes nothing and throws `unproven secret`, which JS remembers as a refusal.
  Then it deletes as before, but only the Core Data stores whose location (`sandbox` or `appGroup`) is in
  `storeLocations`: the ones JS read successfully, an empty one included because keeping it would leave
  `hasLegacyData` true. A store it could not read stays.
  On Android `wipeMigrated` reads the secret rows of the address database without decrypting them and
  throws the same error before deleting anything when one is not in the refs. It does not check the
  pre-6.x accounts blob, nor `storeLocations`: JS refuses on a blob it could not read, there is one store,
  and the Tink keyset and Keystore aliases only decrypt rows that are already proven or deleted.
- **Orphan read.** `OrphanedSecretsReader` returns `absent` while a store file exists (or no store
  location resolves), `failed` when a secret service cannot be listed or holds items behind Face ID, and
  otherwise every account key and HD wallet in this build's access group, each with its own read status.
  A wallet whose own item is missing has `absent` entropy.
- **Orphan wipe.** `wipeOrphanedSecrets` deletes exactly the refs it is given, each scoped to this build's
  access group, and only while no store file exists. Android has no orphan path: it removes an app's
  Keystore keys on uninstall.
