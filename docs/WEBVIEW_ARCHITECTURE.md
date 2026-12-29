# WebView Architecture

How the RN app talks to the web apps it hosts (Discover, `discover-mobile`,
dApps) over the in-app webview, and what that surface is and is not trusted to
do. The bridge contract below is protocol v3.

The wire format is JSON-RPC 2.0 posted through
`window.ReactNativeWebView.postMessage`; responses are injected back via
`window.postMessage`.

Source of truth in code:

- Method set: `apps/mobile/src/modules/webview/hooks/bridge-methods.ts`
  (`PERA_WEBVIEW_BRIDGE_METHODS`), pinned by
  `apps/mobile/src/modules/webview/hooks/__tests__/bridge-methods.spec.ts`.
  **Changing the method set requires updating this doc and that test.**
- Dispatch and the `requireSecure` gate:
  `apps/mobile/src/modules/webview/hooks/usePeraWebviewInterface.ts`, whose route table is typed
  against the method set and states each method's trust requirement
- Handlers: one hook per method or cohesive group under
  `apps/mobile/src/modules/webview/hooks/bridge/`
- Page-side injected API:
  `apps/mobile/src/modules/webview/components/PWWebView/injected-scripts.ts`
- JSON-RPC codec and error codes: `packages/dapp/src/codec.ts`, imported through that package's
  `./wire` subpath and shared with the extension's `window.pera` bridge
  ([dApp bridge](DAPP_BRIDGE.md))

## Version negotiation

`getSettings` returns `protocolVersion: '3'`, and that is the negotiation signal.
Web code must key off it, not off URL query params (the native apps historically
sent `version=5` as a query param; RN does not) and not off the injected
`peraMobileInterface.version` (`'2'`, the injected-surface generation).

## Security model

- `requireSecure` guard: guarded methods run only while the webview's
  current origin matches `config.discoverBaseUrl` (re-checked on every
  navigation). Otherwise the page gets `-32001 Unauthorized`.
- Page origin: the title bar's host and the trust given to links and pushed
  notifications need the loaded page and the latest navigation to agree on the
  origin. While they differ the title bar says "Unknown site" and nothing is
  trusted, because neither platform reports an abandoned navigation. iOS does
  not report a commit either, so there the page stays unnamed and untrusted
  until one finishes loading, also after a download link to another origin.
- Browser deeplinks: an untrusted page cannot open another browser sheet with
  one (see [Deeplinks: entry points and policies](DEEPLINKS.md#entry-points-and-policies)).
- Bridge token: a per-load secret is stamped onto every message by the
  main-frame-only injected script. Unstamped (subframe or forged) messages are
  dropped before dispatch.
- Replies go to the asker: every reply, notification and event is delivered
  only while the page is on the origin it is meant for. The injected script
  compares `location.origin` itself, because the page can be replaced between a
  check in the app and the script running. A `targetOrigin` on `postMessage`
  would not do, since a page can replace `window.postMessage` and read it. What
  the person is told when an approved reply is not delivered is in
  [When the asking page is gone](#when-the-asking-page-is-gone).
- No camera, microphone or location for a page on Android: the
  `react-native-webview` patch refuses the request, because the library has no
  per-site prompt there. iOS prompts per site. Flows that need the camera, such
  as identity checks, open in the system browser. File uploads still work.
- No TLS pinning on the webview. The app's pins cover only the Pera API and
  node hosts (see [Security: TLS pinning](SECURITY.md#tls-pinning)), which the
  webview never loads. Pinning the pages it does load was considered and deferred:
  `react-native-webview` exposes no SPKI server-trust hook on iOS, and on
  Android the threat is a rogue-but-trusted CA, whose certificate validates
  cleanly, so `onReceivedSslError` never fires and cannot detect it. Revisit
  only if the library gains a real hook; the controls above are what bound the
  exposure meanwhile, and a MITM gets read access to addresses and the device
  id, never silent signing.

## When the asking page is gone

An approval can outlive the page that asked for it. The signature is still made
and a gift card payment is still sent, so the person is told the page never heard
back, and for money, whether it was sent, so that they do not pay twice. This
covers the in-app browser's signing requests, its EVM signing and transaction
requests, and the gift card checkout.

On a phone the app learns this from a receipt: the delivery script posts back a
one-time value, from inside the origin check, so only the asker's origin ever
holds it. Navigation events cannot answer the question. iOS fires `onLoadStart`
before a navigation is allowed, has no commit event and never reports an
abandoned one, a page can trigger the finish events with `pushState`, and none
of them is ordered against `injectJavaScript`. A receipt still missing after a
timeout means the page is gone, but never while the app is in the background,
where a webview may not run the script until the app is back. The extension
cannot run a script in its iframe, so there it counts the documents the frame
has held.

- Nothing a page posts can open a notice or choose its text; it can only confirm
  a delivery.
- A notice needs an approval. Rejections, expiries, refusals and automatic
  answers never open one.
- "Sent" comes from what the app knows about the submission, never from the page.
- The notice is a sheet mounted at the root, so closing the webview does not
  lose it. It waits for the review sheet to close, which after a failed
  submission is when the person leaves it.

Because silence is the evidence, a page silent past the timeout is treated as
gone. That is why the signature text never suggests signing again.

An EVM send of unknown outcome is still answered with its hash, so the answer
carries that it is unconfirmed, and the notice never calls it sent.

Not covered:

- On a phone, a reload or a move to another page of the same site counts as
  still there. In the extension both normally drop the port, so they count as
  gone.
- The app being closed before the notice opens.
- Connection and network switch approvals, `wallet_watchAsset`, WalletConnect
  pairings opened from a page (they answer over the relay), and dApps the
  extension serves in real tabs.
- In the extension, a same-site reload that reconnects before the old port
  disconnects, and a page that leaves just as the reply is posted.

## Method inventory

| Method                      | Params                                                                  | Response                                                                                                                                | requireSecure |
| --------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `pushWebView`               | `{ url, title?, isFavorite? }`                                          | none; opens a stacked in-app webview                                                                                                    | yes           |
| `openSystemBrowser`         | `{ url }`                                                               | none; `-32602` if the OS cannot open it                                                                                                 | yes           |
| `canOpenURI`                | `{ uri }`                                                               | `{ supported: boolean }`                                                                                                                | yes           |
| `openNativeURI`             | `{ uri }`                                                               | none; Pera deeplinks route in-app, others via OS, and `-32602` if unsupported                                                           | yes           |
| `notifyUser`                | `{ type: 'message', message }`                                          | none; shows a toast                                                                                                                     | yes           |
| `getAddresses`              | none                                                                    | `Array<{ name, address, type }>`, signing-capable accounts only                                                                         | yes           |
| `getSettings`               | none                                                                    | app/device/theme/network/currency payload incl. `protocolVersion: '3'`; `language` is the app locale, `region` the device's (see below) | yes           |
| `getDeviceId`               | none                                                                    | action message `{ action: 'getDeviceId', payload: <id> }`, not a JSON-RPC result                                                        | yes           |
| `getPublicSettings`         | none                                                                    | `{ theme, network, currency, language }`; `language` is the app locale, see below                                                       | no            |
| `onBackPressed`             | none                                                                    | none; host handles back navigation                                                                                                      | no            |
| `logAnalyticsEvent`         | `{ name, payload }`                                                     | none; accepted and ignored                                                                                                              | yes           |
| `closeWebView`              | none                                                                    | none; closes the hosting webview                                                                                                        | no            |
| `requestTransactionSigning` | `{ txns, opts?, metadata }`, `txns` being ARC-0001 wallet transactions  | `(base64 \| null)[]` after user approval; rejections and errors as JSON-RPC errors                                                      | yes           |
| `requestDataSigning`        | ARC-60 wire payload (`StdSigData` + `metadata`) or `{ data, metadata }` | `base64[]` signatures after user approval                                                                                               | yes           |
| `walletConnect`             | `{ uri }`                                                               | none on success; the session continues through the WC approval sheet, errors relayed                                                    | no            |

`getDeviceId` is also pushed proactively (same action shape) whenever the
device id changes after load, so the web app can refetch id-keyed state.

## The `language` field

Both `getSettings` and `getPublicSettings` report `language`. It is the app's resolved UI
locale, meaning i18next's `i18n.language` after `resolveLocale`, and not the
device locale or the raw stored preference.

Three consequences web code should know:

- It is a bundle tag, so it may have no region. The shipped set is `en`, `de`,
  `es`, `fr`, `tr`, `pt-BR`, and only Brazilian Portuguese carries a region.
  Match on the language subtag; do not assume `xx-YY`. Historically
  `getPublicSettings` sent a constant `en-US` and `getSettings` echoed the
  device locale (`en-US`, `tr-TR`, …), so region-qualified tags used to be the
  norm and no longer are.
- `en-XA` can appear. That is the dev pseudolocale, deliberately forwarded
  rather than masked so a tester can see the mismatch it exists to expose.
- `en-US` is the fallback, used when i18next has not resolved a locale yet.
  `getPublicSettings` is unguarded, so it can be called before app bootstrap has
  run `changeLanguage`.

`region` is a separate field and still comes from the device
(`getDeviceCountry`). The language picker does not change where the user is, so
the two fields answer different questions and can legitimately disagree: a user
in Germany reading the app in Turkish reports `region: 'DE'`, `language: 'tr'`.

Whether the Discover web app can serve every locale the wallet can select is a
separate question from what this bridge reports.

## RN-only additions (intentional)

`requestTransactionSigning` and `requestDataSigning` exist only in the RN bridge.
Neither native app exposes webview signing, because native in-browser signing
goes through WalletConnect only. They are deliberate additions, gated by:

- the `requireSecure` origin allowlist, and
- the interactive signing pipeline, where every request surfaces a user approval
  sheet and nothing is signed silently. `requestDataSigning` additionally
  preflights that the requested signer account can sign the payload type.

## Unknown / legacy methods

Anything outside the inventory gets `-32601 MethodNotFound`, plus a
`console.warn` in dev builds.

`logAnalyticsEvent` is answered but not forwarded: a page could name any event
and put an address or a link in its payload, which the app's own catalog
(`packages/device/src/analytics`) exists to prevent.

The legacy `peraMobileInterface` native-routing methods
(`pushTokenDetailScreen`, `handleTokenDetailActionButtonClick`,
`pushNewScreen`, `openDappWebview`, `closePeraCards`) are intentionally not
implemented, because pages use `pushWebView` and `openNativeURI` deeplinks
instead. Two legacy names survive as injected
page-side aliases only, `pushDappViewerScreen` for `pushWebView` and
`getAuthorizedAddresses` for `getAddresses`. As raw wire methods they are
unsupported.

## Injected page-side API

- `window.peraRPC`: `sendJsonRPCMessage(request)`, `sendRNMessage(action, params)`
- `window.peraMobileInterface`: `handleRequest(request)` plus per-method
  wrappers for the inventory above (and the two legacy aliases); `version: '2'`

- `window.ethereum` (only when no other wallet holds it) and an EIP-6963
  announcement, on `https:` pages when an EVM chain accepts dApp connections. They
  are not part of the JSON-RPC bridge above; see [In-app browser](DAPP_BRIDGE.md#in-app-browser).

## Wallet → page messages

- JSON-RPC results/errors: `window.postMessage(<object>)` with the request `id`
- Notifications (no `id`): `onHostContextChanged`
- Action strings (`event.data` is a JSON _string_): `getDeviceId`,
  `handleBrowserFavoriteButtonClick`

A message nobody asked for has a fixed owner: `onHostContextChanged` and a
pushed device id belong to Discover, and the favorite action to the page that
called `pushWebView`.

## Error codes

| Code     | Meaning                                         |
| -------- | ----------------------------------------------- |
| `-32601` | Method not found (outside the v3 contract)      |
| `-32602` | Invalid/missing params, unsupported URL/URI     |
| `-32603` | Internal error, user rejection, offline         |
| `-32001` | Unauthorized (`requireSecure` blocked the call) |
