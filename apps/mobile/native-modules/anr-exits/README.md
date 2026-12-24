# anr-exits

Local Expo module implementing the `PeraAnrExits` native module behind `reportAnrExits`
(`extensions/platform-react-native/src/services/anr-exits.ts`). Autolinked via
`expo.autolinking.nativeModulesDir`. Android only; iOS has no ANRs.

`anrExitsSinceUpdate()` resolves to `{ timestamp: number, description: string | null }[]`:

- Only exits with `REASON_ANR`, and only since the installed version was installed, because a crash
  report carries the version that sends it, not the one that froze.
- Empty below Android 11, which keeps no exit history. An ANR the user waited out ends no process,
  so it is not listed either.
- `description` is Android's own text and can name intents. The JS side turns it into a fixed label
  and sends only that.
