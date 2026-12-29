# key-value-integrity

Local Expo module implementing the `PeraKeyValueIntegrity` native module behind
`checkKeyValueFile` (`extensions/platform-react-native/src/services/key-value-file-integrity.ts`).
Autolinked via `expo.autolinking.nativeModulesDir`, with no config plugin or
manual registration.

It runs before JS opens `mmkv.default`. Opened with `recover-on-error`, MMKV
rewrites a damaged file in place, so the original bytes must be copied aside
first. Opened with the default, it treats the file as empty. Either way the
check has to happen before MMKV touches the file, which only native code can do.

## Contract

- `preserveIfDamaged(id)` returns `{ status: "intact" | "absent" | "preserved" }`.
  It throws when the file is damaged and cannot be copied, or cannot be read.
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

A damaged file is copied to `<dir>/preserved/<id>.<epochMs>`, with the meta file
beside it as `.crc`. MMKV opens files by id only, so it never reads them. A file
that stays damaged is not copied again while an identical copy exists.

The copies hold the store in plaintext, including stale bytes. They stay in the
app sandbox, and Reset All Data removes them through `discardPreserved`.
