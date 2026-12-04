# Whitelabel wallet

A cut-down, rebrandable wallet built on Pera's `packages/*` and the platform driver in
`extensions/`. One codebase produces a differently named, coloured and worded app per brand. It
targets iOS and Android, and iOS is the platform it is exercised on. There are no web or extension
builds.

It deliberately leaves out: WalletConnect and dApps, onramp, cards, swaps, staking, rekeying, NFTs,
contacts, Discover and the browser, the notifications inbox, the ASA inbox, gift cards, Ledger,
passkeys, multisig, watch accounts, every import path, quantum accounts, cloud backup, the duress
PIN, shake-to-lock, the developer menu and the age gate. It has no in-app network switcher.

## Running a brand

```sh
cd apps/whitelabel
BRAND=default APP_ENV=development pnpm expo:prebuild
BRAND=default APP_ENV=development pnpm ios
pnpm start --port 8082   # Metro, when 8081 is taken
```

- `BRAND` names a folder in `brands/`; an unknown id fails at config load and at Metro start.
- `APP_ENV` is `development` or `staging`. Production builds are not supported.
- The bundle id and app name come from the brand, so switching brands needs a clean prebuild
  (`npx expo prebuild --clean --no-install`, then `pnpm dlx pod-install@1.2.1 ios`).
  Prebuild writes `ios/` and `android/`, which are gitignored.
- Code imports brand files through the `@brand` alias. `metro.config.js` points it at `brands/$BRAND`, so only that
  brand's assets and locale are bundled; `tsconfig.json` types it against `brands/default`.
- Dev builds read Algorand MainNet unless the config is generated with `DEFAULT_NETWORK=testnet`.
  On test networks the fiat total shows "—" by design, matching mobile's policy.

### The aurora brand needs EVM config

Aurora spans Algorand and Base. Which chains exist is fixed when `tools/dev/generate-config.sh`
runs (every root `pnpm build` and `pnpm test` runs it), not when the app starts. Provide
`CHAINS=algorand,base`, `BASE_MAINNET_RPC_URL` and `BASE_SEPOLIA_RPC_URL`, either in the gitignored
root `.env` or in the shell. If a brand chain is not enabled the app fails at startup, naming the
missing chain (`resolveBrandChains`); dropping it quietly would ship a misbuilt brand.
Rebuild `@perawallet/wallet-core-config` after regenerating, since its `dist` inlines the config.

## Adding a brand

```text
brands/<id>/
  brand.ts           export const brand = defineBrand({...})
  assets/            icon.png, adaptive-icon.png, splash.png, logo.svg, fonts
  locales/en.json    overrides of src/i18n/locales/en.json
  ui-overrides/      optional: views replacing src/ files at the same path
  components/        optional: brand-only components the overrides use
```

`BrandConfig` (`src/brand/types.ts`, validated by `parseBrand`):

- `id`, `displayName`: the folder name and the user-visible name.
- `ios.bundleId`, `android.package`: development and staging builds get a suffix (`brandIdentity`).
- `theme`: light palette (dark is optional), `appearance` to lock one palette instead of following
  the system, typography with font files, radius scale, spacing unit.
  Components read tokens, never a brand id.
- `chains`: ordered `ChainId`s. Every one must be enabled at config-generation time.
- `links`: terms, privacy and support URLs.
- `termsVersion`: raising it re-prompts every user to accept the terms.
- `locales`: the languages offered. The Settings language row appears only with more than one.

Locale files override the base `en.json` by key. Brand copy must not name Pera; use `{{brandName}}`.

Tests guard every brand folder: `brands.spec.ts` (schema), `brandLocales.spec.ts` (no override key
unknown to the base file, no "Pera" in any value). Run `pnpm --filter whitelabel test`.

### Replacing a view

A file at `brands/<id>/ui-overrides/<path>` replaces `src/<path>` in that brand's bundle; the Metro
resolver swaps it (`brand-overrides.js`), so `src/` never knows about brands. `aurora` replaces
`modules/home/screens/HomeScreen/HomeScreen.tsx` and its `styles.ts` this way.

- Only views can be replaced: PascalCase `.tsx` components and `styles.ts`. The override calls the
  shared hook (`useHomeScreen`), so data, navigation and every guard stay shared. Bootstrap,
  navigation, theme, i18n and the security module can't be replaced at all.
- `@base/<path>` always resolves to the shared file, so an override can import the shared hook or
  wrap the component it replaces. Reach brand-only components by a relative path.
- Metro refuses to start if an override has no `src/` original (a rename would otherwise drop it
  silently) or exports different names. `brand-overrides.spec.ts` runs the same check per brand.
  Props are not compared: import the original's prop types where they exist.
- Overrides are read when Metro starts; restart it after adding or removing one. The typecheck and
  lint cover override files, but unit tests run the shared views, so check an override on the
  brand's build.

## Decisions

- **Copied composition root.** `src/bootstrap` and `src/app-root` are copied from `apps/mobile`,
  not shared. That keeps mobile untouched; extracting a shared runtime is a later decision.
- **Firebase is replaced at bundle time.** `metro-stubs.js` swaps the platform driver's
  `services/firebase.ts` for `src/platform/PlaceholderFirebaseService.ts`, because no Firebase
  native module is linked. Remote config serves the coded defaults and there is no push. A stub
  path that stops resolving fails Metro start, since a silent miss would bundle the real file and
  red-box at launch.
- **EVM code is always bundled.** There are no build gates, so viem and the chain packages ship
  even in an Algorand-only brand.
- **One account, no import.** The wallet is created in the app; there is no add-account or import.
- **Lint coverage.** lanekeep covers this app through per-app path lists, and `enJsonFor`
  (`lanekeep/shared/locale.ts`) maps its files to its own base `en.json` and `{{brandName}}`
  placeholder.

### Security traps copied from mobile

These must survive edits:

- No PIN or recovery phrase goes into route params, logs or persisted storage. PIN digits are held
  in a ref while they are entered. While shown, the phrase is held only as a word-index buffer that
  is zeroed when the screen lets it go; the verification quiz keeps just the few words it asks
  about.
- Screens showing a PIN or phrase prevent screen capture (`usePreventScreenCapture`).
- The auto-lock covers sheets: `BottomSheetModalProvider` sits inside `AutoLockGuard` in
  `RootComponent`.
- Never present a route as a native-stack modal. iOS renders it above the lock cover, still
  tappable while locked.

## Known gaps

- Enabling Face ID needs a physical device.
- `useSigningActorLifecycle` is not exported from `@perawallet/wallet-core-signing`, so the app
  mounts `useSigningRequest` (`SigningLifecycle`) to start the signing actor.
- Pera names ship inside every brand's binary where `extensions/platform-react-native` fixes them:
  the native modules `PeraBiometricBinding` and `PeraMonotonicClock` (Android package
  `com.algorand.perarn`), and the `pera_<os>_<version>` token that `services/device.ts` appends to
  the user agent. None is visible in the UI.
