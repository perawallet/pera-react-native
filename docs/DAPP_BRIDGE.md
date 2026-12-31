# `window.pera` dApp bridge

How a web page connects to the browser extension and asks it to sign, without a
WalletConnect relay. The page-facing contract is the one an SDK (pera-connect,
use-wallet) is written against, so this document is exact about it.

Source of truth in code:

- Protocol constants and JSON-RPC codec: `packages/dapp/src/protocol.ts`,
  `packages/dapp/src/codec.ts`
- Handler: `packages/dapp/src/handler.ts`
- Page providers: `apps/browser/src/content/providers/`, one script per chain
  family that declares a `dappProvider`, over the bridge in
  `apps/browser/src/content/inject-main.ts`, relayed by
  `apps/browser/src/content/relay-isolated.ts`
- Extension transport: `packages/browser-runtime/src/dapp/dapp-wire.ts`,
  `packages/browser-runtime/src/dapp/transport.ts`,
  `packages/browser-runtime/src/dapp/host-client.ts`,
  `apps/browser/src/background/dapp.ts`
- EIP-1193 provider for EVM dApps: `apps/browser/src/content/providers/eip1193.ts`,
  answered by `packages/dapp/src/eip1193Handler.ts` (see
  [EIP-1193 provider](#eip-1193-provider))

## Why a Pera namespace

ARC-0027 multiplexes every wallet over one page channel and relies on each dApp
and each wallet honouring `providerId`. A dedicated namespace is unambiguous by
construction: only Pera answers `window.pera.*`. Presence of `window.pera` is
detectable by any page; that is inherent to injected browser wallets and is
accepted. Nothing else — network, accounts, identity — is disclosed before an
approved `connect`.

## Page API

Installed in the MAIN world at `document_start`, top frame only, frozen, on
`https:` pages and on `http:` loopback so local dApp development works. The
service worker independently refuses anything else, because the manifest
governs injection and the worker governs authorization.

`window.pera.version` is the negotiation signal (`'1'`).

| Method                                               | Wire method                                                        | Result                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| `connect({ name?, description?, icons?, network? })` | `connect`                                                          | `{ accounts: { address, name }[], network, emptySignatures }` |
| `disconnect()`                                       | `disconnect`                                                       | `void` on the page, `null` on the wire                        |
| `getAddresses()`                                     | `getAddresses`                                                     | `{ address, name }[]` (the approved accounts)                 |
| `getEmptySignatures({ network? })`                   | `getEmptySignatures`                                               | `{ [address]: base64 }`, the same map `connect` returns       |
| `signTransactions(txns, opts?)`                      | `requestTransactionSigning` `{ txns, opts? }`                      | `(base64 \| null)[]` — ARC-0001                               |
| `signData(payload)`                                  | `requestDataSigning` — an ARC-60 wire object, or `{ data: [...] }` | `base64[]`                                                    |
| `on(event, handler)`                                 | —                                                                  | unsubscribe function                                          |

`emptySignatures` maps each returned address to its empty signature in
[use-wallet's format](https://github.com/TxnLab/use-wallet/pull/465): base64 of
the canonical msgpack `SignedTransaction` minus `txn`, with placeholder
signature bytes. A dApp simulates with it to price fees for the account's real
signature type (a Falcon `pqsig` costs a multiple of an ed25519 one). An address
left out is of unknown type. It is the same data WalletConnect serves as
`algo_getEmptySignatures`, delivered with the accounts so it costs the page no
second request. `getEmptySignatures()` returns it again without a prompt, so a
page can refresh it after a rekey, and an SDK can send the same request it sends
over WalletConnect. Either way it is built fresh, and only for the active
network: a `network` other than the wallet's is refused with
`NetworkNotSupported`.

The offscreen document that answers the page cannot open the keystore, so a
post-quantum account's public key is also stored on the account record, and is
used only when it derives the account's own address.

A `txns` entry is an ARC-0001 wallet transaction,
`{ txn, signers?, authAddr?, msig?, stxn?, message? }`, with `txn` base64.

Events are delivered as JSON-RPC notifications (no `id`): `disconnect` `{}` when
the record is removed, `networkChanged` `{ network }` when the wallet's Algorand
network moves, and `accountsChanged` `{ accounts }` when the wallet gains or
loses one of the site's accounts, and on lock and unlock (see
[Permissions and the locked wallet](#permissions-and-the-locked-wallet)).

`requestTransactionSigning` and the ARC-60 form of `requestDataSigning` keep the
in-app webview bridge's param and result shapes (see
[WebView Architecture](WEBVIEW_ARCHITECTURE.md)) — both data paths reach
`parseAuthDataWireRequest` — so one SDK codec serves both. The legacy data form
does not: here `data` is an **array** of `{ data, signer, chainId?, message? }`
(`data` base64, `signer` the address to sign with) and `metadata` is neither
required nor read, where the webview takes a single `data` object and requires
`metadata` beside it.

## Semantics

- **Connect requires a user gesture.** The ISOLATED content script reads
  `navigator.userActivation.isActive` and stamps it on the request; a page
  cannot alter that world's view of it. Without activation `connect` fails
  with `-32001` and no approval surface opens — and it fails there first, ahead
  of the network checks below, whose `-32003` message names the wallet's active
  network. A `connect` from an origin that
  already has a connection resolves immediately with the stored accounts and
  needs no gesture; that is how an SDK reconnects on load.
- **One connect at a time per origin.** The wallet claims the origin's connect
  slot synchronously, so of two concurrent `connect()` calls one is answered
  and the other gets `-32600`. Within one page the provider shares a single
  in-flight promise across concurrent calls — React StrictMode's double-invoke
  makes those routine — so the code surfaces only when two tabs of the same
  origin race.
- **Peer identity is fixed at connect.** `name`/`description`/`icons` come from
  the page; a missing or blank `name` falls back to the origin's host. `name` is
  truncated at 100 characters and `description` at 300. `url` is
  always the browser-verified origin, which is also the connection id — one
  connection per origin, however many tabs. That origin also rides on every
  sign request as `verifiedOrigin`, which is what the signing pipeline's ARC-60
  domain-mismatch check compares against; it never reads `peer.url` for that,
  because on WalletConnect the peer URL is dApp-asserted. `icons` are kept only if `https:`
  and same-origin as the page (an icon URL is fetched when the approval renders,
  which tells its host when that happened), de-duplicated, first 4 kept. A
  `metadata` param naming the requester is ignored on the sign methods: the
  approval shows the connection's own peer record. ARC-60's own `metadata`
  (scope, encoding) is part of the payload and is honoured. **A reconnect never
  refreshes the stored record**: a dApp that rebrands keeps the name and icon
  the user approved until it disconnects and connects again.
- **The account list is filtered on every answer.** `connect` and
  `getAddresses` return the approved accounts intersected with the wallet's
  current signing-capable ones, so an account deleted or demoted since approval
  disappears from the page's view without the connection itself changing.
- **Network.** The connection is network-agnostic. `connect` reports the
  wallet's active network; a `network` option naming a different one fails
  with `-32003`. A `custom` network is reported as the baked test network
  sharing its genesis hash and refused otherwise, MainNet's hash included: the
  stored record is unauthenticated, so a forged one must never make the wallet
  claim MainNet while reading from an attacker's node.
- **Chain.** The protocol carries no chain, so each realm builds its handler
  for one chain, and the chain's `DappRequestChainAdapter` (registry in
  `packages/connections/src/dappRequest.ts`) parses the signing payloads,
  applies the per-chain caps, resolves the reported network and names the
  errors whose message may be relayed. A realm that has not registered the
  adapter answers `connect` and both sign methods with `-32003` before anything
  reaches the registry.
- **Not connected** → `-32001` on `getAddresses` and the sign methods.
- **Payload caps are refused before an approval opens**, all as `-32602`. The
  service worker enforces the chain-neutral ones; the offscreen handler
  enforces the Algorand ones through the chain's adapter, before anything is
  queued:

    | Cap                             | Value  | Applies to                          | Enforced by |
    | ------------------------------- | ------ | ----------------------------------- | ----------- |
    | `MAX_ID_LENGTH`                 | 64     | `id`, stringified                   | worker      |
    | `MAX_METHOD_LENGTH`             | 64     | `method`                            | worker      |
    | `MAX_DAPP_REQUEST_JSON_LENGTH`  | 1 MiB  | the whole request, JSON-stringified | worker      |
    | `MAX_TRANSACTION_SIGN_REQUESTS` | 1000   | `txns.length` (empty also fails)    | offscreen   |
    | `ARC0001_MAX_TXN_B64_LENGTH`    | 64 KiB | each `txns[i].txn`                  | offscreen   |

    The blanket JSON cap binds long before the per-group one: 1 MiB over 64 KiB
    leaves room for roughly **16** maximum-size transactions, not 1000. Size the
    group against that, not against `MAX_TRANSACTION_SIGN_REQUESTS`.

- **Timeouts.** The wallet answers a proposal or request that goes unanswered
  for `DAPP_PROPOSAL_TTL_MS` / `DAPP_REQUEST_TTL_MS` — 5 minutes each — with
  `-32004`, and settles any approval surface still open for it, so no approval
  can be accepted afterwards. `DAPP_PAGE_TIMEOUT_MS` is that budget plus ten
  seconds (5 min 10 s), so the page's backstop loses the race and the wallet's
  own terminal answer is what a dApp sees. EIP-1193 signing requests wait
  longer; see [EIP-1193 provider](#eip-1193-provider).

## Errors

A rejected call rejects with a `PeraProviderError` carrying `code`, `message`
and, when the wallet sent one, `data`.

`-32002` is a `connect` outcome. The handler rejects a declined proposal
in-process, so the user's "no" keeps its identity all the way to the page. A
sign request does not: the approval window answers the offscreen host with a
decision rather than an error, so every signing failure — a user rejection
included — reaches the page as `-32603`, and a cancelled
`signTransactions`/`signData` cannot be told apart from a wallet fault.

ARC-0001's numeric codes do not reach `code` either. Algorand's ARC-0001 error keeps
4100/4200/4300 in a `code` field that no throw site folds into the message, and
the handler maps only a cancel and the registry's `invalid-payload`, so the
number is not recoverable from the page at all — only the human-readable message
can be. (The in-app webview bridge shares the codec but not this realm hop, and
maps 4100 to `-32001` and the rest to `-32602`; that mapping is the webview's
alone.)

What a `-32603` message may say is bounded twice. `sanitizeErrorForWebview` is a
deny-by-default allowlist keyed on `error.name`, because an error class not
named in it may interpolate wallet-held data, and it truncates whatever it
allows at `MAX_ERROR_LENGTH` (200 characters). The codec allows only
`UserCancelledError` on its own; each chain adapter adds its protocol errors
(Algorand's ARC-0001 error). A `-32002` reject reason is not
filtered that way: `sanitizeRejectReason` strips control characters and
truncates at the same limit, so its length and encoding are bounded but its
content is not. An error rebuilt as `new Error(message)` crossing a realm hop
has lost its `name`, so it falls to the generic copy regardless of what it was.

| Code     | Meaning                                                           |
| -------- | ----------------------------------------------------------------- |
| `-32600` | Invalid request: a `connect` is already pending for this origin   |
| `-32601` | Method not found                                                  |
| `-32602` | Invalid or oversized params                                       |
| `-32603` | Internal error (message sanitized; never wallet-held data)        |
| `-32001` | Unauthorized: not connected, no user gesture, or untrusted origin |
| `-32002` | User rejected the `connect` proposal                              |
| `-32003` | Network not supported, or no adapter for the handler's chain      |
| `-32004` | Request timed out                                                 |

## Extension transport

Page → MAIN provider → per-load randomized `CustomEvent` channel → ISOLATED
relay → service worker (`pera-dapp-page-request`) → offscreen handler
(`pera-dapp-host-request`). Answers go offscreen → service worker
(`pera-dapp-host-response`) → `chrome.tabs.sendMessage` to the requesting tab
(`pera-dapp-page-response`); notifications are broadcast to every tab and the
relay drops anything not for its own origin.

The worker answers the top frame only (`frameId` 0), so the relay holds a
prerendered page's requests until the page activates and becomes that frame.

The service worker is the trust boundary: origin is `sender.origin`, must be a
secure context, and the request must pass `isWithinDappPayloadBounds` before it
is forwarded or held anywhere. That gate ships from the package's `./bounds`
subpath and the wire types from `./wire`; neither imports another package, so
an MV3 bundle stays free of the chain graph and of the package's runtime
dependencies, which the index entry pulls in. The worker registers no chain
adapters, which is why the per-chain caps run offscreen.

The worker acks immediately and holds no state; pending requests live in
offscreen with their expiry, so an evicted worker never strands a page without
a terminal answer.

The handler is a `ConnectionHandler` ([Connections](CONNECTIONS.md)): `connect`
is a `connection-proposal`, signing is a `connection-request`, and the record
shows in the connections settings screen like any other kind.

Every message on this path carries its page provider's id in `provider`
(`pera`, `eip1193`), and each offscreen transport takes only its own. The page
providers share the one channel and the one trust boundary, and they share
notification names (`accountsChanged`, `disconnect`), so an untagged message is
dropped rather than guessed at. The id is an open string: the worker is given
the ids the build ships and drops a request tagged with any other.

A provider comes from the chain package table: a family's `dappProvider` names
`apps/browser/src/content/providers/<id>.ts`, which exports `pageProvider`.
`scripts/build.mjs` writes the MAIN-world bundle's entry from the included
families, so a left-out family's script is never imported. It is one bundle
because the relay accepts only the first handshake. Each provider brings its own
error codes and request timeouts: where the wallet never saw a request, the
relay or the worker reports a reason (`unauthorized`, `invalidParams`,
`unreachable`) and the provider turns it into its own code.

## EIP-1193 provider

In a build that serves an EVM chain, the same content script installs an
EIP-1193 provider for EVM dApps, the EVM family's `dappProvider`, so a build
that serves none never offers itself to EVM dApps. It is always announced
through EIP-6963 (rdns `app.perawallet`). It takes `window.ethereum` only when
nothing has claimed it, and leaves the property replaceable, so a wallet that
injects after Pera still gets it. It sends nothing at install: a page load never
wakes the offscreen document.

`dapp-eip1193` connections are keyed `dapp-eip1193:<origin>`, so a site
connected through both providers holds two independent records. Each record
stores the site's own EVM chain (`metadata.chainId`); the EIP-155 id reported
is that chain's network as the wallet has selected it, and a dApp's
`wallet_switchEthereumChain` moves only that record, never the wallet's
selection. The chains on offer are the `eip155` chain adapters with
`dappConnect` on; a network the wallet hasn't selected answers 4902.
`wallet_addEthereumChain` for a chain Pera serves is a switch to it (queued and
approved like `wallet_switchEthereumChain`); for any other chain it answers 4200,
because Pera supports only the chains it ships.

A switch is answered at once for a chain the user approved for that site (at
connect, or through the switch prompt) and on which a granted account still
signs; anything else asks, as for a WalletConnect v2 session that does not hold
the chain (see CONNECTIONS.md). The approved chains live on the record
(`metadata.approvedChainIds`); a record without the field counts as approved for
its current chain only. Only the mobile handler offers every served chain at
connect and skips the prompt for approved chains
(`shouldProposeEveryServedChain`), because the extension's approval window
shows one chain and has no list of approved chains to review or revoke; the
extension still records approved switches but prompts for every one.

### Routing

Any other method goes through the site's chain's WalletConnect v2 route table
(`walletConnect.v2.handleRequest` on its `dapp-request` adapter), so a page gets
the same signing methods, review and refusals as a WalletConnect session.
`eth_sendTransaction`, `personal_sign`, `eth_signTypedData_v4` and
`wallet_watchAsset` go to the approval as `sourceType: 'injected'`, a route the
chain refuses is answered with its error unchanged, and everything else answers 4200.

The handler queues only the methods `EIP1193_SIGNING_METHODS` names, so a chain
that adds a signing method answers 4200 until that list names it too.

### Node reads

Before the route table, a method in the site's chain adapter's
`nodeReads.methods` goes to that chain's node and the answer comes back (Ethereum:
`ETHEREUM_NODE_READ_METHODS` in `connect/nodeReads.ts`, through `createEvmClient`,
so reads share sync's timeouts and failover). The chain owns the list and refuses
any other method itself, so nothing that signs, broadcasts or holds state on one
node (filters, subscriptions) can pass.

- Only a connected site reads. The nodes are keyed and metered, so a site with
  no grant gets 4100, as for signing, rather than a free RPC proxy.
- A node's own JSON-RPC error (revert data included) reaches the page as is. Any
  other failure answers -32603 with a fixed message, because a transport error's
  text names the node URL and the request.
- A read never records activity, so a page polling `eth_blockNumber` does not
  reorder the Connections list.
- An origin may hold `MAX_CONCURRENT_NODE_READS_PER_ORIGIN` reads open and send
  `MAX_NODE_READS_PER_ORIGIN_PER_WINDOW` per `NODE_READ_WINDOW_MS`; past either a
  read answers -32005, which viem retries. The nodes and their quota are shared
  with the wallet's own sync, so one page can't starve it.

### Permissions and the locked wallet

`wallet_getPermissions` returns the site's EIP-2255 grant: one `eth_accounts`
permission whose `restrictReturnedAccounts` caveat lists the accounts it may see.
`wallet_requestPermissions` accepts only `eth_accounts` and runs the same connect
flow as `eth_requestAccounts`, but always opens the approval, even for a connected
site: dApps use it to change which accounts they hold. A request naming any other
permission answers 4200; one that is not `[{ <permission>: {} }]` answers -32602.

The transport stamps `isWalletLocked` on every request: the extension's service
worker reads the vault's `SESSION_UNLOCKED_KEY` flag from session storage, which
the offscreen document cannot reach, and the in-app browser reads the app lock.
The flag is written and removed with the master key, so the worker never reads
the key: every page request triggers the check, and a read would copy the key
into the worker's heap. A state that can't be read counts as locked. While locked, `eth_accounts`,
`wallet_getPermissions` and `window.pera`'s `getAddresses` and `getEmptySignatures`
return no account and a reconnect goes through the approval; reads still answer, since they reveal no
account, and signing requests still open the approval, which unlocks first.

Connected pages on both providers get `accountsChanged` with an empty list on lock
and the granted accounts on unlock, and no `accountsChanged` carries accounts while
locked. A push has no request to carry the flag, so the offscreen document mirrors
the lock state: the worker answers it once at boot and broadcasts each change,
sending only the boolean (`packages/browser-runtime/src/lock-state.ts`). Until the
worker answers, or if it can't read the state, the mirror counts as locked but
unknown, so the first change it hears reaches pages even when it is a lock.
WalletConnect sessions are left
alone: the lock never withdraws their accounts.

### Approval queue

Signing requests and chain switches from one site, across all its tabs, wait in
one queue and reach the approval one at a time, so a page cannot bury the user
under prompts and a switch can never move the site's chain under a request
already on screen. The connection, chain and granted accounts are read when a
request reaches the approval, not when it arrives: a site with no connection
then answers 4100, and a chain no longer served 4901.

- Past `MAX_PENDING_REQUESTS_PER_PEER` pending, a request answers -32005.
- Only the user's Reject, or closing the approval before a send is handed off,
  answers 4001, and it answers every request queued behind it 4001 too. Any
  other refusal from the window (a build the node rejects, a grant revoked while
  it was open) travels as `fail-connection-request` and answers just that
  request with the chain's code for its failure kind, or -32603.
- Revoking the site answers every queued request 4100, except a send already
  handed off.

### Sends

The approval window reviews and signs an `eth_sendTransaction` but never
broadcasts it: a toolbar popup closes whenever it loses focus, and a send
broadcast from it could land after the dApp was told no. Once signed, the window
hands the transactions to the service worker as `submit-connection-request`,
which settles the approval there and then, and the router forwards them to the
offscreen document as `submit-send`. The offscreen host marks the request
committed (`commit` on the inbound message), records and broadcasts it through
the chain's `submitAndAutoRefresh`, and answers the dApp with the hash, or with
the node's error only when the node refused it: a send whose outcome is unknown
may still mine, so it answers with its locally derived hash and the reconciler
settles the attempt. From the handoff on, no expiry, close or revoke answers the
request; the window only shows the outcome. A window that dies before the
handoff has sent nothing, so its decline is the truth. A `submit-send` the host
refuses (or never receives) gets a failure `respond` from the router, which finds
nothing to answer if the host had already claimed the send.

The one case this cannot cover is the offscreen document dying mid-broadcast:
the attempt is recorded before it is sent, so the reconciler settles it, but the
page hears only its own backstop.

### Timeouts

A request still queued `DAPP_REQUEST_TTL_MS` after it arrived answers -32603. A
request on screen is answered by its window; `DAPP_APPROVAL_TTL_MS` expires it
only so a window whose answer was lost, such as one a restarted service worker
forgot, cannot hold the site's queue forever. Withdrawing before the handoff
never loses a send, so the value is chosen for the user: it stays under the
approval bridge's `APPROVAL_KEEPALIVE_MAX_MS`, so the window is withdrawn before
the user can approve into an approval the worker has forgotten. A switch on
screen keeps `DAPP_REQUEST_TTL_MS`. The page's backstop for the queued methods
(`EIP1193_QUEUED_METHODS`) is both TTLs plus ten seconds; after an extension
reload the content script answers 4900 at once instead.

A revoked site, from the dApp (`wallet_revokePermissions`) or from Settings,
gets `accountsChanged([])`, not `disconnect`, because EIP-1193 reserves
`disconnect` for a provider that has lost every chain.

## In-app browser

The mobile app's WebView serves the same EIP-1193 handler, so a dApp opened in
Discover finds Pera exactly as it does in the extension: `window.ethereum` when
nothing holds it, and always an EIP-6963 announcement.

- **Page side:** `eip1193ProviderJS` in
  `apps/mobile/src/modules/webview/components/PWWebView/eip1193-injected-script.ts`,
  injected before content loads and again at document end, only on `https:` pages
  and only when some EVM chain has `dappConnect` on. It mirrors
  `apps/browser/src/content/providers/eip1193.ts` by hand, because Hermes cannot
  stringify a compiled function into the page; keep the two in step.
  Connect requests also carry the page's own icon links, since a WebView has no
  tab favicon for native to read.
- **Transport:** `apps/mobile/src/modules/webview/utils/webViewDappTransport.ts`
  is the `DappTransport`. Requests arrive through `ReactNativeWebView.postMessage`
  stamped with the per-load bridge token, so the existing main-frame gate drops
  subframe forgeries. The origin is the URL the posting frame reported, never
  anything in the payload, and a page that is not `https:` is answered 4100.
- **Answers** are injected as a call to `window.__peraEip1193Deliver`, guarded by
  `location.origin`, rather than a `message` event the page's own listeners would
  see. An answer for a page that has since navigated to another origin is dropped.
- **User gesture:** the page script stamps each request with whether a trusted
  `pointerdown` or `keydown` happened within five seconds. Without one,
  `eth_requestAccounts` answers 4100 and no sheet opens. Unlike the extension,
  which stamps the flag in an isolated world, the stamp is made in the page's own
  realm: the script captures `JSON.stringify` at install and `postMessage` at
  install when the native bridge already exists, otherwise on first use, but a
  page that runs before then can still forge it, so treat it as best-effort
  against a hostile page.
- **Timeouts:** the page script rejects an unanswered request with 4900 after the
  same backstop the extension uses (`eip1193PageTimeoutMs`), so a dropped answer
  cannot leave a pending `eth_requestAccounts` blocking later ones.
- **Approval** is the native connection sheet and signing review, as for
  WalletConnect. The connection is listed in Connected Apps like the extension's.

## The dApp's own connect modal

A dApp on `@perawallet/connect` renders its own wallet-choice modal, and the
extension injects a Pera row into it
(`apps/browser/src/content/connect-modal-row.ts`) only while the modal does not
carry `is-extension-enabled="true"`. The SDK sets that attribute on the dApp's
`experimental` constructor option alone, so a dApp passing `experimental: true`
sees the SDK's own "Install Pera Extension" prompt and not the extension's row,
until `@perawallet/connect` speaks `window.pera` and renders a working row
itself. Gating on `is-extension-available` instead would render both rows at
once.
