# Testing

Vitest everywhere, packages and apps alike. Components render through React Native Testing Library
on top of react-native-web.

```sh
pnpm test                    # All tests (unit + integration)
pnpm test:integration        # Only integration tests (recursive)
pnpm --filter mobile test    # Mobile app tests only
```

Tests are colocated with source in `__tests__/` folders. `.spec.tsx` for anything with JSX,
`.spec.ts` for pure logic and hooks.

### Pool and environment

Every workspace runs on Vitest's `vmThreads` pool, set once in `poolConfig`
(`packages/devtools/vitest/pool.js`): each spec file gets a fresh VM context inside a long-lived
worker, instead of a new process that boots jsdom and the module graph again. Two consequences:

- The VM context lacks some Node globals that msw and WebCrypto users need. `vmGlobalsSetup` restores
  them, so it is listed first in every workspace's `setupFiles`.
- A spec that redefines `window.location` or `window.top`, reaches Node's module internals, or needs
  `instanceof` to hold for an object from Node's own realm fails there. List it in that workspace's
  forks-only specs (`forksOnlySpecs` in `apps/mobile/vitest.config.ts`, `FORKS_ONLY_SPECS` in
  `packages/chain-algorand/vitest.config.ts`) and it runs in a `forks` project instead.

Packages default to the `node` environment. A spec that needs the DOM, usually one that renders a
hook with `renderHook`, opts in with a `// @vitest-environment jsdom` comment after its license
header.

lanekeep enforces all three: `pera/vitest-pool-config` (the pool and the setup),
`pera/dom-spec-environment` (the pragma), and `pera/no-workspace-require-in-tests`, because a mock
that `require()`s an ESM workspace package passes on Node 24 and fails on CI's Node 22.

## What to test

The pyramid for this repo, from most to least invested in:

1. **Integration tests** (`apps/mobile/src/__integration__/`) exercise full user flows against real
   domain code, with only the network (MSW) and platform natives swapped out. This is where screen
   and module-level behaviour gets tested.
2. **Hook and util unit tests** are pure logic, run fast, and are easy to make exhaustive. Every
   non-trivial hook, util, transformer and store action gets one.
3. **Core and shared component unit tests** cover the design system
   (`apps/mobile/src/components/core/PW*/`) and shared components
   (`apps/mobile/src/components/[Name]/`). Smoke tests are welcome here.
4. **Module-level component unit tests** are not written at all. Integration tests cover the screens
   that consume them; if a module component has non-trivial logic, extract it into a
   `use[Component]` hook and test the hook.

| Location                                                              | Unit tests?                                                                                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `packages/*` stores, transformers, hooks, error paths                 | Required. This is where the behaviour lives.                                                            |
| `apps/mobile/src/hooks/`, `modules/[mod]/hooks/`                      | Required.                                                                                               |
| `apps/mobile/src/utils/`, module utils                                | Required for any non-trivial pure function.                                                             |
| `apps/mobile/src/components/core/PW*/`                                | Yes. Interactions, prop wiring, conditional rendering, formatting. One smoke test per file is fine too. |
| `apps/mobile/src/components/[Name]/`                                  | Yes, same rules as core.                                                                                |
| `apps/mobile/src/modules/[mod]/components/`, `modules/[mod]/screens/` | No. Covered by integration tests; test the extracted hook instead.                                      |

### Don't write tests that

- Have no real assertion, such as `render(...); expect(container).toBeTruthy()`. If the only outcome
  you assert is that `render()` didn't throw, you're testing that the import works, which typecheck
  already catches.
- Repeat the same render check with minor prop tweaks (`renders with variant=A`,
  `renders with variant=B`) when the variants don't change observable behaviour. Pick one.
- Assert style values (color, padding, fontWeight). Theme tokens are reviewed in PRs, not tests.
- Re-test React Native primitives on every wrapper (`renders children`, `forwards testID`).
- Use snapshots.

`pnpm lint` enforces the checks a path or a name can decide: `pera/no-module-component-specs`,
`pera/no-primitive-retest`, `pera/no-assertionless-test` and `pera/no-snapshot-tests`. A spec kept
deliberately takes a `lanekeep-ignore-next-line` with a reason.

### Coverage

`pnpm test:coverage` holds every workspace to 80% on lines, statements, branches and functions.
`.github/workflows/ci-coverage.yml` enforces the gate nightly on every `packages/chain-*` package,
and a drop below it turns that run red. The mobile count leaves out what the table above sends to integration tests: PascalCase `.tsx` files
under `apps/mobile/src/modules/`, `routes/` folders, and the dev-gallery catalogs. Module hooks
(`use*`) still count, so a gap there is a missing hook test, not a missing render test.

## Writing a component test

Test behaviour, not implementation. Ask what changes for the user when X happens; if the answer is
"nothing observable, just different internal styles", there is no test to write, and the integration
test will catch regressions on the surrounding flow.

Use AAA structure (the comments are optional, the structure isn't), name tests
`it('does X when Y happens')`, and give each test its own setup so none depends on another's side
effects.

```typescript
import { render, fireEvent, screen } from '@test-utils/render'

// Good — asserts a user-observable outcome
it('submits form when save is pressed', () => {
    const onSave = vi.fn()
    render(<UserForm onSave={onSave} />)

    fireEvent.click(screen.getByText('Save'))

    expect(onSave).toHaveBeenCalled()
})

// Bad — render with no assertion
it('renders correctly', () => {
    const { container } = render(<UserForm onSave={vi.fn()} />)
    expect(container).toBeTruthy()
})

// Bad — variant checks with no observable difference between them
it('renders with primary variant', () => {
    render(<PWChip title='new' variant='primary' />)
    expect(screen.getByText('NEW')).toBeTruthy()
})
it('renders with secondary variant', () => {
    render(<PWChip title='new' variant='secondary' />)
    expect(screen.getByText('NEW')).toBeTruthy()
})
```

## The mobile Vitest harness

`apps/mobile/vitest.config.ts` defines the `unit` and `integration` projects, plus `unit-forks` for
the forks-only specs. All three start from
`apps/mobile/vitest.setup.ts`, which is only an ordered list of imports from
`apps/mobile/src/test-utils/mocks/`; each module there registers the `vi.mock`s for one concern and
says why at the top of each mock:

| Module                                    | Covers                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| `dom-style.ts`                            | Flattens array `style` props on DOM tags (must load first)                |
| `platform.ts`                             | Platform driver, provider, passkey autofill, `wallet-extension-platform`  |
| `react-native.ts`                         | Unit-only DOM stubs for react-native's components                         |
| `react-native-apis.ts`                    | Factory for the native-only APIs (Platform, Alert, Linking, AppState, …)  |
| `native-modules.ts`, `expo.ts`            | Keychain, MMKV, crypto, netinfo, clipboard, camera; the expo-\* modules   |
| `firebase.ts`, `navigation.ts`            | Firebase and expo-notifications; the react-navigation stubs               |
| `animation-gesture.ts`                    | Reanimated, worklets, gesture-handler, Lottie                             |
| `third-party-ui.ts`                       | Safe area, gorhom bottom sheet, FlashList, pager, charts, WebView, SVG, … |
| `rneui.ts`, `pw-icon.ts`                  | Unit-only `@rneui/themed` and `PWIcon` stubs                              |
| `wallet-core-shared.ts`, `wallet-core.ts` | Unit-only stubs of the `@perawallet/wallet-core-*` packages               |

`vi.mock` calls are hoisted within the module that makes them, so a mock module registers its mocks
when `vitest.setup.ts` imports it. A spec's own `vi.mock` of the same path still wins.

**Unit project.** react-native is the DOM stub set in `react-native.ts`, `@rneui/themed` is stubbed,
and the PW design system renders for real on top of them. The one design-system stub is `PWIcon`: a
real icon is an anonymous `<svg>`, so the stub exposes which glyph was chosen as `icon-${name}`.
Every `.svg` import compiles to a component, as it does under Metro.

A spec that only needs `t` to echo its key calls `vi.mock('@hooks/useLanguage')` with no factory,
which picks up `apps/mobile/src/hooks/__mocks__/useLanguage.ts`.

**Integration project.** `apps/mobile/vitest.integration-setup.ts` runs after the unit setup and
takes the stubs off: react-native resolves to react-native-web with only the `react-native-apis.ts`
stubs spread over it, `@rneui/themed` and `PWIcon` are real, the app's own theme is installed, and
the wallet-core packages run for real. The single core component still stubbed is `PWSlideToConfirm`,
whose pan gesture and worklet cannot fire under jsdom; the stand-in confirms on click.

## Integration tests

Flow tests live in `apps/mobile/src/__integration__/<flow>.spec.tsx` and run real React Query, real
Zustand stores, real domain hooks and the real KMS keystore. Only the network is mocked (MSW) and the
platform's native services are swapped for in-memory test implementations.

Test-only aliases, wired in `vitest.config.ts`. Each stand-in explains itself at the top of
its own file, including what it deliberately does not reproduce; read those rather than trusting a
summary here.

| Real module                                         | Stand-in                                    |
| --------------------------------------------------- | ------------------------------------------- |
| `@perawallet/wallet-extension-platform-driver`      | `src/test-utils/platform-driver-test.ts`    |
| `@algorandfoundation/react-native-keystore`         | `src/test-utils/algorand-keystore-test.ts`  |
| `@perawallet/wallet-extension-ledger-react-native*` | `src/test-utils/ledger-extension-stub.ts`   |
| `crypto` (for its `argon2`)                         | `src/test-utils/node-crypto-with-argon2.ts` |
| `@react-navigation/native`, `native-stack`          | `src/test-utils/test-navigator.tsx`         |

The platform driver has a second layer. `src/test-utils/mocks/platform.ts`, loaded by
`vitest.setup.ts`, `vi.mock`s the driver, so a spec gets that factory rather than
`platform-driver-test.ts`, and a fake added only to the alias target stays invisible. A service a
flow must drive goes in the factory. A spec that needs the fuller in-memory driver opts in with
`vi.unmock('@perawallet/wallet-extension-platform-driver')`, as `migration-inbox.spec.tsx` does.

The keystore double is the one to watch: it mirrors the real library's shape rather than an
approximation, because a drifting double leaves the whole flow suite green against an API the library
no longer has. The Ledger stub exists because the real packages pull in `react-native-ble-plx`, which
is Flow-typed and does not parse under jsdom; the platform-agnostic `/protocol` deep-import is
aliased separately to its real source so consumers still get types and constants.

### algod and indexer via algokit-utils

`algokit-utils` makes its REST calls through `fetch`, which MSW intercepts cleanly. Handler
factories for the common algod and indexer endpoints live in
`packages/chain-algorand/src/blockchain/msw-handlers.ts` and are re-exported via
`@perawallet/wallet-core-chain-algorand/test-handlers`:

```typescript
import {
    mockAlgodAccountInformation,
    mockAlgodTransactionParams,
    mockAlgodSendRawTransaction,
    mockIndexerAccountTransactions,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'

server.use(
    mockAlgodAccountInformation({
        address: TEST_ADDR,
        response: { amount: 5_000_000 },
    }),
    mockAlgodTransactionParams(),
)
```

Defaults cover the boring fields (empty account, `fee: 0`, `min-fee: 1000`, `last-round: 1`) so most
tests only override the value they're asserting on. Path globs match both algonode hosts.

`apps/mobile/vitest.integration-setup.ts` then `vi.unmock`s
`@perawallet/wallet-extension-provider`, `@perawallet/wallet-core-kms`,
`@perawallet/wallet-core-accounts`, `@perawallet/wallet-core-chain-algorand/blockchain` and
`@perawallet/wallet-core-chain-shared` on top of the unit setup,
so account creation, key management, provider-singleton code and algokit clients all run end-to-end
against the in-memory implementations and MSW.

### Writing a flow test

```typescript
import { mockListCurrencies } from '@perawallet/wallet-core-currencies/test-handlers'
import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { USD_EUR_GBP } from './__fixtures__/currencies'

describe('Flow: …', () => {
    it('Given …, when …, then …', async () => {
        server.use(mockListCurrencies({ response: USD_EUR_GBP }))
        renderWithNavigation(SettingsCurrencyScreen, 'SettingsCurrency')
        await waitFor(() =>
            expect(
                screen.getByTestId('settings_currency_item_usd'),
            ).toBeTruthy(),
        )
    })
})
```

Files under `apps/mobile/src/__integration__/` are picked up by the integration Vitest project
(configured in `apps/mobile/vitest.config.ts`). Files outside it belong to the unit project and keep
the speed-oriented mocks intact.

The harness owns the rest, so a flow file carries none of it:

- **MSW lifecycle.** `vitest.integration-setup.ts` starts the shared server before a file's own
  hooks, resets handlers after each test, and closes it after the file. Register per-test handlers
  in the test or a `beforeEach`; anything added in `beforeAll` is reset after the first test.
- **Unhandled requests warn** and still reach the network. A suite that deliberately leaves an
  incidental background fetch unmocked calls `setSuiteUnhandledRequestMode('bypass')` from
  `@test-utils/msw-server` in its `describe` body, with a comment naming the request; the mode
  reverts when that suite ends. Prefer mocking the request.
- **Timeouts.** The integration project sets `testTimeout: 30_000`, so tests take no timeout
  argument unless they want a tighter one. `waitFor` still defaults to 1s; pass
  `{ timeout: SLOW_WAIT_TIMEOUT_MS }` from `__fixtures__/timeouts.ts` for a step that runs real key
  derivation.
- **Hook tests.** `renderHook(…, { wrapper: createQueryClientWrapper() })` from
  `@test-utils/render` gives a bare `QueryClientProvider` with the test client defaults; use
  `render` when the screen needs the full `TestProviders` tree.

If a flow test needs the real implementation of a package not yet in the unmock list, add a single
line to `apps/mobile/vitest.integration-setup.ts` rather than putting `vi.unmock` in the test file.
`@perawallet/wallet-extension-*` packages stay mocked: they hit MMKV, biometrics and secure storage,
which only work on a real device.

### Quirks to know

- Components render through react-native-web, so pressables are focusable `<div>`s, not
  `<button>`s, and report `disabled` through `aria-disabled`. `apps/mobile/src/test-utils/rnw.ts`
  has the helpers: `isElementDisabled`, `closestPressable` and `queryPressableByText`,
  `getInputErrorMessage` (PWInput's `${testID}-error` node), `getSwitchControl`, and `longPress`
  (react-native-web fires `onLongPress` from a held press, not a context-menu event).
- `PWTouchableOpacity` swallows a second press within its double-press guard. A flow that presses
  the same re-rendered button twice calls `waitPastDoublePressGuard()` between the presses.
- Re-query an element inside `waitFor` rather than holding a reference across renders: real
  layouts remount subtrees, and a detached node keeps its stale attributes. To wait for a button to
  enable, use `findEnabledByTestId` from `rnw.ts`, which does that re-query on every poll.
- To prove something did not happen, wait for the signal that the path has settled (the error toast,
  the mutation's rejection, a ready-only element), then assert the absence. A fixed sleep passes on a
  fast machine and proves nothing on a slow one; keep one only where the path has no such signal.
- Components render what they render: `PWChip` upper-cases its title, and a `PWImage` shows up as
  the `expo-image` stub's `<img>`.
- For text inputs use `fireEvent.change(input, { target: { value: '…' } })`. `fireEvent.changeText`
  is `@testing-library/react-native`-only and doesn't exist on the DOM testing library this project
  uses via react-native-web.
- `@react-navigation/*` is auto-replaced for integration tests with the in-memory test navigator, so
  `navigation.navigate(name, params)` and `navigation.goBack()` actually work. Register additional
  screens via
  `renderWithNavigation(Screen, 'Name', { additionalScreens: [{ name: 'B', component: ScreenB }] })`
  and assert on the screen that renders after a transition.

### MSW handler factories

Each domain package owns thin MSW handler factories colocated with its endpoint definitions:

```
packages/<domain>/
├── src/
│   ├── api/<resource>/
│   │   ├── endpoints.ts          # production REST client
│   │   └── msw-handlers.ts       # MSW factories (test-only)
│   └── test-handlers.ts          # barrel, never imported by prod code
```

Factories take `{ response, status?, …path-params }` and return an `HttpHandler`. They carry no
defaults; callers (tests or `__fixtures__/`) supply the data:

```typescript
export const mockListCurrencies = ({ response, status = 200 }: …): HttpHandler =>
    http.get('*/v1/currencies/', () => HttpResponse.json(response, { status }))
```

Tests import via the test-only sub-export `@perawallet/wallet-core-<domain>/test-handlers`. Mobile's
vitest aliases it to source whenever `src/test-handlers.ts` exists (`apps/mobile/vitest.aliases.ts`
generates every workspace package alias from `package.json#exports`), and `apps/mobile/tsconfig.json`
`paths` types it. That sub-export deliberately does not exist in `package.json#exports`, so
production code can't reach it.

To add a factory:

1. Write `msw-handlers.ts` next to the `endpoints.ts` it mocks. That is usually
   `src/api/<resource>/`, but follow whatever layout the package already has.
2. Re-export from `packages/<domain>/src/test-handlers.ts`.
3. If the package has no other handlers yet, add `"msw": "catalog:"` to its `devDependencies` and
   confirm its `vite.config.ts` dts plugin excludes `**/{handlers,*-handlers}.ts`, which every
   package in the repo carries.
4. For mobile imports, add a matching entry in `apps/mobile/tsconfig.json` `paths`. The vitest
   alias is generated; check the package isn't in `vitest.config.ts`'s dist-resolved lists.
5. Run `pnpm build && pnpm lint:bundle`. The leak guard greps every `dist/` for msw imports and fails
   CI if a handler enters the prod bundle.

### Fixtures

Fixture data (named scenarios like `USD_EUR_GBP`, `JPY_ONLY`) lives in
`apps/mobile/src/__integration__/__fixtures__/<domain>.ts`. Name a fixture after the shape it
describes, not the test that uses it, so it stays reusable.

Shared setup helpers live there too: `registerFakeLedgerProvider` (`ledger.ts`) registers a Ledger
BLE transport, with an optional blocking signer for tests that assert the awaiting-approval UI.

### Recorded backend responses

The Pera backend routes the EVM chains call have recorded responses in
`packages/chain-ethereum/src/__tests__/backend-recordings/`. Each one's `*.contract.spec.ts` parses
every row strictly with the schema the app uses, so a backend change the app would silently drop fails
CI. Two routes the app calls have no recording: NFT holdings
(`/api/v3/evm/{id}/accounts/{addr}/nfts/`) and NFT metadata (`/api/v4/nfts/`). The backend doesn't
serve either yet, so there is no route test to record from. Add both once it does.

Staging can't be recorded from a laptop or CI: its Cloudflare answers `/api/v3/evm/*` and
`/api/v4/*` with a 403 HTML page for anything but the app, whatever the token. The recordings come
instead from the backend's own route tests: run `bun install` in an `algorand-backend` checkout's
`bun/`, then `node tools/dev/record-backend-responses.mjs <checkout>`. They hold the real routes'
output over the test suites' fake data. Refresh them when the backend changes one of these routes,
and never edit them by hand. A new EVM route needs an entry in that script and a contract spec. A
spec that fails after a refresh means the schema or the backend is wrong, not the recording.

## Upgrade harness

`pnpm test:upgrade` replays every committed release's stored data on LocalNet and checks no key was
lost; how to run it is in [MIGRATIONS.md](MIGRATIONS.md#checking-an-upgrade).

## On-device benchmarks

Timing and heap for the wallet's own operations on a real device (startup work, queries, sync, import,
cloud backup, signing) live in a separate benchmark app, not in the test suites. See
`apps/benchmarks/README.md`.

## Stress testing

Data-scale and latency measurements on real devices are not part of the suite; see
[STRESS_TESTING.md](STRESS_TESTING.md).

## Locale tour (i18n screenshot QA)

A dev-build-only tool for visually checking translated and pseudolocalized text across the app's
screens, sheets and dialogs. Not a Vitest suite, and it does not run in CI. It walks the gallery
catalogs in a chosen locale and screenshots each surface.

```sh
pnpm --filter mobile locale-tour --locale en-XA --out ./locale-shots
```

**Preconditions:** a booted iOS Simulator, Metro reachable, and the dev client already connected to
Metro and past the splash screen. A cold launch lands on the dev-client launcher, which eats the
tour's deeplink. The script checks this and fails with a remediation command rather than hanging.

The tour only exists in a dev bundle, and that is a bundling fact rather than a runtime check:
`metro.config.js` resolves its modules to no-op stubs unless `NODE_ENV === 'development'`, which Expo
CLI sets for `expo start` and only for `expo start`. Metro prints which way it went at startup
(`[metro] locale tour: enabled|stubbed`), and that line is the first thing to check if the driver
reports the deeplink as unrecognized.

**Reading the output:** `report.md` reconciles BEGIN against captured, errored and missing steps, and
that reconciliation is trustworthy because it is computed from markers the app emits. The PNGs are
best-effort: there is no return channel confirming a screenshot landed before the app advanced, so
spot-check them, and disregard the first few captures of a run, which are reliably wrong. The
overflow JSON is written in-process and is reliable.

`runTour.ts` and `apps/mobile/scripts/locale-tour.mjs` document the capture race, the single-deeplink
design and the cascade detection at the point they happen.
