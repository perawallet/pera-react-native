# Pera Card

A payment card issued by Baanx and funded from a Pera account. Most of the state
that matters is owned by Baanx rather than by us, so this file records the
contract to stop behaviour being re-derived from the screens.

## Where the code lives

| Path                                | Holds                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `packages/card/`                    | API clients, session, stores, models, `CardChainAdapter`                 |
| `packages/chain-algorand/src/card/` | Card app ids, escrow contracts, AutoDraw LogicSig, deposits, delegations |
| `apps/mobile/src/modules/card/`     | Screens, onboarding routes, dashboard                                    |
| `modules/gift-card/`                | Gift cards: separate flow, same backend                                  |

The card package and the app's card module reach every chain-specific step
through the adapter the chain package registers, so neither imports
`chain-algorand`. Every card hook takes a `ChainScope`; the module gets its one
scope from `useCardScope`, which pins Algorand because the card is issued there
only.

## Ownership

| Concern                               | Owner                 |
| ------------------------------------- | --------------------- |
| Card issuance, status, PAN, balances  | Baanx                 |
| KYC identity verification             | Sumsub, through Baanx |
| Onboarding form state, funding intent | App                   |
| AutoDraw authorization (LogicSig)     | App                   |

Only `panLast4` is retained from the PAN. Full card details are fetched
on demand and never persisted.

## Card lifecycle

`GET /v1/card/status` returns one of:

| Status    | Meaning                                              |
| --------- | ---------------------------------------------------- |
| `ACTIVE`  | Usable.                                              |
| `FROZEN`  | User-initiated pause; reversible.                    |
| `BLOCKED` | Terminal for that card.                              |
| `PENDING` | Transient, up to ~2 min after `POST /v1/card/order`. |

`PENDING` is not in the backend's status enum and is documented only in prose.
It is modelled explicitly because the transformer's fail-safe would
otherwise render a provisioning card as permanently `BLOCKED`.

The dashboard orders the card itself once KYC is verified and then shows "being
issued" until a card appears. While no card is visible that wait is
time-boxed (`CARD_ISSUING_DELAYED_AFTER_MS`, from the latest order): after it,
and once a status read taken after the deadline still shows no card, the
dashboard says it is taking longer and offers Try Again, which sends a fresh
order. An order can be
lost before it reaches Baanx, or answered as done for a card that never
appears, and the app has no other way to tell; a fresh order is harmless for a
card that does exist, since Baanx answers "already has a card" and the app
reads that as success. A card Baanx reports as `PENDING` is not time-boxed.

Types are `VIRTUAL`, `PHYSICAL` and `METAL`.

## Onboarding

Baanx creates the account when the last address step is saved, before KYC, so
the forms come first and the session exists while identity is still unverified:

1. Email and password (`email/send`, `email/verify`), then phone.
2. Personal details, with employment status and sector, and the tax id a card
   order needs: the SSN from a US resident, which Baanx requires, and an
   optional TIN with its issuing country from anyone else. The TIN is not
   forced here because not everyone holds one; without it the dashboard asks
   once KYC is verified.
3. Additional details (tax id, occupation, source of wealth, income), only
   when Baanx asks for them: residents of the EU, Gibraltar, Iceland,
   Liechtenstein, Norway and the UK. A TIN given in step 2 is held in memory
   so this form, where Baanx requires one, starts with it.
4. Address, then a mailing address for a US resident shipping the card
   elsewhere. The answer carries the access token: the session is minted and
   the consent set linked to the user here.
5. KYC in a hosted Sumsub session, polled until Baanx reports a decision. The
   last form opens the KYC entry screen directly, session or not.

A session therefore says nothing about KYC. The checklist reads the verdict
from `GET /v1/user`, and its later rows (funds, funding type, create card) stay
locked until that says `VERIFIED`. A completed registration whose session is
gone has no user to read, so the documents row asks for a sign-in rather than
guessing.

Baanx leaves an account `UNVERIFIED` for the whole review, so that state alone
cannot tell "never started" from "documents in". Two things follow. The poll
keeps watching a signed-in `UNVERIFIED` user until a decision, and only failed
reads make it give up, which shows the retry row. And the card store persists
`hasStartedKyc` once a session was opened for the account or Baanx refused it a
new one (`GET /v1/user/verification` answers 409): from then on the documents
row says they may be under review and offers to continue, rather than asking to
verify from scratch. It never says the documents are in, because Baanx answers
409 for a blocked or incomplete account too, and it always leaves a way back
into KYC. Returning from the browser is what hands such a user to the
checklist, since no state change will.

The KYC link comes from `GET /v1/user/verification` once the session exists,
and from the pre-auth `POST /v1/auth/register/verification` before it. Either
can answer 202 while the link is still being prepared: the request is repeated
after `Retry-After` (every 20 seconds on the pre-auth endpoint, which allows 3
requests a minute) and given up 5 minutes after the first 202.

Each form response carries Baanx's `phase`, the step it expects next.
`resolveOnboardingStep` (`packages/card/src/models/onboarding-step.ts`) turns
it into an `OnboardingStep` and is the only place that decides the order; the
app's `getOnboardingNextRoute` only maps that step to a screen. The form steps,
the sign-in resume and the setup checklist all go through it. It falls back to
the app's own step order when no phase is sent, and a form phase wins over the
KYC state, so a record verified under an older order still finishes its forms.
`MAILING_ADDRESS` is a trap: it means the mailing step only for US residents,
and "every form is in, continue with KYC" for everyone else. The residence
behind that decision comes from the onboarding record when this device holds
none (another device, a reinstall).

An address step that answers no token leaves the older order in place: KYC on
the pre-auth endpoint, then a login. In that order the checklist screen runs
the login once KYC reports `VERIFIED`, using the password from `email/verify`
or from a mid-onboarding sign-in. That password is
held only in the encrypted keystore, so a restarted app can still finish; the
card store persists whether one is held, never the password. It is removed once
a login succeeds, is refused or finds the account locked, on logout and on a
fresh sign-up.

Baanx counts every login that yields no session as a failed attempt and locks
the account after repeated ones, so a credential call never runs in a loop.
`loginAttempts` (counted per app run, rules in
`packages/card/src/models/login-attempts.ts`) allows two automatic logins per
onboarding session, at least two minutes after the previous login of any kind.
The first runs on the verdict; a login that answers with a `phase` but no
token, or fails for a reason that is not the user's, is `not-ready`. From then
on the app only watches the onboarding record, which costs no credentials, and
makes the second and last automatic login when the record says the account
exists (phase `ACCOUNT`, or the record no longer resolves). Meanwhile the
checklist says the account is being set up (after about ten minutes, that it
is taking longer than usual, with the support link) and offers "Try again",
one login per tap within the same spacing. A sign-in that returns a phase
counts as a login too. A locked answer (a 423, or a 403 whose message says
"locked" or carries the support address) stops every retry and
shows the locked message on the checklist and the sign-in screen.

Only a refused password or a 2FA request sends the user to sign-in, with the
email prefilled and a `finishesRegistration` flag; that flag is the only way a
sign-in links the consent set stashed on this device, so a stash left by an
abandoned sign-up is never bound to another account.

Sumsub returns users to `https://perawallet.app/qr/perawallet/app/cards?path=onboarding-status`
(configured on Baanx's side). That cards deeplink reopens the checklist while
an onboarding is in progress on the device, the card home once it is complete,
and the intro otherwise; any other cards path keeps opening the intro.

Eligible countries, US states and the `{ key, name }` option lists come from
`GET /v1/auth/settings`, so they change without a release. Option names are
Baanx's English strings, shown verbatim in every locale. US residents also
enter their SSN; Baanx takes the nine digits without separators.

## Funding

Chosen on the setup checklist, and switchable afterwards:

- `MANUAL`: the user tops the card up themselves. Add Funds with a non-USDC
  asset swaps it in the linked account first; the DEX pays the swapper and its
  groups are pre-signed, so the deposit cannot join them. The screen waits for
  the USDC to land and deposits exactly the credited amount.
  A deposit that was sent but not seen to land is reported as unconfirmed, never
  as failed. Running it again settles that transaction first, through the
  submission ledger, and sends a new one only once the first landed as a
  different amount, was refused at submit or expired without landing. One node
  dropping it settles nothing. Until then another amount is refused as not sent.
  Withdrawals follow the same rule (`useSubmitAndConfirmMutation`).
- `AUTO` (AutoDraw): a delegated LogicSig lets Baanx draw from the connected
  account, never more than the card debit in the same group. Neither the program
  nor Baanx sets a per-payment maximum; Baanx enforces daily, weekly and lifetime
  spending limits per user tier (`GET /v1/user/limits`), which the app doesn't
  read. That is why the consent copy names no figure.

Delegation runs entirely through Baanx; the app never calls the delegation
service directly. Creating a card ends with
`POST /v1/delegation/algorand/post-approval`, which registers the funding
wallet. That call is bound to a token from `GET /v1/delegation/token`: the
token is single-use and valid ~10 minutes, and its nonce must be inside the
signed ownership payload, so the proof is built after the token is fetched and
a retry needs a fresh pair. AutoDraw additionally registers the signed LogicSig
once per wallet and currency via
`POST /v1/delegation/algorand/delegator-lsig`.

Registered wallets come from `GET /v1/wallet/external`. An allowance of 0 means
the delegation is inactive, which is how a revoked AutoDraw presents.
A killswitch app (ARC-56) can disable AutoDraw independently of the delegation.

### AutoDraw integrity

The delegated program is pinned twice. Both checks fail closed in every
environment, because staging builds sign real keys too:

- The vendored template
  (`packages/chain-algorand/src/card/escrow/autodraw-teal.ts`) must hash to
  `CARD_AUTODRAW_TEMPLATE_HASH`, one SHA-256 for every network. It is
  checked by `pnpm check:autodraw-hash` in every build (inside `pnpm build`
  and `build:packages`, and as its own step in the extension build), and again
  by `verifyAutoDrawTealTemplate` before the user signs.
- The algod-compiled program must hash to the network's
  `*_CARD_AUTODRAW_PROGRAM_HASH` (`verifyAutoDrawProgram`). This one depends on
  the app ids and genesis hash, and is the only check that covers a node
  returning different bytes than the source it was given.

Both pins are Bitrise secrets baked in by `tools/dev/generate-config.sh`, never
remote config, so a change to the repo cannot supply its own expected value.
Changing the template or redeploying a card app means running
`pnpm check:autodraw-hash --print` and updating the matching secrets in the same
change. A stale template pin fails the build; a stale program pin only shows on
the device, as Auto Funding failing closed. The mainnet app ids and program
hash may all be left empty, but `tools/dev/validate-env.sh` fails a release
build that sets only some of them.

## Credits

Two Baanx-held balances sit beside the card and share one contract
(`GET /v1/wallet/{reward|credit}`, plus `withdraw-estimation` and `withdraw`):

- **Rewards** (`reward`): earned on purchases. The user-facing word is always
  "Rewards"; US stablecoin rules forbid calling it cashback.
- **Refunds** (`credit`): when a merchant refunds a card purchase the money lands
  here, not back on the card. Baanx cannot push crypto to a user in every
  jurisdiction, so the payout has to be user-initiated. Baanx draws this balance
  first when the card is used, so it is spendable without a claim; rewards are
  not until claimed.

Both wallets answer 404 until the first credit, which the client treats as an
empty balance. The claim flow, screens and query keys are parametrized by
`CardWalletKind`; per-kind copy and artwork live in
`apps/mobile/src/modules/card/utils/cardWalletPresentation.ts`.

## Session and secrets

- `POST /v1/auth/login` returns a 6-hour access token used _only_ to complete
  the OAuth authorize step. It is never persisted.
- The durable pair comes from the token exchange; the 7-day refresh token is
  exchanged on a 401 to keep the user signed in.
- Both durable tokens live only in the encrypted KMS keystore. They are
  read on demand, never cached in app memory, and the decoded byte buffers are
  zeroed after use.
- Tokens are kept per network and only ever sent to the one that issued them. Switching networks
  keeps each session; signing out clears all of them.

## Feature gate

Card entry points are gated on remote config (`useIsPeraCardEnabled`) _and_
route capabilities. A card deeplink reaching a build with the flag off is a deliberate no-op; see
`useDeepLink`.

## Add to Wallet (push provisioning)

The native Add to Apple/Google Wallet flow (`useAddCardToWallet`, via
`@expensify/react-native-wallet`) is scaffolded but dormant: it needs the
`enable_card_push_provisioning` flag _and_ a device-level availability check
that stays false until Pera holds the Apple In-App Provisioning entitlement
and the Google TapAndPay allowlisting. Until then, and whenever the native flow
can't complete, every entry point falls back to the manual
`WalletInstructionsSheet`.

- The native calls live behind `getProvider().walletProvisioning`
  (implemented in `extensions/platform-react-native`, permanently unavailable
  on `platform-chrome`); the availability/status queries are package hooks
  (`useWalletProvisioningAvailabilityQuery` / `useWalletProvisioningStatusQuery`
  in `packages/card`).
- The Baanx provisioning-payload endpoints don't exist yet;
  `modules/card/utils/provisioningPayload.ts` rejects, which routes to the
  fallback. Implement it (plus the backend proxy) once accreditation lands.
- The RN service loads the library lazily: it constructs a NativeEventEmitter
  at import time, which crashes iOS at boot on any binary without the RNWallet
  TurboModule, such as a dev client built before this dependency. Old dev
  clients therefore still boot and simply report unavailable; rebuild
  (pod install) only when you need the native flow.
- Do not add the library's Expo config plugin to `app.config.js`: its
  default injects the Apple Pay provisioning entitlement on prebuild, which
  breaks code signing until Apple grants the entitlement.
- The library is excluded from Android autolinking
  (`expo.autolinking.android.exclude` in `apps/mobile/package.json`). Its
  `android/build.gradle` declares `com.google.android.gms:play-services-tapandpay:+`,
  which Google publishes only in the private Maven repo it opens to allowlisted
  push-provisioning issuers, so every Android build (debug included) fails to
  resolve `releaseRuntimeClasspath` while the module is linked. Excluding it is
  what keeps the feature dormant rather than build-breaking; the JS side already
  degrades, since the library's `TurboModuleRegistry.getEnforcing` failure makes
  every call reject and `RNWalletProvisioningService` reports unavailable.
  Drop the exclusion once TapAndPay allowlisting lands and the private repo
  (with credentials) is added to the generated Gradle config via a config plugin.

## Tests

The integration specs in `apps/mobile/src/__integration__/` cover the
flow end to end (`card-onboarding-*`, `card-frozen`, `card-withdraw`,
`card-funding-type-switch`, `gift-card`). Start there before changing a flow.
