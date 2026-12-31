/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

// Learn more https://docs.expo.dev/guides/customizing-metro
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getDefaultConfig } = require('expo/metro-config');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('fs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const buildGates = require('./metro-build-gates');
const {
    DEVELOPER_GALLERY_MODULES,
    E2E_FIXTURE_MODULES,
    assertNotTestOnly,
    assertSdkIncluded,
    isChainPackageIncluded,
    isDeveloperGalleryIncluded,
    isBenchBuild,
    isUpgradeCheckBuild,
    isE2eFixturesIncluded,
    readBakedAppEnvironment,
    readBakedChainIds,
    stubbedChainModules,
    toStubMap,
} = buildGates;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CHAIN_PACKAGES, leftOutSdks } = require('../../tools/dev/chain-packages.cjs');

// Find the monorepo root (2 levels up from apps/mobile)
const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');
// Web-only platform shims live with the extension build they belong to
// (apps/browser), not comingled in the mobile app tree. Metro resolves them
// from here for the web bundle; `.web.tsx` component variants stay colocated
// with their native siblings under src/.
const webShimsRoot = path.resolve(projectRoot, '../browser/web-shims');

const defaultConfig = getDefaultConfig(projectRoot);

const watchFolders = [monorepoRoot];

// Configure the resolver for monorepo and custom needs
const nodeModulesPaths = [
    path.resolve(projectRoot, 'node_modules'),
    path.resolve(monorepoRoot, 'node_modules'),
    ...fs
        .readdirSync(path.resolve(monorepoRoot, 'extensions'))
        .map(name => path.resolve(monorepoRoot, 'extensions', name, 'node_modules'))
        .filter(p => fs.existsSync(p)),
];

// SVG transformer configuration
const { assetExts, sourceExts } = defaultConfig.resolver;

const aliasMap = {
    '@components': path.resolve(projectRoot, 'src/components'),
    '@providers': path.resolve(projectRoot, 'src/providers'),
    '@routes': path.resolve(projectRoot, 'src/routes'),
    '@hooks': path.resolve(projectRoot, 'src/hooks'),
    '@i18n': path.resolve(projectRoot, 'src/i18n'),
    '@constants': path.resolve(projectRoot, 'src/constants'),
    '@modules': path.resolve(projectRoot, 'src/modules'),
    '@assets': path.resolve(projectRoot, 'assets'),
    '@theme': path.resolve(projectRoot, 'src/theme'),
    '@layouts': path.resolve(projectRoot, 'src/layouts'),
    '@utils': path.resolve(projectRoot, 'src/utils'),
    // Web-only application code that lives with the extension shell rather
    // than in the RN app (the offscreen document's headless hosts). Only ever
    // resolved on platform === 'web' — a native bundle never imports it.
    '@browser': path.resolve(projectRoot, '../browser/src'),
};

const polyfillMap = {
    // Node.js core modules (including node: prefix variants)
    'node:crypto': path.resolve(projectRoot, 'node_modules/react-native-quick-crypto'),
    'crypto': path.resolve(projectRoot, 'node_modules/react-native-quick-crypto'),
    'buffer': path.resolve(projectRoot, 'node_modules/@craftzdog/react-native-buffer'),
    'stream': path.resolve(projectRoot, 'node_modules/readable-stream'),
    'base64-js': path.resolve(projectRoot, 'node_modules/react-native-quick-base64'),
    'util': path.resolve(projectRoot, 'node_modules/util'),
    // Polyfill package names (for when Babel has already transformed the import)
    'react-native-quick-crypto': path.resolve(projectRoot, 'node_modules/react-native-quick-crypto'),
    '@craftzdog/react-native-buffer': path.resolve(projectRoot, 'node_modules/@craftzdog/react-native-buffer'),
    'readable-stream': path.resolve(projectRoot, 'node_modules/readable-stream'),
    'react-native-quick-base64': path.resolve(projectRoot, 'node_modules/react-native-quick-base64'),
};

// Native modules that leak into the web bundle through shared screens get
// same-shaped no-op stubs. (Ledger's native transports are handled instead
// by src/bootstrap/hardware-wallet-transports.web.ts importing the real Web
// Bluetooth/WebHID packages directly.)
const webStubs = {
    // Native credential provider: requireNativeModule('ReactNativePasskeyAutofill') throws on web.
    '@algorandfoundation/react-native-passkey-autofill': 'react-native-passkey-autofill.js',
    // Worklets runtime: installWorkletsSupport() calls react-native's NativeModules bridge at eval.
    // On web, react-native-reanimated uses CSS animations and does not require the worklet runtime.
    'react-native-worklets': 'react-native-worklets.js',
    // Nitro Modules: index.ts calls installWorkletsSupport() at eval time which transitively
    // requires BatchedBridge (NativeModules) and throws __fbBatchedBridgeConfig on web.
    // Hybrid objects are native-only; the shim exposes a safe stub for web.
    'react-native-nitro-modules': 'react-native-nitro-modules.js',
    // Share sheet: react-native-share calls TurboModuleRegistry.getEnforcing('RNShare')
    // at module-eval time (undefined.getEnforcing on web). Pulled in transitively by
    // the Home/Contacts screen graphs (@utils/shareText, @utils/shareCsvFile). The
    // shim prefers the real Web Share API and otherwise throws a clear error.
    'react-native-share': 'react-native-share.js',
    // Lists: @shopify/flash-list v2 renders a Fabric-only AutoLayoutView native
    // component and touches the legacy NativeModules bridge at import time
    // ("__fbBatchedBridgeConfig is not set" on web — no web target exists for
    // FlashList v2). PWFlatList (core/@components) is the only runtime
    // consumer; the shim is a real FlatList-backed list, not an inert no-op.
    '@shopify/flash-list': 'flash-list.js',
    // Carousels: react-native-pager-view requires the native RNCViewPager view
    // manager and touches the legacy NativeModules bridge at import time
    // ("__fbBatchedBridgeConfig is not set" on web — no web build exists).
    // Was pulled in transitively by @modules/banners' barrel (BannerCarousel /
    // SpotBannerCarousel) even when only HomeBannersStrip was imported — that
    // barrel (modules/banners/index.ts) was later split so the carousel
    // pieces are no longer in the module's main entry; the shim stays because
    // MediaCarousel/FullScreenMediaViewer/SpotBannerCarousel/OnrampScreen
    // still import react-native-pager-view directly. The shim is
    // a real horizontal paging ScrollView, not an inert no-op.
    'react-native-pager-view': 'react-native-pager-view.js',
    // Store rating: react-native-rate-app calls TurboModuleRegistry.getEnforcing
    // ('RateApp') at module-eval time (undefined.getEnforcing on web). Pulled in
    // by useSettingsScreen.tsx's static top-level import of RatingsContent
    // (Settings tab is mounted on web), even though storeRating is
    // capability-gated off on web (routes/capabilities.web.ts) — the "Rate the
    // app" option itself never renders, but the module import isn't gated.
    'react-native-rate-app': 'react-native-rate-app.js',
    // In-app webview: react-native-webview's own web-fallback module has a
    // broken interopRequireDefault dependency that throws "t is not a
    // function" at eval time, killing the whole web bundle
    // (ModelViewerBottomSheet and PWWebView statically import it, and
    // widened static Swap/Onramp/Staking imports now pull that graph in
    // unconditionally). PWWebView's surfaces are off-capability, and the
    // collectible 3D-model viewer is gated off `inAppWebView` on web too,
    // so the shim only needs to survive eval; it throws clearly if ever
    // rendered.
    'react-native-webview': 'react-native-webview.js',
};

// Locale tour (i18n screenshot QA) is swapped for no-op stubs in any build
// that is not a dev build. Resolution-time, not runtime: a `config.*` read
// would ship the tour's navigation-driving code into release bundles, which
// Metro can only strip when the gate is statically known here.
//
// Fail-safe by construction: `NODE_ENV` must EQUAL 'development'. Expo CLI
// sets that for `expo start`; `expo export:embed` sets 'production' and vitest
// sets 'test', so undefined and everything else falls through to stubbed. Do
// not loosen this to `!== 'production'`.
const localeTourEnabled = process.env.NODE_ENV === 'development';

// Keyed by resolved absolute path, not by specifier: the swap has to hold for
// the alias form (`@modules/locale-tour`), a relative import of the same file,
// and a bare directory import that lands on index.ts. Matching after
// resolution covers all three; matching specifiers would need one rule each
// and silently miss the next one someone writes.
const localeTourStubs = toStubMap(projectRoot, [
    // The load-bearing one. register.ts is the tour driver's only importer
    // (src/bootstrap/preReact.ts calls it), so stubbing it is what detaches
    // runTour/runTourStep/steps from the graph. The deeplink handler
    // reaches the driver through locale-tour/registry.ts instead, which
    // imports nothing — see that file for the cycle this avoids.
    'src/modules/locale-tour/register',
    // Backstop for anything that reaches the barrel directly. The gallery
    // catalog steps.ts reads is not detached by any of this; the developer
    // gallery gate below decides whether it ships.
    'src/modules/locale-tour/index',
    // Overflow instrumentation, called from PWText on every render.
    'src/components/core/PWText/useOverflowProbe',
    // Deeplink parse boundary: the stub returns null, so the tour URL
    // falls through to a harmless HOME like any unrecognized path.
    'src/modules/deeplink/dev-locale-tour-parser',
    // Deeplink dispatch. Belt-and-braces since the registry inversion: it
    // no longer imports the driver, and with register.ts stubbed it would
    // find no runner and no-op anyway.
    'src/modules/deeplink/handlers/useLocaleTourDeeplink',
    // Pseudolocale bundle (~180 KB generated from `en`).
    'src/i18n/pseudoResources',
]);

console.log(
    `[metro] locale tour: ${localeTourEnabled ? 'enabled' : 'stubbed'} (NODE_ENV=${process.env.NODE_ENV ?? 'unset'})`,
);

// Migration dev tools (the simulator + viewer screens) are stubbed out of any
// bundle that is neither a dev bundle nor a staging build. The simulator
// deletes the real legacy stores and plants fixture accounts whose private
// keys derive from a public repo constant, so unlike the gallery this gate is
// fail-closed: unset APP_ENV and everything else falls through to stubbed.
// The same swap flips routeCapabilities.migrationDevTools off, so the menu row
// and routes vanish with the code; the native production-id refusal is the
// backstop. QA exercises migration on staging release builds, hence the
// APP_ENV carve-out. The barrels are the only importers routes/index.tsx
// reaches, so stubbing them detaches each screen's whole folder.
const migrationDevToolsEnabled =
    process.env.NODE_ENV === 'development' || process.env.APP_ENV === 'staging';

const migrationDevToolsStubs = toStubMap(projectRoot, [
    'src/routes/migration-dev-tools',
    'src/modules/settings/screens/developer/SettingsDeveloperMigrationSimulatorScreen/index',
    'src/modules/settings/screens/developer/SettingsDeveloperMigrationViewerScreen/index',
]);

console.log(
    `[metro] migration dev tools: ${migrationDevToolsEnabled ? 'enabled' : 'stubbed'} (NODE_ENV=${process.env.NODE_ENV ?? 'unset'}, APP_ENV=${process.env.APP_ENV ?? 'unset'})`,
);

// The developer screen gallery ships in every build except production, keyed
// on the channel baked into generated-env.ts rather than NODE_ENV: staging
// release builds are NODE_ENV=production too, and QA uses the gallery there.
const bakedAppEnvironment = readBakedAppEnvironment(
    path.resolve(monorepoRoot, 'packages/config/src/generated-env.ts'),
);
const developerGalleryIncluded = isDeveloperGalleryIncluded({
    bakedAppEnvironment,
    appEnv: process.env.APP_ENV,
});

console.log(
    `[metro] developer gallery: ${developerGalleryIncluded ? 'included' : 'stubbed'} (appEnvironment=${bakedAppEnvironment ?? 'unset'}, APP_ENV=${process.env.APP_ENV ?? 'unset'})`,
);

// A chain package ships only in a build whose baked CHAINS lists one of its
// chains. The baked file is the same source config.chains reads at runtime; a
// bundle started before generate-config.sh rewrote it fails loudly in
// buildChainSetup instead of silently running without the chain.
const bakedChainIds = readBakedChainIds(
    path.resolve(monorepoRoot, 'packages/config/src/generated-env.ts'),
);

for (const chainPackage of CHAIN_PACKAGES.filter(p => p.isBuildGated)) {
    console.log(
        `[metro] ${chainPackage.package}: ${isChainPackageIncluded(chainPackage, bakedChainIds ?? []) ? 'included' : 'stubbed'} (chainIds=${bakedChainIds?.join(',') ?? 'unset'})`,
    );
}

const absentSdks = leftOutSdks(bakedChainIds ?? []);

// Keyed on its own opt-in flag rather than the channel: staging builds go to
// testers, and a deeplink that rewrites wallet state must not ride along.
const e2eFixturesIncluded = isE2eFixturesIncluded({
    e2eFixtures: process.env.E2E_FIXTURES,
    bakedAppEnvironment,
    appEnv: process.env.APP_ENV,
});

console.log(
    `[metro] e2e fixtures: ${e2eFixturesIncluded ? 'included' : 'stubbed'} (E2E_FIXTURES=${process.env.E2E_FIXTURES ?? 'unset'})`,
);

// The benchmark app swaps the JS entry; native config comes from the same
// project, built under the `bench` variant (see app.config.builder.js).
const benchBuild = isBenchBuild({
    bench: process.env.BENCH,
    bakedAppEnvironment,
    appEnv: process.env.APP_ENV,
});

console.log(
    `[metro] bench: ${benchBuild ? 'entry swapped' : 'off'} (BENCH=${process.env.BENCH ?? 'unset'})`,
);

// The upgrade check reuses the bench build's native shell and swaps only the
// JS entry again.
const upgradeCheckBuild = isUpgradeCheckBuild({
    upgradeCheck: process.env.UPGRADE_CHECK,
    bench: process.env.BENCH,
    bakedAppEnvironment,
    appEnv: process.env.APP_ENV,
});

console.log(
    `[metro] upgrade check: ${upgradeCheckBuild ? 'entry swapped' : 'off'} (UPGRADE_CHECK=${process.env.UPGRADE_CHECK ?? 'unset'})`,
);

const buildStubs = {
    ...(benchBuild
        ? {
              [path.resolve(projectRoot, 'entry.native.js')]: path.resolve(
                  projectRoot,
                  upgradeCheckBuild ? 'entry.upgrade-check.js' : 'entry.bench.js',
              ),
          }
        : {}),
    ...(localeTourEnabled ? {} : localeTourStubs),
    ...(migrationDevToolsEnabled ? {} : migrationDevToolsStubs),
    ...(developerGalleryIncluded
        ? {}
        : toStubMap(projectRoot, DEVELOPER_GALLERY_MODULES)),
    ...toStubMap(projectRoot, stubbedChainModules(bakedChainIds ?? [])),
    ...(e2eFixturesIncluded ? {} : toStubMap(projectRoot, E2E_FIXTURE_MODULES)),
};

// AsyncStorage is not a Pera dependency and must never become one: it would
// be a second, unencrypted persistence layer beside MMKV. The specifier
// arrives anyway because @walletconnect/keyvaluestorage's react-native entry
// requires it at module scope and @walletconnect/core loads that entry even
// when Core({ storage }) supplies our own store — so it is aliased to a stub
// whose every member throws (metro-shims/async-storage.ts).
const asyncStoragePackage = '@react-native-async-storage/async-storage';
const asyncStorageStub = path.resolve(projectRoot, 'metro-shims/async-storage.ts');

// Custom resolver function
const customResolveRequest = (context, moduleName, platform) => {
    // First branch on purpose: every early return below is a path this swap
    // would otherwise miss, and the package is banned on web as well as
    // native, so no platform guard either. Deep imports are redirected too —
    // resolving one to the real package would defeat the whole alias.
    if (
        moduleName === asyncStoragePackage ||
        moduleName.startsWith(asyncStoragePackage + '/')
    ) {
        return { filePath: asyncStorageStub, type: 'sourceFile' };
    }

    // Strip Vite ?raw suffix so Metro can find the actual file
    if (moduleName.endsWith('?raw')) {
        const cleanName = moduleName.slice(0, -4);
        return context.resolveRequest(context, cleanName, platform);
    }

    // Handle path aliases
    for (const [alias, aliasPath] of Object.entries(aliasMap)) {
        if (moduleName.startsWith(alias + '/')) {
            const modulePath = moduleName.substring(alias.length + 1);
            const fullPath = path.join(aliasPath, modulePath);
            return context.resolveRequest(context, fullPath, platform);
        }
    }

    // Resolve @algorandfoundation/algokit-utils/algo25 subpath to its actual directory
    if (moduleName === '@algorandfoundation/algokit-utils/algo25') {
        const pkgPath = path.dirname(require.resolve('@algorandfoundation/algokit-utils/package.json'));
        return context.resolveRequest(context, path.resolve(pkgPath, 'algo25'), platform);
    }

    // Handle crypto polyfills - resolve from mobile app's node_modules
    // (native only: web resolves packages' own browser builds instead)
    if (platform !== 'web' && polyfillMap[moduleName]) {
        return {
            filePath: require.resolve(polyfillMap[moduleName]),
            type: 'sourceFile',
        };
    }

    // Web shim: react-native-quick-base64 calls TurboModuleRegistry which is
    // unavailable in browser environments — redirect to the pure-JS web shim.
    if (platform === 'web' && moduleName === 'react-native-quick-base64') {
        return {
            filePath: path.resolve(webShimsRoot, 'react-native-quick-base64.js'),
            type: 'sourceFile',
        };
    }

    // Web shim: 'crypto', 'node:crypto', and 'react-native-quick-crypto' all
    // resolve to the node-crypto.js shim on web. The babel-plugin-module-resolver
    // in babel.config.js rewrites `import ... from 'crypto'` → 'react-native-quick-crypto'
    // at compile time (before Metro's resolveRequest sees it), so we must intercept
    // the renamed specifier too. On web, the browser's SubtleCrypto API + @noble/hashes
    // replace the native bridge implementation without touching the native bridge.
    if (
        platform === 'web' && (
            moduleName === 'node:crypto' ||
            moduleName === 'crypto' ||
            moduleName === 'react-native-quick-crypto'
        )
    ) {
        return {
            filePath: path.resolve(webShimsRoot, 'node-crypto.js'),
            type: 'sourceFile',
        };
    }

    // Web stub map: native modules that have no browser equivalent get
    // same-shaped no-op shims so Metro can bundle the onboarding graph on web.
    if (platform === 'web' && webStubs[moduleName]) {
        return {
            filePath: path.resolve(webShimsRoot, webStubs[moduleName]),
            type: 'sourceFile',
        };
    }

    // Resolve @perawallet workspace packages to source files for development.
    // Convenience only — every package's dist must be correct on its own. The
    // native Falcon provider for quantum accounts comes from kms's second bundle
    // behind a `react-native` export condition, held by
    // tools/check-kms-pq-dist.mjs.
    if (moduleName === '@perawallet/wallet-core') {
        const sourcePath = path.resolve(monorepoRoot, 'packages', 'core', 'src', 'index.ts');
        try {
            require.resolve(sourcePath);
            return context.resolveRequest(context, sourcePath, platform);
        } catch {
            // Fall through to default resolution
        }
    }
    if (moduleName.startsWith('@perawallet/wallet-core-') && !moduleName.includes('devtools')) {
        const rest = moduleName.replace('@perawallet/wallet-core-', '');
        const [packageName, ...subpathParts] = rest.split('/');
        const subpath = subpathParts.join('/');
        // A subpath export can be backed by either a flat file (src/webauthn.ts)
        // or a directory barrel (src/queue/index.ts) — try both shapes.
        const candidatePaths = subpath
            ? [
                  path.resolve(monorepoRoot, 'packages', packageName, 'src', `${subpath}.ts`),
                  path.resolve(monorepoRoot, 'packages', packageName, 'src', subpath, 'index.ts'),
              ]
            : [path.resolve(monorepoRoot, 'packages', packageName, 'src', 'index.ts')];
        for (const sourcePath of candidatePaths) {
            try {
                require.resolve(sourcePath);
                return context.resolveRequest(context, sourcePath, platform);
            } catch {
                // Try the next candidate shape / fall through to default resolution
            }
        }
    }
    // Web builds must never load the real react-native-keystore (Keychain +
    // MMKV + quick-crypto), yet shared barrels still import it statically:
    // the passkeys native readers, the legacy passkey migration writer and
    // the provider's native keystore migrations. None of those run on web
    // (their callers are native-only, or gated by the web migration service
    // reporting no legacy data), so the import only has to resolve. The
    // extension's vault package stands in; it exports none of the engine's
    // names, which therefore read as undefined on web. The web engine itself
    // is @algorandfoundation/keystore-web, via extensions/provider's `.web.ts`
    // files.
    if (
        platform === 'web' &&
        moduleName === '@algorandfoundation/react-native-keystore'
    ) {
        const sourcePath = path.resolve(
            monorepoRoot,
            'extensions',
            'vault-chrome',
            'src',
            'index.ts',
        );
        return context.resolveRequest(context, sourcePath, platform);
    }
    // Subpath: App.web.tsx statically imports only the platform-chrome
    // bootstrap (getSurface/hydratePlatform/installOffscreenStorageShim) to
    // avoid pulling ChromeDatabaseService (drizzle-orm) into the
    // pre-hydration web bundle. Native
    // keeps the real react-native platform driver, so this subpath must only
    // resolve on web.
    if (
        platform === 'web' &&
        moduleName === '@perawallet/wallet-extension-platform-chrome/bootstrap'
    ) {
        const sourcePath = path.resolve(
            monorepoRoot,
            'extensions',
            'platform-chrome',
            'src',
            'bootstrap.ts',
        );
        return context.resolveRequest(context, sourcePath, platform);
    }
    if (moduleName === '@perawallet/wallet-extension-platform-driver') {
        const driverPackage =
            platform === 'web' ? 'platform-chrome' : 'platform-react-native';
        const sourcePath = path.resolve(
            monorepoRoot, 'extensions', driverPackage, 'src', 'index.ts',
        );
        return context.resolveRequest(context, sourcePath, platform);
    }
    if (moduleName.startsWith('@perawallet/wallet-extension-')) {
        const rest = moduleName.replace('@perawallet/wallet-extension-', '');
        const [packageName, ...subpathParts] = rest.split('/');
        const subpath = subpathParts.join('/');
        // A subpath export can be backed by either a flat file (src/protocol.ts)
        // or a directory barrel (src/subdir/index.ts) — try both shapes.
        const candidatePaths = subpath
            ? [
                  path.resolve(monorepoRoot, 'extensions', packageName, 'src', `${subpath}.ts`),
                  path.resolve(monorepoRoot, 'extensions', packageName, 'src', subpath, 'index.ts'),
              ]
            : [path.resolve(monorepoRoot, 'extensions', packageName, 'src', 'index.ts')];
        for (const sourcePath of candidatePaths) {
            try {
                require.resolve(sourcePath);
                return context.resolveRequest(context, sourcePath, platform);
            } catch {
                // Try the next candidate shape / fall through to default resolution
            }
        }
    }

    // Force resolution of critical packages to the mobile app's node_modules
    const forceResolveModules =
        platform === 'web'
            ? ['react', 'react-dom', '@tanstack/react-query']
            : [
                  'react',
                  'react-native',
                  'react-native-nitro-modules',
                  '@tanstack/react-query',
                  'react-dom',
                  '@react-native-community/datetimepicker',
              ];
    if (forceResolveModules.includes(moduleName)) {
        const resolvedPath = path.resolve(projectRoot, 'node_modules', moduleName);
        return context.resolveRequest(context, resolvedPath, platform);
    }

    // tslib's exports map lists `import` before `default` (1.x sends it to
    // modules/index.js, 2.x to tslib.es6.mjs), and Metro matches conditions in
    // map order, so with `import` enabled (see unstable_conditionNames below) a
    // plain `require("tslib")` from a CJS WalletConnect module lands on the ESM
    // wrapper. That wrapper destructures `__extends` off a default import of the
    // UMD build, which is undefined here, so it throws at module scope — before
    // AppRegistry.registerComponent runs, which surfaces as "App entry not
    // found" rather than as a stack in the app. Redirect to the CJS build.
    if (moduleName === 'tslib') {
        const resolved = context.resolveRequest(context, moduleName, platform);
        if (resolved?.type === 'sourceFile') {
            if (/tslib\.es6\.m?js$/.test(resolved.filePath)) {
                return {
                    type: 'sourceFile',
                    filePath: resolved.filePath.replace(
                        /tslib\.es6\.m?js$/,
                        'tslib.js',
                    ),
                };
            }
            if (/[\\/]modules[\\/]index\.js$/.test(resolved.filePath)) {
                return {
                    type: 'sourceFile',
                    filePath: path.resolve(
                        path.dirname(resolved.filePath),
                        '..',
                        'tslib.js',
                    ),
                };
            }
        }
        return resolved;
    }

    // falcon-1024 ships a dual build whose ESM entry (index.js)
    // instantiates its WASM with a module-level `await`. hermesc rejects
    // top-level await in release bundles, so the release build dies at
    // createBundleReleaseJsAndAssets; on web, Metro's module wrapper is not
    // async, so the minifier fails to parse it at all. Because this package
    // lists the `import` condition before `require` and we enable both (see
    // unstable_conditionNames above), Metro picks the ESM entry. Redirect to
    // the sibling CJS build (identical API, synchronous WASM instantiation) by
    // resolving normally and swapping the resolved entry file. Its bare
    // `__filename` read is guarded by the falcon-wasm patch in patches/.
    if (moduleName === 'falcon-1024') {
        const resolved = context.resolveRequest(context, moduleName, platform);
        if (
            resolved?.type === 'sourceFile' &&
            /[\\/]index\.js$/.test(resolved.filePath)
        ) {
            return {
                type: 'sourceFile',
                filePath: resolved.filePath.replace(/index\.js$/, 'index.cjs'),
            };
        }
        return resolved;
    }

    // viem ships stub accounts/ and chains/ package.json files whose `main`
    // points at _cjs, and native Metro's mainFields pick them over viem's exports
    // map. Two copies then load and `instanceof BaseError` fails across entry
    // points, so swap the resolved _cjs path for its _esm twin.
    if (moduleName === 'viem' || moduleName.startsWith('viem/')) {
        const resolved = context.resolveRequest(context, moduleName, platform);
        if (
            resolved?.type === 'sourceFile' &&
            /[\\/]viem[\\/]_cjs[\\/]/.test(resolved.filePath)
        ) {
            return {
                type: 'sourceFile',
                filePath: resolved.filePath.replace(
                    /([\\/]viem[\\/])_cjs([\\/])/,
                    '$1_esm$2',
                ),
            };
        }
        return resolved;
    }

    // Chain to the standard Metro resolver
    try {
        return context.resolveRequest(context, moduleName, platform);
    } catch (error) {
        // Fix for @noble/hashes exports issue - Metro sometimes appends .js to subpaths
        // that are only exported without the extension in package.json
        if (moduleName.includes('@noble/hashes') && moduleName.endsWith('.js')) {
            const fixedModuleName = moduleName.substring(0, moduleName.length - 3);
            try {
                return context.resolveRequest(context, fixedModuleName, platform);
            } catch {
                // If it still fails, throw original error
            }
        }
        throw error;
    }
};

// Wraps the resolver rather than living inside it: every early `return` above
// is a path the swap would otherwise miss, and several of them (the alias
// branch in particular) re-enter Metro's own resolver, not this one.
const resolveRequest = (context, moduleName, platform) => {
    // Web only: the extension ships this bundle, and the stubs below keep a
    // left-out family's library out of the native ones.
    if (platform === 'web') {
        assertSdkIncluded(moduleName, context.originModulePath, absentSdks);
    }
    const resolved = customResolveRequest(context, moduleName, platform);
    if (resolved?.type !== 'sourceFile') return resolved;
    assertNotTestOnly(resolved.filePath);
    const stub = buildStubs[resolved.filePath];
    return stub ? { type: 'sourceFile', filePath: stub } : resolved;
};

/** @type {import('expo/metro-config').MetroConfig} */
const config = {
    ...defaultConfig,
    watchFolders,
    transformer: {
        ...defaultConfig.transformer,
        babelTransformerPath: require.resolve('./metro-raw-transformer.js'),
    },
    resolver: {
        ...defaultConfig.resolver,
        nodeModulesPaths,
        assetExts: assetExts.filter((ext) => ext !== 'svg'),
        sourceExts: [...sourceExts, 'svg', 'sql'],
        // Honor the `import` (and `require`) export conditions. Several
        // @algorandfoundation packages (e.g. react-native-keystore) ship an
        // `exports` map with only an `import` condition — no `default`/
        // `react-native` fallback — so with package-exports enabled Metro's
        // default iOS/Android conditions ([react-native, default]) match
        // nothing and the module fails to resolve ("could not be found").
        // Adding these conditions lets Metro resolve those entries. It's
        // additive: packages that expose react-native/default still match those
        // first (exports matching is keyed by the package's own condition order).
        unstable_conditionNames: ['require', 'import'],
        resolveRequest,
    },
};

module.exports = config;