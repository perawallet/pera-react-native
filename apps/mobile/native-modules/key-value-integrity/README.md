# key-value-integrity

Local Expo module implementing the `PeraKeyValueIntegrity` native module behind
`checkKeyValueFile` (`extensions/platform-react-native/src/services/key-value-file-integrity.ts`)
and `openStorageFile` in the `@algorandfoundation/react-native-keystore` patch.
Autolinked via `expo.autolinking.nativeModulesDir`, with no config plugin or
manual registration.

It runs before JS opens `mmkv.default` or a keystore file. Opened with `recover-on-error`, MMKV
rewrites a damaged file in place, so the original bytes must be copied aside
first. Opened with the default, it treats the file as empty. Either way the
check has to happen before MMKV touches the file, which only native code can do.
After the copy, the file is repaired so that MMKV reads the records up to the damage.

## Contract

- `preserveIfDamaged(id, isRemembered)` returns `{ status: "intact" | "absent" | "preserved" }`.
  It throws when the file is damaged and cannot be copied, or cannot be read.
  A `preserved` file has been repaired where that adds records to what MMKV would load. With `isRemembered` it
  stays `preserved` at later launches: a note, on disk before the repair, tells of damage that
  a killed launch never handled.
- `forgetDamage(id)` removes that note.
- `discardPreserved(id)` deletes every copy `preserveIfDamaged` made for `id`.
- `clearWebViewData()` deletes what the pages the in-app browser opened left
  behind. It has nothing to do with MMKV: it lives here because Reset All Data
  needs it and it is too small for a module of its own. The only asynchronous
  one. Called from `extensions/platform-react-native/src/services/web-view-data.ts`.
    - iOS: every website data type of the default `WKWebsiteDataStore`.
    - Android: cookies, the HTTP cache, localStorage, IndexedDB and file systems
      always. Service workers and Cache Storage only where the installed WebView
      supports `WebViewFeature.DELETE_BROWSING_DATA`; on an older WebView they
      survive and the call still resolves. It rejects when the HTTP cache could
      not be cleared, after clearing the rest.

## Directory

The one `react-native-mmkv`'s `HybridMMKVPlatformContext` resolves:

| Platform | Directory                                                 |
| -------- | --------------------------------------------------------- |
| iOS      | the `AppGroupIdentifier` container, else `Documents/mmkv` |
| Android  | `filesDir/mmkv`                                           |

MMKV keeps `<id>` (the data) and `<id>.crc` (the meta) side by side there.

## The check

Based on MMKVCore 2.4's validity check (`checkDataValid`), little-endian
throughout, but stricter on purpose: MMKV first falls back to its old-style and
last-confirmed sizes and CRC before it declares a file damaged, while this
check does not. A file MMKV would still load that way is copied aside too,
since that fallback truncates the unsynced tail. Revisit it when
`react-native-mmkv` moves to another MMKVCore.

- A data file that is missing or empty is `absent`.
- `crc` is the u32 at offset 0 of the meta file and `version` the u32 at 4.
- `actualSize` is the u32 at offset 28 of the meta file when `version >= 3`,
  else the u32 at offset 0 of the data file.
- The file is damaged when the meta file is missing or shorter than 32 bytes,
  when `actualSize + 4` exceeds the data file's length, or when the CRC-32
  (zlib polynomial) of data bytes `[4, 4 + actualSize)` differs from `crc`.
- It is damaged too when `version < 3` and `actualSize` is 0 while the data file
  holds anything but zeros. MMKV leaves that header at 0, so a lost or zeroed
  meta file makes a full store read as a valid empty one.

A damaged file is copied to `<dir>/preserved/<id>.<epochMs>`, with the meta file
beside it as `.crc`. MMKV opens files by id only, so it never reads them. A file
that stays damaged is not copied again while an identical copy exists.

The copies hold the store in plaintext, including stale bytes. They stay in the
app sandbox, and Reset All Data removes them through `discardPreserved`. In a
keystore copy the secrets stay sealed by the master key.

The passkey autofill patch repeats this check in Kotlin and Objective-C++, since
its credential service and AutoFill extension can't call this module: change them
together.

## The repair

When the CRC fails, MMKV falls back to its last full write-back, which on a recent wallet is empty
although the keys are still in the file. The repair starts from that same state and extends it up to the
first damaged record. It writes the new size and CRC into the meta file. The data file is never changed,
and a repair cut short leaves the file damaged, so the next launch repeats it.

On iOS the AutoFill extension is another process, so the repair holds the `flock` MMKV takes on the meta
file. The JVM can't take that lock. Android doesn't need it: the credential service runs in the app's own
process and refuses to open a damaged file, so the only write to race is one the check caught midway. The
repair reads both files again right before it writes, and stops when either has changed.

When that state is damaged or missing too, as after a lost `.crc`, nothing is repaired and MMKV's own
recovery runs. The same goes when the size in the data file's header matches the CRC, which MMKV tries first.

- The payload is a varint MMKV ignores, then `key length, key, value length, value`. All values in these
  files are text, which carries its own length inside the value too, and both must agree.
- A record is damaged when those lengths disagree, its text holds a NUL, or the value of a `k/` or `m/`
  record isn't JSON. A page that never reached the disk reads as zeros, or as older records where the file
  was written before.
- Values aren't checked for valid UTF-8: MMKV's Java side can write emoji as surrogate pairs. Keys are:
  with a key it can't decode, MMKV on iOS misreads all that follows, and on Android JS gets a name it can't
  use to remove the record.
- An empty value removes its key. A damaged length can look the same, so a removal counts only with a whole
  record after it, or at the end of the file.

Records after the first damaged one are only in the copy. Damage that still reads as whole isn't detected
here, and such a record then hides the older one MMKV would have loaded:

- In a keystore file, `openStorageFile` drops the `k/` records that can't be read, since one of them would
  keep every key from loading.
- A PIN record that no longer opens counts as lost (`requireNewPinIfLost`).
- Another secret that no longer opens fails when it is used. The copy still holds the older one.
