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

/* eslint-disable @typescript-eslint/no-require-imports */
// `vi.mock` factories are hoisted to the top of the module — top-level
// imports aren't bound when they run, so the factories below `require('react')`.

import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest'

// Start from the unit setup's native-module, navigation and package mocks,
// then opt back into the real code below. Running native firebase, keychain,
// etc. under jsdom would explode.
import './vitest.setup'

// The store module, not the bottom-sheet barrel: the barrel pulls in the real
// PW components, whose imports would load the platform driver before a test
// file's own vi.unmock of it could take effect.
import { useBottomSheetStore } from './src/modules/bottom-sheet/store/bottomSheetStore'
import { setTestTheme } from './src/test-utils/test-theme'
import { getTheme } from './src/theme/theme'
import { onUnhandledRequest, server } from './src/test-utils/msw-server'

setTestTheme(getTheme('light'))

// Registered before any file-level hook, so a file's beforeAll/beforeEach
// `server.use(...)` lands on a listening server and the reset runs after the
// file's own afterEach. Handlers added in beforeAll are gone after the first
// test; per-test handlers belong in beforeEach.
beforeAll(() => server.listen({ onUnhandledRequest }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

// The app registers chain adapters before React mounts; flows render without
// that bootstrap. Imported here rather than at the top so the chain packages
// load after a test file's own vi.unmock calls have taken effect. The first
// file on a worker transforms every chain package here, which outruns the
// default hook timeout on a loaded runner.
beforeAll(async () => {
    const { registerChainAdapters } =
        await import('./src/bootstrap/chain-adapters')
    registerChainAdapters()
}, 60_000)

// An account read a list didn't wait for (a chain that failed before) can
// outlive its test. Registered after the MSW reset, so it runs first: the read
// settles against this test's handlers and database, not the next one's.
afterEach(async () => {
    const { settleAccountFetches } =
        await import('@perawallet/wallet-core-accounts')
    await settleAccountFetches()
})

// The connections runtime is memoised per JS runtime; each test mounts its own.
// Imported from the reset slot alone so no spec loads every handler package.
afterEach(async () => {
    const { resetConnectionsRuntimeForTesting } =
        await import('./src/modules/connections/providers/connectionsRuntimeReset')
    resetConnectionsRuntimeForTesting()
})

// The bottom-sheet store is a module-scoped singleton, so requests opened in one
// test survive into the next unless reset.
afterEach(() => {
    useBottomSheetStore.getState().resetState()
})

// Every swap fixture reuses `quote-1`; a quote ordered by one test would read
// as spent in the next.
afterEach(async () => {
    const { useOrderedSwapQuotesStore } =
        await import('@packages/swaps/src/store/orderedSwapQuotesStore')
    useOrderedSwapQuotesStore.getState().resetState()
})

// No flow may hand the pipeline a sign request in the Algorand-transaction
// shape: every source builds chain-neutral transactions. Loaded lazily, like
// the chain adapters above, so the signing package loads after any vi.unmock.
// Loading it pulls in the signing package, which a file that never signs
// hasn't loaded yet, so it gets its own timeout rather than a test hook's.
let watchSignRequests:
    | (typeof import('./src/test-utils/legacyTransactionRequestGuard'))['watchLegacyTransactionRequests']
    | undefined
let stopWatchingSignRequests: (() => string[]) | undefined
beforeAll(async () => {
    ;({ watchLegacyTransactionRequests: watchSignRequests } =
        await import('./src/test-utils/legacyTransactionRequestGuard'))
}, 60_000)
beforeEach(() => {
    stopWatchingSignRequests = watchSignRequests?.().stop
})
afterEach(() => {
    const offenders = stopWatchingSignRequests?.() ?? []
    stopWatchingSignRequests = undefined
    if (offenders.length > 0) {
        throw new Error(
            `Sign requests built from Algorand transactions instead of chain-neutral ones: ${offenders.join(', ')}`,
        )
    }
})

// ...but opt OUT of the wallet-core-* mocks: integration tests run the real
// domain code, and MSW is the only thing standing in.
//
// Keep the `wallet-extension-*` mocks — those hit MMKV, biometrics and secure
// storage, which only work on a real device.
vi.unmock('@perawallet/wallet-core-shared')
vi.unmock('@perawallet/wallet-core-currencies')
vi.unmock('@perawallet/wallet-core-assets')
vi.unmock('@perawallet/wallet-core-projects')
vi.unmock('@perawallet/wallet-core-discover')
vi.unmock('@perawallet/wallet-core-walletconnect')
vi.unmock('@perawallet/wallet-core-swaps')
vi.unmock('@perawallet/wallet-core-background')
vi.unmock('@perawallet/wallet-core-settings')
vi.unmock('@perawallet/wallet-core-contacts')
vi.unmock('@perawallet/wallet-core-staking')

// Flows render the real design system on react-native-web: the unit setup's
// PWIcon and @rneui stubs come off, and only the native-only react-native
// APIs stay stubbed, so Platform still reads as iOS and Alert/Linking/AppState
// remain spies.
vi.unmock('@components/core/PWIcon/PWIcon')
vi.unmock('@rneui/themed')
vi.mock('react-native', async () => {
    const reactNativeWeb =
        await vi.importActual<typeof import('react-native')>('react-native')
    const { createReactNativeApiMocks } =
        await import('./src/test-utils/mocks/react-native-apis')
    return { ...reactNativeWeb, ...createReactNativeApiMocks() }
})

// Pre-accept the default terms version so its blocking sheet doesn't pop over
// unrelated onboarding tests. The literals mirror the app's constants without
// pulling app modules into the harness.
beforeEach(async () => {
    const { useSettingsStore } =
        await import('@perawallet/wallet-core-settings')
    useSettingsStore.getState().setPreference('acceptedTermsVersion', '1')
})

// Real provider / kms / accounts code runs end-to-end against in-memory storage:
// the keystore is aliased to src/test-utils/algorand-keystore-test.ts, and platform
// services come from the driver mock in src/test-utils/mocks/platform.ts unless a
// spec unmocks it to reach src/test-utils/platform-driver-test.ts.
vi.unmock('@perawallet/wallet-extension-provider')
vi.unmock('@perawallet/wallet-core-kms')
vi.unmock('@perawallet/wallet-core-accounts')
vi.unmock('@perawallet/wallet-core-chain-algorand/blockchain')
vi.unmock('@perawallet/wallet-core-chain-shared')

// The send/swap pipelines fire a background task that awaits chain confirmation
// after submission returns. Against MSW that poll never resolves, so it logs
// late — and during worker teardown that surfaces as `EnvironmentTeardownError`
// and fails the run. Resolving immediately removes the race; no flow test wires
// an onConfirmed handler, so nothing else changes.
vi.mock('@algorandfoundation/algokit-utils', async () => {
    const actual = await vi.importActual<
        typeof import('@algorandfoundation/algokit-utils')
    >('@algorandfoundation/algokit-utils')
    return {
        ...actual,
        waitForConfirmation: vi.fn().mockResolvedValue(undefined),
    }
})

// The unit-test navigator stubs only render the initial screen, so swap in the
// stack-based test navigator that flow tests can actually traverse. Bottom-tabs
// is rare in flow tests, so its stub stays.
vi.mock('@react-navigation/native', async () => {
    const nav = await import('./src/test-utils/test-navigator')
    return nav
})

vi.mock('@react-navigation/native-stack', async () => {
    const nav = await import('./src/test-utils/test-navigator')
    return {
        createNativeStackNavigator: nav.createNativeStackNavigator,
    }
})

vi.mock('@react-navigation/stack', async () => {
    const nav = await import('./src/test-utils/test-navigator')
    return {
        createStackNavigator: nav.createNativeStackNavigator,
    }
})

// `lottie-react-native` ships Flow-typed source that vite's parser can't
// read. Replace with a no-op view so screens that show animations (e.g.
// TransactionProcessingScreen) mount cleanly under jsdom.
vi.mock('lottie-react-native', () => {
    const React = require('react')
    return {
        default: (props: Record<string, unknown>) =>
            React.createElement('div', {
                'data-testid': props.testID ?? 'LottieView',
            }),
    }
})

// These reach expo-modules-core's native `EventEmitter`/`SharedRef`, which only
// resolves under a real React-Native runtime. NFT detail screens use them via
// MediaCarousel, so stub the parts those screens read.
vi.mock('expo-video', () => {
    const React = require('react')
    return {
        VideoView: (props: Record<string, unknown>) =>
            React.createElement('div', {
                ...props,
                'data-testid': 'VideoView',
            }),
        useVideoPlayer: () => ({
            play: () => {},
            pause: () => {},
            replace: () => {},
            release: () => {},
        }),
    }
})

vi.mock('expo-audio', () => ({
    useAudioPlayer: () => ({
        play: () => {},
        pause: () => {},
        release: () => {},
    }),
    AudioModule: { setAudioModeAsync: vi.fn() },
}))

vi.mock('expo-file-system', () => {
    // The ASB import screen uses the static `File.pickFileAsync` to surface
    // the native picker and then reads `.text()` on the picked file.
    // Tests override the `pickFileAsync` vi.fn() per-case to supply backup
    // contents — see `__integration__/onboarding-import-asb.spec.tsx`.
    // `stagedFiles` instead constructs `new File(directory, fileName)` in a
    // `Directory` of its own, and lists and deletes those.
    class File {
        name = 'mock-file.txt'
        uri = 'file:///test/mock-file.txt'
        exists = true
        constructor(...parts: unknown[]) {
            const path = parts
                .filter((part): part is string => typeof part === 'string')
                .join('/')
            if (path) {
                this.name = path
                this.uri = `file://${path}`
            }
        }
        create(_options?: unknown): void {}
        delete(): void {}
        async text(): Promise<string> {
            return ''
        }
        async read(): Promise<string> {
            return ''
        }
        write(_data: unknown): void {}
        get parentDirectory(): Directory {
            return new Directory()
        }
        static pickFileAsync = vi.fn(async () => ({
            result: new File(),
            canceled: false,
        }))
    }
    class Directory {
        name = 'mock-directory'
        exists = true
        create(_options?: unknown): void {}
        delete(): void {}
        list(): File[] {
            return []
        }
    }
    return {
        File,
        Directory,
        Paths: { document: '/test/document', cache: '/test/cache' },
        documentDirectory: '/test/document/',
        cacheDirectory: '/test/cache/',
    }
})

// expo-image-picker's native entry crashes under jsdom resolving
// `./ImportMetaRegistry`; the contact form only needs the picker to decline.
vi.mock('expo-image-picker', () => ({
    getMediaLibraryPermissionsAsync: vi.fn(async () => ({
        granted: true,
        canAskAgain: true,
    })),
    requestMediaLibraryPermissionsAsync: vi.fn(async () => ({
        granted: true,
    })),
    launchImageLibraryAsync: vi.fn(async () => ({
        canceled: true,
        assets: [],
    })),
}))

vi.mock('expo-media-library', () => ({
    requestPermissionsAsync: vi.fn().mockResolvedValue({ granted: true }),
    saveToLibraryAsync: vi.fn().mockResolvedValue(undefined),
    createAssetAsync: vi.fn().mockResolvedValue({ id: 'asset-id' }),
}))

// react-native-pager-view ships Flow-typed source the vite parser
// rejects. NFT detail screens reach it via MediaCarousel + the
// fullscreen viewer; replace with a passthrough container.
vi.mock('react-native-pager-view', () => {
    const React = require('react')
    return {
        default: React.forwardRef(
            (props: Record<string, unknown>, _ref: unknown) =>
                React.createElement(
                    'div',
                    { ...props, 'data-testid': 'PagerView' },
                    (props as { children?: unknown }).children,
                ),
        ),
    }
})

// PWSlideToConfirm confirms via a gesture-handler pan and a reanimated worklet,
// neither of which fires under jsdom — the gesture mock makes `onEnd` a no-op.
// Flow tests only need to TRIGGER confirmation, so this keeps the same testID
// and calls `onConfirm` on click. The gesture mechanics have their own spec.
// `isLoading` is exposed as `data-loading` (distinct from `disabled`, which
// merges both flags) so flow tests can assert the in-flight phase.
vi.mock('@components/core/PWSlideToConfirm', () => {
    const React = require('react')
    return {
        PWSlideToConfirm: ({
            title,
            onConfirm,
            isLoading,
            isDisabled,
            testID,
        }: {
            title?: string
            onConfirm?: () => void
            isLoading?: boolean
            isDisabled?: boolean
            testID?: string
        }) =>
            React.createElement(
                'button',
                {
                    'data-testid': testID,
                    'data-loading': isLoading ? 'true' : 'false',
                    disabled: !!isLoading || !!isDisabled,
                    onClick: () => {
                        if (!isLoading && !isDisabled) onConfirm?.()
                    },
                },
                title,
            ),
    }
})
