# Watch apps

## Why

Pera's most time-sensitive moment is a request waiting for the user's signature: a shared
(multisig) account transaction or a dApp sign request. Today that means reaching for the phone,
unlocking, opening Pera and finding the request. On the wrist it can be a glance and a deliberate
press. Payment apps used this pattern on the watch (approve or decline a request from the
notification); no major crypto wallet does it yet, which makes it both a differentiator and a reason
to be careful.

The first version is a proof of concept: it finds the technical approach in our Expo/RN setup and
puts something real on a wrist for the team to judge before this becomes a feature.

## Goals

- Approve or reject pending signature requests from the watch, with the **phone doing the signing**.
- Show Pera's notifications on the watch, with Approve and Reject on signature requests.
- Show a receive QR for any account.
- Show a portfolio glance, and the favorite assets with their price alerts.
- Look like Pera: black background (watch convention, saves battery on OLED), Pera's colour tokens,
  DM Sans, the Pera logo, and the app's language.
- Do the same on Wear OS, sharing everything that isn't drawing or transport.

## Non-goals

- Keys on the watch. The watch never holds a key, a passphrase or a signing secret.
- Signing anything the watch can't show fully: app calls, transaction groups, rekeys, key
  registration. Those say "Review on your phone".
- Approving with the phone in a pocket and Pera closed (see Constraints).
- Complications and Wear OS Tiles: they are visible without unlocking, so they wait on the same
  security review as the lock-screen widgets.

## Anti-goals (would make this a failure even if it works)

- A watch approval that is easier to trigger by accident than an approval in the app.
- Amounts, addresses or names visible on a dimmed (always-on) or off-wrist watch.
- A request approved on the watch that the phone signs with different contents than the watch showed.

## Constraints

- **Signing runs in the app's JavaScript**, which iOS suspends shortly after Pera leaves the
  foreground, so approvals work reliably only while Pera is open or recently used on the phone.
  Approving with Pera closed needs signing reachable from native code.
- **Privacy mode** on the phone means the watch shows no amounts, names or QR codes, same as the
  widgets.
- **A simulated watch pairs only with a simulated iPhone.** Development runs on Xcode's watch
  simulator paired with the iPhone simulator; feel, haptics and wrist behaviour need a real watch.
- Testing and building follow the repo rules: the user runs native builds and QA.

## Decided

### Screens

Top-level pages are swiped sideways; content within a page scrolls vertically with the Digital Crown.
Mockups were reviewed and approved in the planning conversation.

1. **Requests.** Pending multisig and dApp sign requests, newest first. A row shows the
   type, the account or dApp name, the amount and how long ago. "All caught up" when empty,
   or "Open Pera on your phone" while the phone has never read the shared-account requests.
2. **Request detail.** Large amount, asset, from and to (account names), dApp name, network fee.
   **Reject**, and **Approve by press and hold**. Anything outside "What the watch may approve" shows
   "Review on your phone" instead of both, and a watch without a passcode is read-only.
3. **Notifications.** How Pera's push notifications look on the watch: every one appears with Pera
   styling, and multisig signature requests carry **Approve** and **Reject** on the notification
   itself (see below).
4. **Receive.** Pick an account, then a full-screen QR with the account name and a shortened address;
   each account has its own QR. The QR encodes exactly what the app's Receive screen encodes
   (`receiveTargetOf` in `apps/mobile/src/utils`).
5. **Portfolio glance** (first screen: the everyday glance, while a request arrives with a notification
   whose tap opens it). Total value, 24h change and ALGO total, then each account with its kind's
   icon (the app's account glyphs) and its value; tapping an account shows the same three figures for
   it. Rekeyed accounts show their own kind's icon: resolving who signs for each is more than a glance
   needs. Algorand only, like the widgets. Hidden when
   the watch dims; absent in privacy mode.
6. **Favorites.** The assets starred in Pera, with their price and a bell showing the price alert;
   tapping the row turns the alert on or off (the bell alone was too small a target). Backed by the existing backend favorites and price alerts
   (`useToggleAssetPriceAlertMutation` in `packages/assets`). The alerts themselves are the existing
   price-alert push notifications, which reach the watch like any Pera notification. The watch never
   polls prices: they are as fresh as the phone's last update.

### Architecture

- **Builds on the widgets work** (`docs/WIDGETS.md`): the watch reuses its snapshot pipeline, the
  shared Swift theme, fonts and strings under `apps/mobile/targets/`, and `receiveTargetOf`, so it
  merges after the widgets.
- **Watch app target** with `@bacons/apple-targets` (it supports a `watch` target type), SwiftUI,
  living next to the widget extension under `apps/mobile/targets/`.
- **Phone ↔ watch link** with WatchConnectivity (`WCSession`), bridged into the app by a native
  module. The phone pushes state to the watch with `updateApplicationContext`; the watch sends actions
  (approve, reject, toggle alert) with `sendMessage` and gets a reply with the result.
- **What the phone sends:** request summaries, account names, receive targets (address, name, payment
  URI), portfolio values, favorites with their prices and alert states,
  translated labels and network. It keeps the widget snapshot's privacy rules and reuses its receive
  targets and amount formatting, but the watch has a state of its own, built by
  `buildWatchState` in `apps/mobile/src/modules/watch/state.ts`.
- **QR codes** travel in the state as their module matrix (`qr.ts`), and the watch draws them: watchOS
  has no Core Image QR generator, and file transfers never arrive in the simulator and can be lost on
  a device, while the state cannot. The phone still transfers a rendered QR image, which the watch
  shows only for a state from a phone build that sends no matrix.
- **Approving:** the watch sends the request id; the phone re-fetches the request, checks it still
  matches what the watch showed, and approves through the same path the app uses (the multisig pending
  signatures flow in `modules/multisig`, and the dApp request flow in `modules/connections` and
  `modules/signing`). The watch shows the outcome: done, rejected, failed, or "Open Pera on your
  phone" when the phone can't run it.
- **Language** follows the app, as in the widgets. The watch is always dark: black background and
  the dark values of Pera's colour tokens, whatever the app's theme.

### What the watch may approve

Only Algorand payments and asset transfers whose signer's keys are on the phone. Everything else
shows "Review on your phone": close-remainder-to and asset-close-to (they read as a send but empty the
account), opt-ins and opt-outs, clawback and freeze, transaction groups, app calls, rekeys, key
registration, data and message signing, EVM requests, any request whose signer is a Ledger
account or rekeyed to one, a fee above the bound the phone's own review warns on, and a dApp request
that names its own signer (`authAddr` or `signers`), which only the phone's review shows. So does a
transaction with a note, and a request whose site or recipient the phone would warn about
(`requestSafety.ts`): the watch has no room for either. Each
allowed kind needs a summary, a matching check on the phone and a watch layout, so widening this
list is a deliberate change.

### Notifications with actions

Multisig signature requests already arrive as backend pushes (`multisig-new-sign-request`), so they
get Approve and Reject. The buttons need an iOS notification category; a notification service
extension on the phone sets it, so the backend payload doesn't change. The extension only runs for
pushes that carry `mutable-content: 1`; one without it reaches the watch with no category, so in the
system's plain style and without buttons. dApp requests have no push (they live in the phone's
memory while Pera is open), so they appear in the watch's Requests list only.

The phone registers the categories without actions, so the phone shows no buttons. The watch's
notification interface adds them per notification, from the request its state matches to the push
(`SignRequestNotificationController.swift`):

- **Hold to approve** comes first and opens the request's detail. On a watch with Double Tap, a pinch
  performs a notification's first action, so that action must neither sign nor decline.
- **Approve** and **Reject** follow, both behind the watch's unlock. Both act only on the request the
  notification showed, while the watch may still approve it, and Approve only on the digest it
  showed; anything else answers "This request changed", or "Open Pera on your phone" once a
  relaunch of the watch app has lost what the notification showed. A notice reports the phone's
  answer.
- A request the watch can't approve gets only an opening button, titled "Review on your phone". No
  match, or privacy mode, gets no buttons.

The summary shows the same fields as the request detail: amount, from, to and fee. It follows each
new state, but Approve stays pinned to what was first shown: if the digest changes on screen, the
notification keeps only its opening button, and approving goes through the detail's hold. The pin
logic lives in `SignRequestNotification.swift`, and its tests in
`apps/mobile/targets/watch-core/Tests/WatchCoreTests/SignRequestNotificationTests.swift`.

A push names only the shared account, so the notification matches a request only when it is the
account's single one and was created within two minutes of the push arriving. Any other would put
Approve and Reject for a different request under this one's text. A tap that only opens the app
skips the time check, since the detail shows which request it is.

A push can arrive before the phone's state lists its request. The notification always asks the phone
for a refresh, and adds the buttons when the new state matches. If watchOS ignores actions changed
after the notification appeared, that notification keeps its refreshed summary without buttons, and
a tap still opens the detail.

Whether Approve and Reject reach the phone while the watch app is in the background needs QA on a
real watch; if background messaging can't reach the phone, the fallback is to make those two
actions `.foreground`.

### Security rules

- No Face ID or PIN on the phone for a watch approval in the proof of concept, so the team judges the
  real wrist experience; the rules below are its safety net. Whether release keeps this is the first
  decision below.
- Approve and Reject only on a watch with a passcode; without one the watch is read-only. watchOS
  doesn't tell apps whether the watch is on a wrist, and a watch app can't open while the watch is
  locked, so "unlocked and on the wrist" relies on the system's passcode and wrist detection.
- Approve in the app is a press and hold, not a tap.
- The phone never trusts the watch's copy of a request: it signs what it fetches, and refuses if that
  differs from the summary it sent.

## Wear OS

`apps/mobile/targets/wear/` is a second application in the generated Android project, added by
`plugins/withWearApp.js`. The design above holds; this section is only what differs.

|              | Shared with the Apple Watch                                             | Wear OS only                                                |
| ------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| Phone JS     | All of `modules/watch`: state, approval checks, digest, signing, labels | None                                                        |
| Protocol     | `protocol.ts`; both decoders are tested against `watch-state.json`      |                                                             |
| Phone native | The `PeraWatch` module's name and API                                   | `native-modules/watch/android/`, on the Wearable Data Layer |
| Watch app    | Colours, fonts and account glyphs                                       | Compose for Wear OS                                         |

- **Link.** The state is a data item, so a watch out of reach gets the latest one later. Actions are
  requests with a reply. `WatchLink.kt` holds the names, and the watch compiles it through a
  symlink. The phone hands balances to Play services only when a paired watch has the app.
- **Wear OS 5 or later.** Covering the dimmed screen needs a system library older releases may lack,
  and the app would crash at launch without it.
- **Same id and key.** The Data Layer connects only apps with the same application id and signing
  key, so `targets/wear/build.gradle` takes both from `:app`.
- **Pera not running.** A message can start the Android process but not the app's JavaScript, so the
  phone answers "Open Pera on your phone" at once.
- **Lock.** Approve and Reject need a watch with a screen lock, checked again as they are sent.
- **Dimmed screen.** Wear OS keeps the app visible when the watch dims, so the logo covers it.
- **Not there yet.** Notifications are the phone's own, mirrored by Wear OS, without Approve and
  Reject. Tapping an account doesn't open its figures.

Build with `./gradlew :wear:assembleDebug` in the generated Android project, and install with
`adb -s <watch> install`: `installDebug` installs on every connected device, and on a phone it
replaces Pera. Unit tests are `:wear:testDebugUnitTest` and `:watch:testDebugUnitTest`.

Releasing it needs its own Wear OS track in Play. The Fastlane lanes build `:app:` only.

## Security decisions to make before release

- **Does a watch approval also need Face ID or the PIN on the phone?** This decides how useful the
  feature is.
- **Approvals while Pera is locked.** The phone acts on the watch's answer even behind its own lock
  screen, a PIN lockout included. Only a wipe under way refuses it.
- **A per-transaction limit** above which the watch says "Review on your phone": its value, and whether
  it is in fiat or per asset.
- **Notification buttons can't press-and-hold.** The proof of concept offers both: the first button
  opens the request detail and its hold, and Approve is a single tap behind the watch's unlock.
  Reject is a single tap there too, and declining a shared-account request can't be undone, where
  the app asks once more. Release decides whether Approve and Reject stay on the notification.

## Left to the builder

- The native module's name and API, and whether it extends the widgets module.
- Message formats between phone and watch, versioning, and how stale data is shown.
- How request summaries are produced from the existing request models.
- Screen layouts within the approved mockups, and accessibility details.
- The order of work, and test coverage, following the repo's testing rules.

## Running it

The watch app is the `PeraWatchApp` target, generated from `apps/mobile/targets/watch/` next to the
widget extension. Its name differs from the phone's `PeraWatch` native module on purpose: both
build a Swift module named after themselves.

1. `pnpm --filter mobile expo:prebuild`. Commit what it generates, as the widget's is: the
   `Assets.xcassets` in `apps/mobile/targets/watch/` (colours, logo and icon) and the `Info.plist`
   in `apps/mobile/targets/notification-service/`.
2. Pair an iPhone simulator with a watch simulator: in Xcode's Devices and Simulators window, or
   with `xcrun simctl pair <watch> <phone>`.
3. Run the app's scheme (`Pera7Dev` for the dev variant) on that iPhone simulator and open Pera,
   then run the `PeraWatchApp` scheme on the paired watch. If Xcode doesn't list that scheme, add it
   under Product > Scheme > New Scheme.

A device build also needs App IDs and provisioning profiles for the two new bundle ids: the app's
own id with `.watchkitapp` appended, and with `.notification-service` appended.

Until Pera has sent its first state, the watch shows only "Open Pera on your phone". The watch's
Foundation-only logic has unit tests in `apps/mobile/targets/watch-core`: run `swift test` there.

### Simulated pushes

The payloads in `apps/mobile/targets/watch-core/PushPayloads/` stand in for Pera's pushes on the
watch simulator. They live outside `targets/watch/` so they aren't bundled into the app, and
target the dev variant's watch app. Press the Digital Crown first (while the app is open, pushes
don't show), then drag a file onto the watch, or:

```bash
xcrun simctl push <watch udid> com.algorandllc.perarn.staging.watchkitapp <payload>.apns
```

Replace `REPLACE_WITH_THE_SHARED_ACCOUNT_ADDRESS` with a shared account that has a pending request,
and `REPLACE_WITH_YOUR_ACCOUNT_ADDRESS` with one of your accounts. A simulated push skips the phone
and its notification service extension, so each payload sets `aps.category` by hand. The field
names are the ones the app reads from real pushes; the alert texts of the non-signing payloads are
samples, not the backend's copy.

| Payload                                                                                                                                                       | Scenario                                                                          | Expected on the watch                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `sign-request.apns`                                                                                                                                           | One pending, approvable request for that account, created in the last two minutes | Summary and Hold to approve, Approve, Reject, in that order   |
| `sign-request-no-match.apns`                                                                                                                                  | No request in the watch's list for that account                                   | Asks the phone to refresh, then the push text with no buttons |
| `sign-request-no-address.apns`                                                                                                                                | The push names no account                                                         | The push text, no buttons                                     |
| `sign-request-rest-keys.apns`                                                                                                                                 | The account under `account_address`                                               | Same as `sign-request.apns`                                   |
| `sign-request-long-text.apns`                                                                                                                                 | A long Portuguese title and body                                                  | Wraps without clipping                                        |
| `multisig-declined.apns`, `multisig-expired.apns`, `multisig-invite.apns`, `incoming-asset.apns`, `received-payment.apns`, `price-alert.apns`, `general.apns` | Pushes the watch can't act on                                                     | Pera styling, no buttons                                      |
| `title-only.apns`                                                                                                                                             | No body                                                                           | The title alone, laid out cleanly                             |
| `no-category.apns`                                                                                                                                            | The phone's extension didn't run (no `mutable-content`)                           | watchOS's default look, no Pera styling or buttons            |

`sign-request.apns` also covers the app's states: with Pera closed on the phone, Approve answers
"Open Pera on your phone"; in privacy mode, and with two pending requests for the account, it
shows the push text only; for a request the watch can't approve, only Review on your phone.

The real path (backend, Firebase, Apple's push service, the phone's extension) needs a QA or
TestFlight build, since local builds can't receive pushes.

## Later

- Wear OS Tiles once the security review allows, and Approve and Reject on its notifications.
- Complications, after the lock-screen security review.
- Approving with Pera closed on the phone (signing reachable from native code).
- NFTs. Pera has no NFT starring to pick a few from, and their images would need file transfers, which
  never arrive in the simulator. An NFT watch face has the same need: apps can't set the face, but
  Pera could keep a Photos album the user picks once for the Photos face.
