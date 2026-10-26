# Device end-to-end tests

One Robot Framework suite runs on Android and iOS. Scenarios and shared keywords live in `tests/`
and `resources/`; everything that differs by platform (session capabilities, deeplink delivery,
sheet dismissal, tab selectors) lives in `resources/platforms/`. A test never branches on the
platform: add the difference to both adapters instead.

The extension's Paste a Link flow is covered in [the Playwright deeplink spec](../apps/browser/e2e/deeplinks.spec.ts).
[COVERAGE.md](COVERAGE.md) maps each app flow to the scenarios that prove it, and says why a flow has none.
[MANUAL.md](MANUAL.md) is the per-release checklist for the flows that cannot run on a device.

Locate a view by its testID with `tid=<id>` (`resources/libraries/PeraAppiumLibrary.py`). Android
resolves it natively; iOS keeps an XPath lookup, the only one WDA makes wait for animations to
finish. Write XPath yourself only for what a testID cannot say: prefixes, siblings, text and
several IDs at once.

## Fixtures

Each case starts from a named app state loaded through
`perawallet://app/dev/e2e-fixture?name=<fixture>`, so any case can run or retry alone. The hook
is compiled into a bundle only when `E2E_FIXTURES=1` is set at bundle time, and Metro refuses to
build a production bundle with it (`apps/mobile/metro-build-gates.js`). In every other build the
link falls through to Home.

The fixture hook accepts a fixture name, never data. It refuses the URL from in-app sources (QR
scan, webview, banner, push), and never creates accounts or handles key material; wallet creation
stays a UI journey in `Start Pera With Wallet`. The two Pera 6 fixtures below only ask the native
migration simulator to write its fixed data, so no key material passes through JS either.

The build is the security boundary, not the link source: in an E2E build any web page in the
system browser or any other installed app can fire the link and replace contacts. Build E2E
bundles only for test devices, never on a lane that uploads to TestFlight, Firebase or a store.
Fixtures also flow into Cloud Backup if it is on, so keep test wallets off real backup accounts.

Fixture names and their data are defined in
`apps/mobile/src/modules/deeplink/handlers/useE2eFixtureDeeplink.ts`, and
`resources/contacts.resource` mirrors the values the tests assert on. Change both together.

`history-look-alike` replaces contacts with the `contacts-one` contact and plants a zero-value payment
from a look-alike of it into the selected account's History and `history-clear` drops that account's cached History again, so
only the suite wallet should load them. Both land on Home.

`testnet` and `mainnet` switch every chain to its default test or live network and leave the screen
as it is. They are the only fixtures that act before a wallet exists, so an import from Welcome can
find accounts that only exist on testnet. Remove All Accounts restores the build's default network.

`pera6-import` and `pera6-reset` also act with no wallet. The first plants the migration simulator's
Pera 6 data (the same as Settings > Developer > Migration Viewer > Simulator, with its defaults) and
turns the `pera_7_migration` flag override on; the next cold start then meets the import splash, as a
Pera 6 upgrader does. `tests/migration.robot` drives it. `pera6-reset` removes the data and the
override. The fixture traces `fixture:pera6-import`, with `:unavailable` for a build without the
migration dev tools and `:failed` when the native write threw. The simulator needs the build's bundle
id in `LegacyMigrationConstants.legacyAppGroupByBundleId` on iOS, which the E2E build's
(`com.algorandllc.perarn.staging`) lacks, so the suite skips on iOS (`${PERA6_SUPPORTED}` in
`resources/platforms/ios.resource`) until the map covers it.

## Funded fixtures

Cases tagged `needs-funded` read a wallet from the environment and skip when it is unset, except
`walletconnect.evm.transfer-review`, which does not import one yet and stays `wip`.
`run.sh` and `browserstack.sh` leave them out unless `E2E_FUNDED=1`. Sends go back to the
sending address and most cases only read balances or stop before signing. The exception is backup:
an imported phrase counts as backed up, so each of its funded cases creates a wallet and pays it
0.1 ALGO from the treasury (`MNEMONIC_25_WORD`), about 0.4 testnet ALGO a run.

| Variables                                                                  | Network                         | What the wallet needs                                                                                                                                                      | Suites                                              |
| -------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `E2E_FUNDED_MNEMONIC`, `E2E_FUNDED_ADDRESS`                                | Algorand testnet                | 24-word Universal wallet; its first account (the address) holds a few ALGO. The nightly takes them from `E2E_FUNDED_MNEMONIC_<PLATFORM>` / `E2E_FUNDED_ADDRESS_<PLATFORM>` | send_receive, transactions, assets, accounts, rekey |
| `MNEMONIC_24_WORD`                                                         | Algorand testnet                | 24-word Universal wallet whose first account is funded                                                                                                                     | onboarding                                          |
| `MNEMONIC_25_WORD`                                                         | Algorand testnet                | funded algo25 account; also the treasury that funds the wallets backup creates                                                                                             | onboarding, backup                                  |
| `MNEMONIC_24_REKEYED_ACCOUNT`                                              | Algorand testnet                | 24-word Universal wallet with another account rekeyed to it                                                                                                                | onboarding                                          |
| `MNEMONIC_24_KEY_LIMIT`                                                    | Algorand testnet                | 24-word Universal wallet funded at key indexes 0, 5, 10 and 15 of its first account                                                                                        | onboarding                                          |
| `MNEMONIC_24_ACCOUNT_LIMIT`                                                | Algorand testnet                | 24-word Universal wallet funded at key 0 of accounts 0, 5 ... 45                                                                                                           | onboarding                                          |
| `E2E_REKEY_AUTH_MNEMONIC`, `E2E_REKEY_AUTH_ADDRESS`, `E2E_REKEYED_ADDRESS` | Algorand testnet                | the auth account, and the address rekeyed to it                                                                                                                            | rekey                                               |
| `PERA_E2E_SWAP_MNEMONIC`                                                   | Algorand and Ethereum mainnet   | ALGO for 0.1 ALGO quotes; its Ethereum account holds an ERC-20 (1 USDC is enough, no ETH)                                                                                  | swap, swap-evm                                      |
| `E2E_ETHEREUM_FUNDED_MNEMONIC`                                             | Sepolia                         | see [Ethereum](#ethereum); the nightly takes it from `E2E_ETHEREUM_FUNDED_MNEMONIC_<PLATFORM>`                                                                             | ethereum                                            |
| `E2E_EVM_HISTORY_ADDRESS`                                                  | Sepolia and three more testnets | a public checksummed (EIP-55) 0x address, watched, never imported; see [Ethereum](#ethereum)                                                                               | ethereum                                            |

`node e2e/tools/testnet_fixtures.mjs generate <file>` creates every testnet wallet above with the
app's own derivation and prints the one treasury address to fund from a faucet; `fund <file>` then
spreads ALGO from it and sets up both rekeys. Keep the file outside the repo, and load it with
`set -a; . <file>; set +a` before `E2E_FUNDED=1 tools/run.sh`.

The two discovery-limit wallets exist so an import walk reaches its index limits (20 key indexes, 50
account indexes): `fund` pays 4 and 10 addresses of them, about 2.8 testnet ALGO, which is why the
treasury needs 16 ALGO. Their cases skip until the variables are set. `generate` refuses an existing file, so
to add them to one made earlier, run it into a new file and copy the two lines across before `fund`.

### Test coins only

BrowserStack's session video shows a recovery phrase as it is typed, and the CI secrets are read by
every workflow run. Every wallet `testnet_fixtures.mjs` creates must only ever hold TestNet ALGO and
Sepolia ETH. Never import one of them into a real wallet, never fund one on mainnet, and never reuse
a phrase from a real wallet in a secret.

### Turning the sends on in the nightly

`generate` also writes one Algorand wallet and one Sepolia wallet per platform
(`E2E_FUNDED_MNEMONIC_<ANDROID|IOS>`, `E2E_FUNDED_ADDRESS_<ANDROID|IOS>`,
`E2E_ETHEREUM_FUNDED_MNEMONIC_<ANDROID|IOS>`), because both platforms run at once and a shared sender
would race. Setting it up is manual:

1. `node e2e/tools/testnet_fixtures.mjs generate <file>` with `<file>` outside the repo, fund the
   printed treasury address from a TestNet faucet, then `fund <file>`.
2. Fund the three printed Sepolia addresses from a Sepolia faucet.
3. Store the six per-platform values above as repository secrets of the same names.
4. Pass them to the "Run the suite" step of `.github/workflows/e2e-browserstack.yml`, map the
   platform's pair onto `E2E_FUNDED_MNEMONIC` and `E2E_FUNDED_ADDRESS` the way the Sepolia secret
   already is, and set `E2E_FUNDED: 1`. With it set, the run stops when either value is empty, so a
   missing secret cannot pass as skipped sends.

`ethereum.send.sepolia` needs only steps 2 and 3 plus the workflow's existing Sepolia mapping. A funded
case also needs `excludefromci` removed from its tag line: that tag is the per-case switch, and
`E2E_FUNDED=1` alone runs nothing new. Remove it after the case has passed on a device on both
platforms, starting with `send.execute.testnet`, then `send.confirm.reach`, then the read-only send cases.

Onboarding loads the `testnet` fixture before importing these phrases, backup before funding the
wallet it creates, and rekey before importing its accounts. The swap wallet is the only one holding real funds: swap providers quote on
mainnet only. Keep it local, since a cloud session video shows the phrase as it is typed; only
`PERA_E2E_SWAP_ALLOW_SPEND=1` lets a case spend from it.

## Running

Build the app with the hook in release mode on both platforms (no dev client, Metro or dev menu,
and the navigation trace reaches the device log), then point the suite at a device through Appium:

Use `e2e/tools/run.sh <android|ios>`: it runs from a snapshot of `tests/` and `resources/`,
so editing the suite while a pass is in flight cannot change what that pass executes. Robot
reads a resource file when its suite starts, so a mid-run edit reaches the suites after it and
not the ones before, and the failures that follow belong to neither version of the file.
Both runners retain the snapshot under the results directory's `suite-snapshot/`, so a failed
run can be reproduced after editing the working tree. Default result directories are unique;
`E2E_RESULTS_DIR` chooses an explicit, empty directory and `E2E_VENV` chooses a harness venv.
Each test has a five-minute timeout; override it with `E2E_TEST_TIMEOUT="10 minutes"` or Robot's
`--variable E2E_TEST_TIMEOUT:"10 minutes"` for longer journeys.

```sh
pip install -r e2e/requirements.txt
(cd apps/mobile/android && E2E_FIXTURES=1 APP_ENV=development ./gradlew assembleRelease)
(cd apps/mobile && E2E_FIXTURES=1 APP_ENV=development npx expo run:ios --configuration Release --device <simulator-udid> --no-bundler)
appium &                                     # the suite talks to a device through this
ANDROID_UDID=emulator-5554 E2E_RESULTS_DIR=e2e/results/android e2e/tools/run.sh android
IOS_UDID=<simulator-udid>  E2E_RESULTS_DIR=e2e/results/ios     e2e/tools/run.sh ios
python e2e/tools/parity.py e2e/results/android/output.xml e2e/results/ios/output.xml
python e2e/tools/flow_diff.py e2e/results/android/nav-flows.json e2e/results/ios/nav-flows.json
```

- Run Appium 3.5.2 with UiAutomator2 8.1.1 and XCUITest 12.0.0, the versions BrowserStack runs for
  the `appiumVersion` in `browserstack-<platform>.yml`, so a case behaves the same on both.
- Keep the device at its default font and display size. A larger one pushes rows below the fold,
  where UiAutomator does not report them until scrolled to.

`SUITE=contacts` runs one suite instead of all of them.

- Start Appium first. If a local Appium session cannot open, `run.sh` stops the pass and writes the
  error to `.incomplete` beside the Robot output. A device that disappears mid-pass can also produce
  driver or suite setup failures. Treat these runs as incomplete and keep their reports when retrying.

- Set `APP_ENV` explicitly: a local `.env.local` may say `production`, and Metro refuses to bundle
  the hook for production.
- Build iOS through `expo run:ios`: an unsigned `xcodebuild` (`CODE_SIGNING_ALLOWED=NO`) drops the
  keychain entitlements and the app hangs on its splash screen.
- A dev client also works: pass `--variable IOS_DEV_CLIENT_URL:<its exp+... link>` so relaunches
  reconnect to Metro. Its `console.log` goes to Metro only, so the navigation trace is empty there.

Adapters read `APPIUM_URL`, `ANDROID_UDID`, `ANDROID_PACKAGE`, `ANDROID_SYSTEM_PORT`, `IOS_UDID`,
`IOS_WDA_PORT`, `IOS_BUNDLE_ID` and `IOS_DEV_CLIENT_URL` as Robot variables
(`--variable NAME:value`). Several devices can run at once: give each Android device its own
`ANDROID_SYSTEM_PORT` and each simulator its own `IOS_WDA_PORT`. `run.sh` takes a free port for
each run unless the environment names one: a run killed mid-way leaves its UiAutomator2 server or
WebDriverAgent on the adapter's default port, which otherwise fails every suite of the next run. Credentials for a device cloud go
in the CI secret store and reach the run as environment variables; never commit them here.

### Physical iPhone

With the signed fixture build installed on a test iPhone, enable Developer Mode and UI Automation,
then keep the phone unlocked while XCTest starts. For USB, configure Appium's default capabilities
with `appium:xcodeOrgId`, `appium:xcodeSigningId` and `appium:updatedWDABundleId` as needed for your
provisioned WebDriverAgent. Pass `IOS_WDA_REMOTE_PORT` when WDA listens on a custom device port.

When WebDriverAgent is already running on the phone and reachable over the local network, use its
URL and the phone's OS version to start the same suite without Appium's USB forwarding:

```sh
IOS_UDID=<iphone-udid> IOS_BUNDLE_ID=<test-bundle-id> IOS_PLATFORM_VERSION=<ios-version> \
  IOS_WDA_URL=http://<iphone-address>:8100 e2e/tools/run.sh ios
```

The iOS camera-permission case requires a simulator. The biometric-unlock case needs a Secure
Enclave, and XCUITest can inject biometric matches only on simulators, so that case skips on iOS.
On LAN, WebDriverAgent can keep driving the UI when USB trace reads are unavailable. The suite
falls back to a fixed fixture wait, and resumes waiting for navigation snapshots once trace access
returns.

## BrowserStack

`e2e/tools/browserstack.sh <android|ios> <bs:// app id, .apk or .ipa> [robot args]` runs the suite on
BrowserStack App Automate with the device and options in `browserstack-<platform>.yml`. It needs
`BROWSERSTACK_USERNAME`, `BROWSERSTACK_ACCESS_KEY` and a venv from `requirements-browserstack.lock`;
an `.ipa` must be patched by `tools/qa/patch-ipa-for-browserstack.sh` first.

- Each planned job runs in its own SDK process: the SDK kills any process at one hour whatever
  `--processtimeout` says, and every case left in it then reports an error. Job budgets below are
  duration estimates, not a replacement for the test timeouts or the SDK's process limit.
- Robot filters suites before opening cloud sessions. A selected suite with no result fails the
  run even if the other suites pass; `.incomplete` keeps the release gate from accepting partial
  results. Each run requires an empty results directory so stale XML cannot count as a pass.
  `selection.json` records the selected scenarios; each must appear exactly once in the results,
  catching an SDK process that stops midway through a suite.
- The verdict comes from the result files (`tools/qa/smoke-verdict.sh`), not the SDK's exit code,
  which has reported success for a failed run.
- Cases tagged `device-shell` need `adb` or `simctl` on the machine that runs Robot. A cloud device
  is not attached to it, so those cases run only locally.
- An `.apk` or `.ipa` is uploaded under a custom id derived from its content, so a later run with the
  same file reuses the upload instead of sending it again.
- `E2E_PARALLEL=<n>` runs n jobs at once. The plan's parallel limit is
  shared by every run on the account, the release smoke gates included: past it sessions queue, and
  past the queue they are refused.
- `E2E_DEVICE="<device name>@<os version>"`, spelled as BrowserStack's device list spells them, runs
  on another device than the one in `browserstack-<platform>.yml`.
- Failure screenshots are embedded in `log.html`; the session's Appium and device logs are on its
  BrowserStack dashboard page.

The release smoke gate (`tools/qa/smoke-test.sh`) runs the `release-gate` case this way, and the
"E2E / BrowserStack" workflow runs the whole suite against uploaded E2E builds.

## Ownership and alerts

<!-- Placeholders: fill these in once the owner is decided. -->

- Suite owner: TBD (a developer, or QA with developer support)
- Restarts the nightly when it breaks: TBD
- QA's part: TBD (triaging the nightly report each morning into tickets, or also writing cases)

A run of "E2E / BrowserStack" that is not green in every job, one that died at the config check
included, posts a card to the team channel through `tools/qa/notify-e2e-failure.sh`. The card
belongs to the workflow itself: the Bitrise nightly card (`ci/jobs/notify.sh`) only reports the
Bitrise builds, so it never sees a failure in the GitHub run. The script decides from the job
results alone and fails when `SLACK_WEBHOOK_URL` is missing, so a broken alert path shows up as a
red job instead of silence.

## Adaptive scheduling and warm sessions

The runner selects scenarios first, then plans their execution. Scheduling never skips a selected
scenario: the final XML must contain every selected identity exactly once, regardless of job layout.
`plan.json` records job boundaries and estimates alongside the original `selection.json`.

- Jobs start longest first, using the median of the last five successful timing samples per
  scenario. Android, iOS and device overrides have separate timing contexts. Missing or corrupt
  history falls back to 45 seconds per test plus 90 seconds per suite setup/teardown; these defaults
  are estimates, not benchmark results. Failed, skipped and near-zero test samples are excluded.
- `E2E_JOB_SECONDS=900` sets the target job duration, with a maximum target of 1800 seconds to leave
  headroom under the SDK limit. Swap and Multisig can split into independent case groups. Every
  group retains the original suite setup/teardown, and cases stay in their original order.
  Other suites, and individual cases larger than the target, stay intact and are marked over budget.
- `E2E_SESSION_REUSE=1` experimentally packs compatible small suites into warm jobs. The allowlist in
  `e2e/tools/schedule.py` covers assets, card, discover, onramp, send/receive and transactions; the
  assets, send/receive and transactions suites import the funded account. All other suites remain
  isolated, including PIN/security, preferences, backup and account creation.
  Reuse is off by default pending real device validation.
- Warm jobs use [Pabot's chunk mode](https://docs.robotframework.org/docs/parallel) so their suites
  execute in the same Robot process. They retain the Appium session and wallet, while each scenario
  still enters through its own fixture/home setup. The first suite launches normally; the job
  closes its session at the end. A failed suite closes its session immediately so the next suite
  launches normally instead of inheriting a possibly broken session.
- `.cache/timings-<platform>.json` is a timing cache, never a result cache. CI restores and saves it
  between runs. `run-metrics.json` and `run-metrics.md` record actual job wall times and overall
  scheduler wall time; the workflow also puts the table in its job summary. SDK wall time includes
  allocation/startup and must not be presented as billed device time.

Preview a plan without devices, cloud credentials or uploads:

```sh
E2E_PARALLEL=2 e2e/tools/plan.sh android
E2E_PARALLEL=2 E2E_SESSION_REUSE=1 e2e/tools/plan.sh android --include cardORdiscover
```

The workflow's `profile` picks what runs: `full` is the normal cloud selection, `critical` the p0 journeys,
`core`, `money` and `secrets` one [smoke batch](#smoke-batches), and `affected` only the flows the branch changes.
Only `full` takes a custom `include`: Robot joins several includes with OR, so a second one would broaden a batch
instead of narrowing it. The release smoke gate still selects its one `release-gate` journey.

The nightly run is started by Bitrise, not by the workflow's own schedule: the `nightly-builds` pipeline
builds an E2E app per platform (`android-e2e`, `ios-e2e`; staging with `E2E_FIXTURES=1`, never
distributed), uploads each to BrowserStack and `dispatch-e2e` starts this workflow with the two
`bs://` ids and `profile=full`. A platform whose build failed is left out and the card shows it red.
The workflow can also be called with `android_app` and/or `ios_app` by hand or from another workflow,
and it does not test an old build on every source push.

Compare cold and warm runs against the same app IDs, devices and selected scenarios before enabling
reuse by default. Compare both elapsed time and failures; a quicker run with missing scenarios is
always rejected by the result verifier.

## Smoke batches

A batch is a Robot tag on existing scenarios, so any runner takes it as `--include`, and a scenario can sit in two.

| Batch    | Tag             | What belongs in it                                                                                      |
| -------- | --------------- | ------------------------------------------------------------------------------------------------------- |
| Core     | `smoke-core`    | what most people open: creating a wallet, Home and its tabs, history, a relaunch, unlocking             |
| Money    | `smoke-money`   | anything that moves value or tells the user how much and to whom: receive, send, swap, opt-in, rekey    |
| Secrets  | `smoke-secrets` | anything that shows, stores, imports or wipes a key or a PIN, and every path that could lose an account |
| Affected | none            | the flows a branch changes, worked out from its diff ([below](#which-flows-a-change-affects))           |

```sh
e2e/tools/run.sh android --include smoke-core
E2E_FUNDED=1 e2e/tools/run.sh android --include smoke-money      # adds the cases that send, swap and opt in
e2e/tools/run.sh android --include "$(python3 e2e/tools/affected_flows.py --format include)"
```

- **Without a funded wallet the money batch moves no money.** It proves quotes, reviews, fees and refusals; the cases
  that sign and submit need `E2E_FUNDED=1` and the wallets in [Funded fixtures](#funded-fixtures), and the swap also
  `PERA_E2E_SWAP_ALLOW_SPEND=1`. BrowserStack leaves them out while they carry `excludefromci`. The Sepolia send is the
  exception: it runs whenever `E2E_ETHEREUM_FUNDED_MNEMONIC` is set.
- **Read `left-out.md` before calling a batch green.** Each run lists there, and in its output, the scenarios its tags
  asked for but its excludes dropped, and those that skipped, with the reason.
- The secrets batch does not cover screenshot protection. Every E2E build turns it off, because Appium cannot drive a
  protected screen, so `device.capture-protection.passphrase` needs a build with it on.
- `affected` needs an app built from the branch. Bitrise refuses to build a commit that is not on main or a support
  branch, so build it locally and run it on a device, or upload it and start the workflow on the branch with its `bs://` id.
- Keep a batch small: replace a case rather than add one. `slow` and `wip` cases cannot join: every runner
  excludes the first and BrowserStack the second. `test_smoke_batches.py` holds both rules.

## Which flows a change affects

`python3 e2e/tools/affected_flows.py` maps the files changed since `origin/main` (or `--files -`,
one path per line) onto the suites in `tests/`. A path counts three ways, from the most exact to the coarsest:
a testID the changed source declares that a suite locates; the app module or package the path belongs to (the
tables in the script); and paths every screen depends on (navigation, bootstrap, native projects, the harness
itself). An unmapped runtime path counts as shared until it gets a mapping.

- The changed area's own suite runs in full, and so do the suites of a path that reaches only a few. Other suites the
  change touches run their smoke cases, or every case when none of those can run unattended.
- A shared path runs the three smoke batches, not the whole suite: that is the nightly's job. A change that sweeps
  across many areas runs only smoke cases for the same reason, plus the suites that have none.
- English text selects a suite only when a scenario reads the old wording. Other languages, `.web` files, code only
  the extension loads, docs and unit tests select nothing.

The pre-merge CI posts the result on every pull request, so the reviewer sees which device flows to
run before merging; `--format json` feeds a script and `--format include` a runner. When a module or package gets a
suite, or a suite starts covering a new module, extend the tables in the script and its test.
Pass `--base <ref>` with `--files` to include testIDs removed or renamed since that ref. CI includes
both sides of a file rename and reads the PR base revision, so deleted source still selects its flows.
A new scenario needs its row in [COVERAGE.md](COVERAGE.md); `test_suite_contracts.py` fails without it.

## WalletConnect: ARC-60 requests

`tests/walletconnect.robot` talks to a dApp harness that is started outside the suite and reached at
`WC_HARNESS_URL`; it is not in this repo. The two ARC-60 cases need a route the harness does not serve
yet, so they carry `wip` and skip on a 404:

- `POST /sign-arc60` sends one `algo_signData` request for the connected account whose payload is the ARC-60
  object (base64 SIWA `data`, `signer`, `domain` equal to the harness's site, `authenticatorData` starting
  with `sha256(domain)`, `metadata.scope` and `encoding`). The array payload behind `/sign-arbitrary` opens the
  arbitrary-data sheet instead, so it can't stand in.
- The session must hold the `algo_signData` permission, or the wallet refuses the request and no sheet opens.
- It answers at once and the outcome lands in `/sign-result`, as for the other sign routes.

Both cases sign authentication data only, so they never move funds.

## Ethereum

`tests/ethereum.robot` runs in the nightly pool: a committed seed must derive the expected 0x address, and a
Sepolia self-send must reach History as pending and then confirmed.

- The build must be a staging E2E build that ships Ethereum (`CHAINS` and the `ETHEREUM_*` variables, as in
  the staging jobs of `ci/pipelines.yml`). On an Algorand-only build the cases skip with the reason. Only
  the account sheet tells, so the first case still imports its seed before skipping unless an earlier case
  in the run already found no Ethereum; pass `--exclude ethereum` to the runner to save that import.
- The send case needs one dedicated Universal wallet per platform, its first account holding Sepolia ETH, in
  the `E2E_ETHEREUM_FUNDED_MNEMONIC_ANDROID` and `E2E_ETHEREUM_FUNDED_MNEMONIC_IOS` secrets. Without the
  secret the case skips and shows as skipped in the report.
- BrowserStack's session video shows the phrase as it is typed, so these wallets hold Sepolia ETH only.
- `accounts.nfts.evm.*` and `accounts.watch.ens-name` in `tests/accounts.robot` watch public mainnet accounts and
  need no funds or secrets. They assert that an NFT row exists, that the first one opens a detail screen whose
  "Show on" row shows the chain's explorer domain (the screen has no chain name, and with one NFT network the tab
  has no chip row to say which chain the rows are on), and that the account an ENS name points at is listed,
  never counts. The Ethereum address is confirmed on a public indexer. The Polygon and Arbitrum
  addresses are the watch accounts QA reported as holding NFTs and are not confirmed from a public source, so
  a failure there can mean the address changed hands. They also fail while the app serves no NFTs on those
  chains, so the Polygon and Arbitrum cases carry `excludefromci` until it does.
- `accounts.network-chips.*` in `tests/accounts.robot` watch a public 0x address on mainnet and read each
  network chip's native row, so they need a build that ships Ethereum and a backend that serves prices. The
  required chips (Ethereum and Base) assert a non-zero amount and a dollar value, never exact figures. Any
  other chip the address earns, which varies with its live activity, only has to be free of the `---`
  placeholder. A chip scrolled out of the row is reached by swiping the row, the same way on both platforms.
  They skip on an Algorand-only build.
- `onboarding.import.private-key` needs the same Ethereum build, since Ethereum is the chain that imports a raw
  key. It types a published Hardhat key that holds no funds and skips on an Algorand-only build.
- The send review cases (`ethereum.send-review.*`) need no funds and no secret. Each creates a wallet, opens a
  zero-value `ethereum:<address>@<chain id>` link, which enables Base, Arbitrum or Polygon on the account and
  opens Send past the empty asset list, and reads network, coin, fee and Total off the review. The amount is
  zero, so Total must equal the fee. They stop before the slider and need `base`, `arbitrum` and `polygon` in the
  build's `CHAINS`, and skip on an Algorand-only build only once an earlier case in the run has found no Ethereum (run
  alone they fail instead); the fee is read from the chain's public RPC, so an RPC outage fails them.
- The speed up and cancel cases (`ethereum.replace.*`, `needs-funded excludefromci`) use the same funded wallet.
  Each sends to itself at the Slow fee, the longest pending window the send review offers since it has no
  custom fee, then replaces the pending send from History. They spend gas twice per run, and skip when the send
  confirmed before the row could be replaced, including when it confirms while the replacement is being signed.
  Otherwise the original's row must end up reading Replaced.
- The history cases (`ethereum.history.*`) watch the 0x address in `E2E_EVM_HISTORY_ADDRESS` on Sepolia, Base
  Sepolia, Arbitrum Sepolia and Polygon Amoy in turn, open History for that network, then open the newest
  transactions until one shows a fee and read status, network, hash, fee and explorer link off its detail. They read
  structure, never values. They need `base`, `arbitrum` and `polygon` in the build's `CHAINS` (a build without one fails in Developer Mode, where the radio is missing). The address, checksummed, needs history on all four networks and an outgoing transaction among its
  newest five on each (a receive has no fee row). They need no key, carry `needs-funded excludefromci` and
  skip without the variable. Promoting them to the nightly means passing the variable through the workflow.
- Sepolia rather than the fake EVM node: a cloud device cannot reach a node on the CI runner, and mined
  history comes from the backend, which never sees a local node's transactions.

### Swap on Ethereum

`tests/swap_evm.robot` picks ETH to USDC on Ethereum mainnet and reads the quote and the confirmation. It never
slides to confirm (`e2e/tools/test_swap_evm_never_signs.py` fails if a case could). Providers quote on mainnet only.

- The quote cases import the test-vector wallet from `ethereum.resource`, which holds nothing: a quote does not
  read the balance, and the Swap button stays disabled.
- The confirmation opens only from an enabled Swap button, so `swap.evm.confirm-details` imports the swap wallet
  (`PERA_E2E_SWAP_MNEMONIC`) and pays its Ethereum ERC-20 (USDC). It skips without that wallet or token.
- Cases skip on a build without Ethereum, when swap is not offered on it, and when the router has no quote.
- Every case carries `excludefromci` until it has passed on a device on both platforms. Base is not covered yet.

## WalletConnect harness

`tests/walletconnect.robot` drives the wallet from a host-side dApp harness started outside the suite and
reached at `WC_HARNESS_URL`. The harness is not in this repository, and the file is `excludefromci`, so the
nightly never runs it. Routes the cases call:

- Algorand (WalletConnect v1): `/uri`, `/status`, `/sign-result`, and the requests `/sign`, `/sign-arbitrary`
  and `/sign-group`, each posted with the network as the body.
- EVM (WalletConnect v2, eip155): `POST /evm/uri` with `{"chain": "<id>"}` answers `{"uri": "wc:..."}` for a
  session that requires that chain, and `POST /evm/send-transaction` with `{"chain": "<id>", "network":
  "mainnet|testnet", "value": "<wei>"}` sends a transaction request on it, a self transfer, with `value`
  optional and `0` meaning an amount-less one. Chain ids are the app's own (`ethereum`, `base`, `polygon`).
  A harness that answers 404 to either route makes the EVM cases skip.

`walletconnect.evm.transfer-review` needs a funded EVM account but does not import one yet (it uses the suite's
fresh wallet on the harness's mainnet), so it keeps `wip` until it does. The Polygon case
(`walletconnect.evm.non-ethereum-review`) rejects a zero-value request, so it needs no funds.

## Navigation trace

E2E builds log every screen mount/unmount, focus/blur and app foreground/background
(`apps/mobile/src/modules/deeplink/handlers/e2eNavTracer.ts`). `e2e/resources/libraries/NavTrace.py`
reads it after each test, warns on a screen pushed twice, a screen left mounted after a fixture
reset, or focus bouncing straight back, and writes each scenario's flow to `nav-flows.json`.
`e2e/tools/flow_diff.py` lists scenarios whose Android and iOS flows differ. `Load Fixture` waits on the
tracer's post-reset snapshot instead of a fixed delay.
Flow comparison also fails for missing traces and nonpassing scenarios. Empty trace files cannot
establish platform parity.

## Scenario identity

Every case carries an `id:<area>.<behaviour>` tag. The ID is what the parity matrix compares across
platforms, so keep it when renaming a case and never reuse one for a different behaviour.
`e2e/tools/parity.py` compares two passes — `parity.py results/final-android results/final-ios`,
each a pass directory or a single `output.xml`. It fails on a scenario that passed on one platform
and failed on the other, or that ran on only one. It does not require a pass on both: around fifty
scenarios per platform skip for reasons the app cannot change, and a gate nobody can get green is
one everybody learns to route around. Missing, multiple or duplicate scenario IDs fail validation.
Parity and flakiness comparisons reject a run marked `.incomplete`.

`e2e/tools/flaky.py` takes two or more passes of the same platform and names the cases whose verdict
changed between them. A case that is green twice is not yet proof of anything, but one that
changes is a defect in the test, the app, or the device — and worth finding before CI does. A case
that only ever alternates between passing and skipping is reported apart from those, as
`CONDITIONAL`: it is the suite stating a condition it ran under, not a verdict that moved.

Compare passes from the same commit. A changed verdict is what flakiness looks like, but it is
also what a fix looks like, so passes taken either side of one report the repaired cases as flaky.

## Control map

[COVERAGE.md](COVERAGE.md) maps journeys; `e2e/tools/control_map.py` maps what a finger or a keyboard lands on. It
reads every button, input, switch, option and remote-config flag out of the app's source and names the scenarios
that operate each one, on either platform:

```sh
e2e/.venv/bin/python e2e/tools/control_map.py --module card         # one app module, as Markdown
e2e/.venv/bin/python e2e/tools/control_map.py --gaps --format json  # only what nothing operates
```

`operated` means a nightly scenario taps, types into or slides it; `local only` means only a scenario the nightly
leaves out does; `seen` means a scenario waits for it and never uses it.

A new control fails the harness checks until a scenario operates it or [control-gaps.txt](control-gaps.txt) lists it.
Add a line there with a reason only when a device cannot run it; the lines without one are waiting for a scenario.
`--prune` drops the lines a new scenario closed.

The map is read from source, not from a run: it proves a step exists, not that the step passes. An ID built in a
function rather than written at the control reads as `no testID`, so write the template where the control is drawn.

## Checking the suite without a device

Install `e2e/requirements-dev.lock`, then run `e2e/tools/check.sh`. The pre-merge **E2E harness checks**
job runs this command: helper and runner regression tests, scenario identity/priority/timeout
contracts, the control map below, and dry runs against both adapters. It needs no device or BrowserStack
credentials.

`robot --dryrun --variable PLATFORM:<android|ios> e2e/tests` resolves every keyword and argument
count on each adapter, which is what catches a renamed or duplicated keyword; run it for both
platforms after editing a resource. `python -m pytest e2e/tools` covers the result tools.

Dry runs validate wiring, not device behavior. Before merging device-facing changes, run the
affected scenarios on both platforms. Backend or feature-gated skips remain visible in Robot's
report; a skipped scenario is not evidence of a passing flow.

## Stress runs

`tests/stress_setup.robot` and `tests/stress.robot` exercise the release app at a data tier from
`stress-tiers.json` and write `stress-metrics.json` next to Robot's output; `e2e/tools/stress_report.py`
turns those into a results table. Both suites carry `slow`, so the default run skips them.
The Python behind them (the crash classifier, the parsers, the metrics library and the report) has
tests in `e2e/tools`. Run them with `pnpm test:e2e-tools` after `pip install -r e2e/requirements.txt pytest`;
they are not part of `pnpm test`, which does not install Python packages. The
procedure, the seeding script and what the numbers can and cannot say are in
[docs/STRESS_TESTING.md](../docs/STRESS_TESTING.md).
