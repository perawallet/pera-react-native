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

import { defineConfig } from 'vitest/config'
import { coverageConfig } from '@perawallet/wallet-core-devtools/vitest/coverage'
import {
    poolConfig,
    vmGlobalsSetup,
} from '@perawallet/wallet-core-devtools/vitest/pool'
import react from '@vitejs/plugin-react'
import svgr from 'vite-plugin-svgr'
import path from 'path'
import {
    distResolvedPackages,
    distResolvedRoots,
    monorepoRoot,
    rneuiImageRequires,
    sharedRedirections,
    singletons,
    testUtil,
} from './vitest.shared'
import {
    type AliasEntry,
    tsconfigPathAliases,
    workspaceSourceAliases,
} from './vitest.aliases'

// Specific to the unit and integration projects: the upgrade replay boots the
// real keystore and platform services, so it does not take these two.
const redirections: AliasEntry[] = [
    ...sharedRedirections,
    {
        // Alias target for specs that vi.unmock the driver; by default
        // mocks/platform.ts (loaded in vitest.setup.ts) shadows it.
        find: '@perawallet/wallet-extension-platform-driver',
        replacement: testUtil('platform-driver-test.ts'),
    },
    {
        // In-memory replacement for the MMKV+AES-GCM React-Native
        // keystore. Lets `kms` run end-to-end (commit/remove/clear/
        // export) without native crypto deps.
        find: '@algorandfoundation/react-native-keystore',
        replacement: testUtil('algorand-keystore-test.ts'),
    },
]

// Need a real Node realm, which the vmThreads pool's per-file context isn't:
// they redefine `window.location` or reach Node's module internals.
const forksOnlySpecs = [
    '__tests__/metro-resolver.spec.ts',
    'src/components/CameraTabResult/__tests__/CameraTabResult.web.spec.tsx',
    'src/modules/dapp/hooks/__tests__/useDappRequest.spec.ts',
]

export default defineConfig({
    plugins: [
        // Metro compiles every .svg import to a component (react-native-svg
        // transformer); svgr's default only does so for `?react`, which left
        // the import a data-URL string that React then tried to use as a tag.
        // The root stands in for react-native-svg's: it flattens the array
        // `style` PWIcon passes (a DOM <svg> rejects one) and maps testID.
        svgr({
            include: '**/*.svg',
            svgrOptions: {
                expandProps: 'start',
                svgProps: {
                    'data-testid': '{props.testID}',
                    style: '{[props.style].flat(Infinity).reduce((merged, entry) => Object.assign(merged, entry), {})}',
                },
            },
        }),
        react(),
        rneuiImageRequires,
    ],
    assetsInclude: ['**/*.svg'],
    resolve: {
        alias: [
            ...redirections,
            ...singletons,
            ...tsconfigPathAliases(path.resolve(__dirname, './tsconfig.json')),
            // Vitest-only shorthand for `src/`: Metro and Babel don't resolve it, so app code must not use it.
            { find: '@', replacement: path.resolve(__dirname, './src') },
            {
                // The `/test-utils` sub-export is consumed by msw-handlers
                // files across packages (validateMockResponse / -Request).
                // Aliased to source so changes don't require rebuilding the
                // shared package's dist between iterations.
                find: '@perawallet/wallet-core-shared/test-utils',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/shared/src/test-utils/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-shared/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/shared/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-shared/queue',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/shared/src/queue/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-shared',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/shared/src/index.ts',
                ),
            },
            {
                // Aliased to source like shared: without it the passwords
                // screens' specs resolve the package through its dist, so they
                // only pass on a machine that has already built it.
                find: '@perawallet/wallet-core-passwords',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/passwords/src/index.ts',
                ),
            },
            {
                // Replace the throwing production stub with an in-memory test
                // implementation so flow tests can exercise real platform-aware
                // code paths (key-value storage, biometrics opt-in, etc.).
                // See apps/mobile/src/test-utils/platform-driver-test.ts.
                find: '@perawallet/wallet-extension-platform-driver',
                replacement: path.resolve(
                    __dirname,
                    './src/test-utils/platform-driver-test.ts',
                ),
            },
            {
                // In-memory replacement for the MMKV+AES-GCM React-Native
                // keystore. Lets `kms` run end-to-end (commit/remove/clear/
                // export) without native crypto deps.
                // See apps/mobile/src/test-utils/algorand-keystore-test.ts.
                find: '@algorandfoundation/react-native-keystore',
                replacement: path.resolve(
                    __dirname,
                    './src/test-utils/algorand-keystore-test.ts',
                ),
            },
            {
                // Ledger BLE/USB extensions transitively load native bluetooth
                // libraries that don't parse under jsdom. Stub at the
                // extension boundary; HW-wallet tests can override per-test.
                find: '@perawallet/wallet-extension-ledger-react-native-usb',
                replacement: path.resolve(
                    __dirname,
                    './src/test-utils/ledger-extension-stub.ts',
                ),
            },
            {
                // Platform-agnostic types/errors/constants, now its own
                // package (it has no react-native dependency, and the two web
                // transports were reaching it through a package named
                // "react-native"). Safe to alias straight to source. MUST come
                // before the ledger-react-native alias below so prefix
                // matching doesn't shadow it.
                find: '@perawallet/wallet-extension-ledger-shared',
                replacement: path.resolve(
                    __dirname,
                    '../../extensions/ledger-shared/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-extension-ledger-react-native',
                replacement: path.resolve(
                    __dirname,
                    './src/test-utils/ledger-extension-stub.ts',
                ),
            },
            {
                find: '@perawallet/wallet-extension-provider',
                replacement: path.resolve(
                    __dirname,
                    '../../extensions/provider/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-extension-platform',
                replacement: path.resolve(
                    __dirname,
                    '../../extensions/platform/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-age-gate',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/age-gate/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-analytics',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/analytics/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-nfd/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/nfd/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-accounts/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/accounts/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-accounts',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/accounts/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-card/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/card/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-backup/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/backup/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-backup',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/backup/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-assets/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/assets/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-assets',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/assets/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-blockchain/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/blockchain/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-blockchain',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/blockchain/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-config',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/config/src/index.ts',
                ),
            },
            {
                // More specific deep-import alias must come BEFORE the
                // package's main alias so prefix matching doesn't shadow it.
                find: '@perawallet/wallet-core-currencies/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/currencies/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-currencies',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/currencies/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-contacts',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/contacts/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-walletconnect',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/walletconnect/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-settings',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/settings/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-kms',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/kms/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-transactions/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/transactions/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-transactions',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/transactions/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-onramp/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/onramp/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-onramp',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/onramp/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-fee-delegation/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/fee-delegation/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-fee-delegation',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/fee-delegation/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-swaps/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/swaps/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-swaps',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/swaps/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-polling/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/polling/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-polling',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/polling/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-devtools',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/devtools/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-signing',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/signing/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-ledger',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/ledger/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-security',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/security/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-messages/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/messages/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-messages',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/messages/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-multisig/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/multisig/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-multisig',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/multisig/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-device/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/device/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-device',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/device/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-banners/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/banners/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-banners',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/banners/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-remote-config',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/remote-config/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-staking/test-handlers',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/staking/src/test-handlers.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-staking',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/staking/src/index.ts',
                ),
            },
            {
                find: '@perawallet/wallet-core-notifications',
                replacement: path.resolve(
                    __dirname,
                    '../../packages/notifications/src/index.ts',
                ),
            },
            {
                find: '@tanstack/react-query',
                replacement: path.resolve(
                    __dirname,
                    './node_modules/@tanstack/react-query',
                ),
            },
        ],
        extensions: [
            '.mjs',
            '.js',
            '.mts',
            '.ts',
            '.jsx',
            '.tsx',
            '.json',
            '.d.ts',
        ],
        preserveSymlinks: false,
    },
    optimizeDeps: {
        esbuildOptions: {
            loader: {
                '.js': 'jsx',
            },
        },
    },
    test: {
        ...poolConfig,
        coverage: {
            ...coverageConfig,
            exclude: [
                ...coverageConfig.exclude,
                // Module screens, components and routes are covered by flow
                // tests, not unit tests (docs/TESTING.md), so counting them
                // measured nothing we act on. Hooks (`use*`) still count.
                'src/modules/**/[A-Z]*.tsx',
                'src/**/routes/**',
                'src/**/*.catalog.{ts,tsx}',
            ],
        },
        globals: true,
        environment: 'jsdom',
        // Known-noise warnings (react-native-web props reaching DOM
        // elements, list keys, act() nudges, i18next init) generate
        // thousands of worker→main onUserConsoleLog RPCs. Under a CI
        // coverage run the busy main process only drains that queue at run
        // end, where the stragglers race environment teardown and fail an
        // all-green run with EnvironmentTeardownError: 'Closing rpc while
        // "onUserConsoleLog" was pending'. onConsoleLog runs in the worker,
        // so dropping the noise here means those RPCs never exist. Real
        // logs and failures are unaffected.
        onConsoleLog(log: string): boolean | undefined {
            if (
                /React does not recognize the `\w+` prop on a DOM element/.test(
                    log,
                ) ||
                log.includes(
                    'Each child in a list should have a unique "key" prop',
                ) ||
                log.includes('not wrapped in act(') ||
                log.includes('You will need to pass in an i18next instance')
            ) {
                return false
            }
            return undefined
        },
        server: {
            deps: {
                inline: [/@react-navigation/, /@rneui\//],
            },
        },
        // Two projects so unit and integration tests get different setup
        // files. The integration project's setup unmocks the heavy
        // @perawallet/wallet-core-* package mocks so flow tests exercise real
        // domain code; unit tests keep the speed-oriented mocks.
        projects: [
            {
                extends: true,
                test: {
                    name: 'unit',
                    setupFiles: [vmGlobalsSetup, './vitest.setup.ts'],
                    // apps/browser's offscreen host is headless production
                    // code that lives with the extension shell, but its specs
                    // were written against this project's React Native mock
                    // environment (the React Native mock setup above) and need it —
                    // wallet-core packages pull native modules in transitively
                    // when their stores evaluate. Running them here is cheaper
                    // and less brittle than duplicating that environment in
                    // apps/browser, whose own vitest is deliberately minimal.
                    // `__tests__/` holds the build-config specs (app.config,
                    // production icons) and is NOT under src/. It ran on the
                    // default glob until this include was added for the browser
                    // entry above — keep it listed or those specs go unrun.
                    // `plugins/__tests__/` needs its own entry for the same
                    // reason: it is a sibling of `__tests__/`, not a child, so
                    // the config-plugin specs matched nothing and never ran.
                    include: [
                        'src/**/*.spec.{ts,tsx}',
                        '__tests__/**/*.spec.{ts,tsx}',
                        'plugins/__tests__/**/*.spec.{ts,tsx}',
                        '../browser/src/offscreen/**/*.spec.{ts,tsx}',
                    ],
                    exclude: [
                        '**/node_modules/**',
                        '**/dist/**',
                        '**/__integration__/**',
                        ...forksOnlySpecs,
                    ],
                },
            },
            {
                extends: true,
                test: {
                    name: 'unit-forks',
                    pool: 'forks',
                    setupFiles: ['./vitest.setup.ts'],
                    include: forksOnlySpecs,
                },
            },
            {
                extends: true,
                resolve: {
                    alias: [
                        {
                            // Flow tests that reach the cloud-backup KDF get a
                            // fast deterministic Argon2 stand-in (see the file);
                            // unit tests don't reach it, so scope this to the
                            // integration project.
                            find: /^crypto$/,
                            replacement: path.resolve(
                                __dirname,
                                './src/test-utils/node-crypto-with-argon2.ts',
                            ),
                        },
                    ],
                },
                test: {
                    name: 'integration',
                    setupFiles: [
                        vmGlobalsSetup,
                        './vitest.realm-setup.ts',
                        './vitest.setup.ts',
                        './vitest.integration-setup.ts',
                    ],
                    include: ['src/__integration__/**/*.spec.{ts,tsx}'],
                    // Flows run real key derivation and several screen
                    // transitions, which routinely outrun vitest's 5s default.
                    testTimeout: 30_000,
                    // Flow tests mount real screens whose queries can still be
                    // in flight when the file ends. Routing their console output
                    // through the worker RPC makes a late log race teardown
                    // ("EnvironmentTeardownError: Closing rpc while
                    // onUserConsoleLog was pending"), failing a run in which
                    // every test passed. Logs still print, just not via RPC.
                    disableConsoleIntercept: true,
                },
            },
        ],
    },
})
