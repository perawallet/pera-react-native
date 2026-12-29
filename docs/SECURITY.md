# Security

This is a non-custodial wallet. Users trust us with keys we cannot recover for them.

## Reporting a vulnerability

A flaw that exposes key material, forges a signature, or makes a transaction display as something
other than what it does has no remedy after the fact. Report it privately to
**security@perawallet.app** rather than opening an issue, pull request or discussion, and please don't
publish it before a fix ships.

Send whatever you have: affected version and platform, the steps or payload that reproduce it, and
what an attacker gains. A rough report early beats a polished one late.

In scope is anything that reaches key material, produces a signature the user did not authorise, or
makes a transaction render as something other than what it will do on chain — the mobile app in
`apps/mobile`, the extension vault in `extensions/vault-chrome`, the hardware-wallet and passkey
transports under `extensions/`, and the shared logic in `packages/`. A build or dependency path that
could get unreviewed code into a released binary counts too.

Out of scope: findings that need a device the attacker already controls (rooted or jailbroken, screen
unlocked), that need the user to hand over their own passphrase, or that rest on a compromised
third-party service we call. Scanner output without a working reproduction is rarely actionable on
its own.

We triage privately, fix on a private branch, and publish an advisory once a release carrying the fix
is out. Say whether you want credit and how you would like to be named.

## Non-negotiables

Private keys, mnemonics and passwords never appear in a log, a crash report, an analytics event or
an error message. Addresses stay out of logs and crash reports too, since one ties an event to a
person. The logger masks them (`packages/shared/src/utils/redaction.ts`), but a direct `console`
call or a native log doesn't, so leave them out there by hand. Transaction hashes are safe to log.

Key material lives in the keystore and nowhere else: `@algorandfoundation/react-native-keystore` on
native; on the browser extension, `@algorandfoundation/keystore-web`'s IndexedDB store, with every
record sealed under the master key that the `extensions/vault-chrome` vault releases only while
unlocked. A profile written before this layout reaches that state only at its first unlock on the
new build, when the re-seal sweep runs. It never goes into `keyValueStorage`, a Zustand store, or
React state that outlives the operation. How an upgrade may read, rewrite or delete that material is
set out in [MIGRATIONS.md](MIGRATIONS.md).

That covers signing key material. WalletConnect v1's session key is a bridge secret rather than a
signing key, and on the extension it lives in `keyValueStorage`: the offscreen document revives
sockets before the vault is unlocked, so it has no key source to seal one under (native keeps it in
the keystore). Reading it lets an attacker read and inject that dApp session's bridge traffic; it
signs nothing. WalletConnect v2's keychain (pairing and session symKeys, the client seed) is the
same class of secret and lives in `keyValueStorage` on native as well, under the `wc2:` prefix,
because WalletKit persists it as one row on every change. See [Connections](CONNECTIONS.md).

Validate user input and API responses before acting on them. Keep secrets in `.env`, not in source.

## TLS pinning

The native app pins `api.perawallet.app` and `chain.perawallet.app`, subdomains included: the Pera
API, its EVM RPC proxy, and the Algorand node and indexer. The pins are the roots of the three CAs
Cloudflare issues edge certificates from, so a certificate from any other CA fails, including one
from a user- or MDM-installed root.

`apps/mobile/plugins/withTlsPinning.js` writes them at prebuild into Android's network security
config and iOS's `NSPinnedDomains`, from the set in `apps/mobile/plugins/tls-pins.js`. The OS
enforces both for every client on the system TLS stack, so pinning holds whichever `fetch` sends a
request and from the first launch. A production prebuild fails if one of the six backend, algod or
indexer URLs it bakes in is unset or not https under a pinned domain. That check doesn't see any other
host, so a new Pera service outside the two domains goes out unpinned until it's added.

There is no runtime off switch. If Cloudflare moves a pinned host to a CA outside the set, requests
to it fail until an update ships. Android stops enforcing the pins after the expiry date in
`tls-pins.js`; iOS never does. [SSL pins](../.github/workflows/security-ssl-pins.yml) checks the live
chains weekly, and `pnpm check:ssl-pins` must pass before every release.

Firebase, third-party nodes and webview traffic are not pinned.

## Known limitation: changing the vault password does not rotate the key

On the browser extension, `changePassword` re-wraps the same 32-byte master key under a key derived
from the new password. That master key is also the key every keystore record is sealed under, so a
password change changes who can open the vault going forward and nothing about what is inside it.

An attacker holding a copy of the old `vault:wrapped-master-key` blob together with the old password
decrypts _their_ copy with _their_ blob, and any later copy of the profile's IndexedDB opens under the
same master key. A password change is therefore not a remedy for a leaked password. The passkey (PRF)
blob likewise keeps wrapping the unchanged key.

Rotation — a fresh master key, every record re-sealed under it, both blobs re-wrapped — would close
that case. It is not built. Until it is, the remedy for a leaked password is to move the funds to a
new wallet. "Delete all data" destroys the vault (both blobs and the session key), so a wallet
created after it is sealed under a fresh master key; one created alongside the old vault is not.

What the vault defends: a cold attacker holding a copy of the browser profile and no password (an
infostealer, a backup, a shared machine). Only Argon2id's cost stands between them and the material.
What it does not defend: a script running in the extension's own origin while the vault is unlocked
— a compromised dependency, XSS in an approval page, an open devtools session — which can read the
session key from `chrome.storage.session` and use it directly.

## Adding a device to a backup

A new device gets the backup phrase from one that already has it, through QR codes and two short
codes read off the screens (`packages/backup/src/cloud/crypto/syncPairing.ts`). Photos and recordings
of the whole flow have to stay useless for as long as the backup lives, because the phrase can't be
rotated. So the phrase is encrypted to an X25519 key that exists only in the new device's memory,
never under anything a person can read or type.

1. The old device shows an offer: its own one-time public key.
2. The new device shows a request: its one-time public key, and the offer's key echoed back.
3. The old device shows a random 6-digit code, and the user types it on the new device.
4. The new device shows a check code computed from that code and both public keys. The user types it
   on the old device.
5. Only on a match does the old device read the phrase. It shows a reply: the phrase, the backup salt
   and the Argon2id parameters, encrypted under a key that takes a private key to derive.

The codes are there to prove that the key being encrypted to belongs to the device in the user's
hand, not to protect the reply. That proof holds because the code is drawn after both keys are fixed:
a session accepts one request, and every scanned offer gets a new key pair. A code drawn earlier, or
a key that could be swapped afterwards, would let someone search for a key that passes the check.

What it does not defend: X25519 is not post-quantum, so the limit above on recordings holds against
classical computers only.

## Where derived keys live

An HD wallet is stored as its XHD root and its BIP39 entropy. A BIP32-Ed25519 (XHD) child holds no
private key, so signing reopens the root. BIP-32 secp256k1 and SLIP-10 ed25519 children are derived
from the entropy inside the keystore shim and sealed when they're created, and signing opens only
that child. None of them is extractable.

SLIP-10 ed25519 has hardened children only. The KMS refuses any other path before it touches the
keystore, and `extensions/provider/src/keystore/shims/slip10` refuses it again, so a caller going
straight to the engine can't get a wrong key either.

## EVM

### The secp256k1 seam

Only the keystore shim in `extensions/provider/src/keystore/shims/secp256k1` holds secp256k1 private
key bytes. `pera/secp256k1-library-seam` fails any other import of `@noble/secp256k1`, `@scure/bip32`
or `@noble/curves/secp256k1`, and `pera/single-copy-packages` keeps the lockfile to one `ox` and one
`@noble/curves` and `@noble/hashes` per major, so a dependency bump can't slip a second implementation
into the bundle. Chain code reaches a key only through the KMS's `sign`, in the `pera.accounts` access
domain (`SIGNING_ACCESS_DOMAIN`).

viem hashes, serializes, recovers addresses and speaks JSON-RPC. It never holds a key: nothing imports
`viem/accounts`. A build whose `CHAINS` lists no EVM chain leaves viem out of the bundle; see
[Chains](CHAINS.md#build-knobs).

### What gets signed

The key store signs only the 32 bytes Ethereum's planner hashed from the transaction or message it
parsed out of the request (`packages/chain-ethereum/src/signing/digests.ts`), never a hash the request
carries. Before hashing, the planner refuses a transaction whose EIP-155 chain id, or typed data whose
domain chain id, isn't the request's network, since a signature for another chain would be valid
there. It counts the domain chain id only when the hashed `EIP712Domain` type includes it, and refuses
typed data naming a chain id its declared type leaves out, and any permit whose hashed domain binds
no chain, for local keys and Ledger alike. The message signer supports
`personal_sign` and `eth_signTypedData_v4` only, so `eth_sign`, which signs a caller's raw hash, is
refused. After signing, the planner recovers the signer from the signature and refuses a result that
doesn't recover to the sender. How a request's summary is proven from its calldata is in
[Architecture](ARCHITECTURE.md#each-chain-reviews-its-own-requests).

### RPC trust

Each EVM network reads through the JSON-RPC URLs fixed at build time in `<CHAIN>_<NET>_RPC_URL`: a
main node, then at most one public fallback the client fails over to. A network can therefore trust
two third parties. Only a developer's override on a test network (below) can change them at runtime.
Pera's own RPC proxy sits under `api.perawallet.app`, so it is [pinned](#tls-pinning); a public
fallback or a developer's override is not.

Each RPC is trusted for what it reports (balances, nonces, gas and fee data, receipts, contract
reads), so a wrong or malicious one can misreport balances and history, stall a send with a bad
nonce, or fail it.

It cannot move a signature to another chain or have the wallet sign anything but the transaction the
review showed: the EIP-155 chain id comes from the chain table, not the RPC, and the planner hashes
the reviewed transaction. A fee it inflates shows on the review, and the build refuses to sign past
the max fee the user confirmed; see [EVM fees](EVM_FEES.md).

`tools/check-evm-rpc-endpoints.mjs` checks every built-in URL's chain id before a build is signed.
It never calls Pera's own proxy, which answers only a device's integrity token and whose edge blocks
CI as a bot: the URL must be the network's exact route on a deployment of the network's tier. A
developer's endpoint override is checked before it applies: `checkEvmRpcChainId`
(`packages/chain-ethereum/src/blockchain/utils/checkEvmRpcChainId.ts`) asks the URL for its chain id
and rejects one serving another network, so a testnet can't be pointed at mainnet.

## Supply chain

Review dependency updates carefully. Several layers of automated defence back that up.

### Freshness window

`pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (7 days), so packages published in the last
week are refused at install time. This is the primary defence against compromised-publish attacks,
which are typically detected and yanked within hours to days. Exceptions live under
`minimumReleaseAgeExclude` and must be justified in a comment, for example a security patch needed
before the window elapses.

### Transitive-dep pins

Vulnerable transitives we can't upgrade directly are pinned under `pnpm.overrides` in
`pnpm-workspace.yaml`. Use per-major pins (`pkg@N: x.y.z`). Range-style overrides like
`pkg@>=a <b` don't actually rewrite pnpm's resolution when the caller requests a narrower range.

```sh
pnpm audit                                # Fails on any advisory
pnpm audit --prod --audit-level=moderate  # What CI runs to block PRs
```

### CI-enforced

See `.github/workflows/ci-pr-checks.yml`.

- `pnpm audit`: moderate+ advisories in prod deps block merge.
- Lockfile drift: `pnpm-lock.yaml` must be in sync with every `package.json`.
- Gitleaks scans the PR diff for committed secrets. The local allowlist lives in
  [`.gitleaks.toml`](../.gitleaks.toml); add an entry rather than disabling a rule globally.
- Every GitHub Action and every shared workflow from `perawallet/.github` is pinned to a full commit
  SHA with a trailing version comment. No floating tags (`@v4`, `@main`). Version bumps are made by
  hand, so a change to a shared workflow reaches this repository only when its pin moves.
- Default permissions are read-only and jobs elevate only what they need. Every `actions/checkout`
  uses `persist-credentials: false`, except in `release-nightly.yml`, `release-rc.yml` and
  `release-stable.yml`, which push a tag with the
  [release app's token](./CI_AUTOMATION.md#release-publishing).

### Scheduled

- [CodeQL](../.github/workflows/security-codeql.yml) runs JS/TS static analysis weekly and on PR; findings go
  to the Security tab.
- [OpenSSF Scorecard](../.github/workflows/security-scorecard.yml) publishes a weekly posture score to the
  public Scorecard API.
- [SBOM](../.github/workflows/security-sbom.yml) generates a CycloneDX SBOM on every push to `main` and
  weekly, retained 90 days.
- [Dependabot](../.github/dependabot.yml) opens pull requests for security fixes only, in npm,
  bundler and github-actions. Version updates are off, so those bumps are made by hand.

### Pre-push

`tools/pre-push` runs gitleaks locally against the commits you're about to push. It soft-skips if
`gitleaks` isn't installed (`brew install gitleaks` enables it). The CI job is still the
authoritative scan.
