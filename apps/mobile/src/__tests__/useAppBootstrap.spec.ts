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

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import * as SplashScreen from 'expo-splash-screen'
import { databaseRecovery } from '../bootstrap/databaseRecovery'
import { useAppBootstrap } from '../useAppBootstrap'
import { STALL_LIMIT_MS } from '@hooks/useHasStalled'

const mocks = vi.hoisted(() => {
    // Mirrors the provider's class so `instanceof` works against the mocked
    // module.
    class KeystoreHydrationError extends Error {
        readonly failedIds: string[]
        constructor(failedIds: string[]) {
            super('keystore hydration failed')
            this.name = 'KeystoreHydrationError'
            this.failedIds = failedIds
        }
    }
    class KeystoreMasterKeyError extends Error {
        readonly reason: string
        constructor(reason: string) {
            super(`keystore master key unreadable: ${reason}`)
            this.name = 'KeystoreMasterKeyError'
            this.reason = reason
        }
    }
    const bindMigrationOutcomeSink = vi.fn()
    const provider = {
        initialize: vi.fn(),
        database: {},
        keyValueStorage: {},
        crashReporting: {},
        deviceInfo: {
            getAppName: () => 'Pera',
            getAppPackage: () => 'com.pera',
            getAppVersion: () => '1.0.0',
            getDevicePlatform: () => 'ios',
            getDeviceLocale: () => 'en',
            getDeviceLocales: () => ['en-US'],
            getDeviceOSVersion: () => '17',
            getDeviceModelId: () => 'iPhone',
            getUserAgent: () => 'ua',
        },
        remoteConfig: {
            getBooleanValue: vi.fn(
                (_key: string, fallback?: boolean) => fallback ?? false,
            ),
            getStringValue: vi.fn(
                (_key: string, fallback?: string) => fallback ?? '',
            ),
        },
    }
    return {
        provider,
        bindMigrationOutcomeSink,
        KeystoreHydrationError,
        KeystoreMasterKeyError,
        runKeystoreMaintenance: vi.fn(),
        canOpenReplacementKeystore: vi.fn(() => false),
        getProvider: vi.fn(() => provider),
        initializeDatabase: vi.fn(),
        getDatabase: vi.fn(() => ({})),
        seedNativeAssets: vi.fn(),
        initializeSyncService: vi.fn(),
        setOnConfirmedHandler: vi.fn(),
        createAsyncStoragePersister: vi.fn(() => ({ persistClient: vi.fn() })),
        runPasskeyAutofillBootstrap: vi.fn(),
        loggerError: vi.fn(),
        loggerWarn: vi.fn(),
        configOverrides: {} as Record<string, string | boolean | number>,
        settingsState: { language: 'system' as string },
        settingsHasHydrated: vi.fn(() => true),
        settingsOnFinishHydration: vi.fn(
            (_fn: (state: unknown) => void) => () => {},
        ),
        i18nChangeLanguage: vi.fn().mockResolvedValue(undefined),
        i18nLanguage: 'en',
        accountsHasHydrated: vi.fn(() => true),
        accountsOnFinishHydration: vi.fn(
            (_fn: (state: unknown) => void) => () => {},
        ),
        applyLaunchAccountPreference: vi.fn(),
        hydrateAccountChainStates: vi.fn(),
        settleCardSession: vi.fn(),
        backfillAccountRecords: vi.fn(),
        requireNewPinIfLost: vi.fn(async () => undefined),
        reconcileAccountsAndKeys: vi.fn(),
        restartApp: vi.fn(),
    }
})

vi.mock('@perawallet/wallet-extension-provider', () => ({
    usePeraProvider: () => mocks.provider,
    runKeystoreMaintenance: mocks.runKeystoreMaintenance,
    getProvider: mocks.getProvider,
    KeystoreHydrationError: mocks.KeystoreHydrationError,
    KeystoreMasterKeyError: mocks.KeystoreMasterKeyError,
    canOpenReplacementKeystore: mocks.canOpenReplacementKeystore,
}))

vi.mock('@perawallet/wallet-core-database', () => ({
    initializeDatabase: mocks.initializeDatabase,
    getDatabase: mocks.getDatabase,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    seedNativeAssets: mocks.seedNativeAssets,
}))

vi.mock('@perawallet/wallet-core-background', () => ({
    createSyncStorePorts: vi.fn(() => ({})),
    initializeSyncService: mocks.initializeSyncService,
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    broadcasterChainAdapters: {
        list: () => [{ setOnConfirmedHandler: mocks.setOnConfirmedHandler }],
    },
}))

vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', () => ({
    derivePQKeygenSeed: (entropy: Uint8Array) => entropy,
}))

vi.mock('@tanstack/query-async-storage-persister', () => ({
    createAsyncStoragePersister: mocks.createAsyncStoragePersister,
}))

vi.mock('expo-splash-screen', () => ({
    hideAsync: vi.fn(),
    preventAutoHideAsync: vi.fn(),
}))

vi.mock('../bootstrap/requireNewPinIfLost', () => ({
    requireNewPinIfLost: mocks.requireNewPinIfLost,
}))

vi.mock('../providers/QueryProvider', () => ({
    queryClient: {},
}))

vi.mock('../bootstrap/migration-outcome-sink', () => ({
    bindMigrationOutcomeSink: mocks.bindMigrationOutcomeSink,
}))

vi.mock('@utils/restartApp', () => ({
    restartApp: mocks.restartApp,
}))

vi.mock('../bootstrap/passkey-autofill', () => ({
    runPasskeyAutofillBootstrap: mocks.runPasskeyAutofillBootstrap,
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    useSettingsStore: {
        getState: () => mocks.settingsState,
        persist: {
            hasHydrated: mocks.settingsHasHydrated,
            onFinishHydration: mocks.settingsOnFinishHydration,
        },
    },
}))

vi.mock('../bootstrap/settleCardSession', () => ({
    settleCardSession: () => mocks.settleCardSession(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    backfillAccountRecords: () => mocks.backfillAccountRecords(),
    hydrateAccountChainStates: () => mocks.hydrateAccountChainStates(),
    reconcileAccountsAndKeys: (options: unknown) =>
        mocks.reconcileAccountsAndKeys(options),
    useAccountsStore: {
        getState: () => ({
            applyLaunchAccountPreference: mocks.applyLaunchAccountPreference,
        }),
        persist: {
            hasHydrated: mocks.accountsHasHydrated,
            onFinishHydration: mocks.accountsOnFinishHydration,
        },
    },
}))

vi.mock('../i18n', () => ({
    i18n: {
        get language() {
            return mocks.i18nLanguage
        },
        changeLanguage: mocks.i18nChangeLanguage,
    },
}))

// The real `readRemoteConfigWithOverrides` is imported from its own module
// rather than stubbed: bootstrap and the hook must share one implementation,
// so a stub here would test nothing. The package barrel itself can't be
// `importActual`'d — it pulls the zustand store, which registers itself
// against the (mocked) shared logger.
vi.mock('@perawallet/wallet-core-remote-config', async () => {
    const { readRemoteConfigWithOverrides } =
        await import('../../../../packages/remote-config/src/utils/readRemoteConfigWithOverrides')
    return {
        RemoteConfigKeys: {
            enable_language_selection: 'enable_language_selection',
            active_locales: 'active_locales',
        },
        readRemoteConfigWithOverrides,
        useRemoteConfigStore: {
            getState: () => ({ configOverrides: mocks.configOverrides }),
        },
    }
})

vi.mock('@perawallet/wallet-core-shared', () => ({
    toError: (e: unknown) => (e instanceof Error ? e : new Error(String(e))),
    logger: {
        error: mocks.loggerError,
        warn: mocks.loggerWarn,
        debug: vi.fn(),
        info: vi.fn(),
    },
    updateBackendHeaders: vi.fn(),
    stringifyTypedJson: (value: unknown) => value,
    parseTypedJson: (value: unknown) => value,
}))

describe('useAppBootstrap', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        mocks.provider.initialize.mockResolvedValue({
            notifications: Promise.resolve({ token: 'fcm-token' }),
        })
        mocks.runKeystoreMaintenance.mockResolvedValue({
            repair: { repaired: 0, failed: 0 },
            passkeySplit: { split: [], normalized: [], failed: [] },
            failedDecodeIds: [],
        })
        mocks.bindMigrationOutcomeSink.mockClear()
        mocks.provider.initialize.mockClear()
        mocks.initializeDatabase.mockResolvedValue(undefined)
        mocks.seedNativeAssets.mockResolvedValue(undefined)
        mocks.hydrateAccountChainStates.mockResolvedValue(undefined)
        mocks.reconcileAccountsAndKeys.mockReset()
        mocks.reconcileAccountsAndKeys.mockResolvedValue(undefined)
        mocks.runPasskeyAutofillBootstrap.mockResolvedValue(undefined)
        mocks.configOverrides = {}
        mocks.settingsState.language = 'system'
        mocks.settingsHasHydrated.mockReturnValue(true)
        mocks.settingsOnFinishHydration.mockImplementation(() => () => {})
        mocks.i18nChangeLanguage.mockResolvedValue(undefined)
        mocks.i18nLanguage = 'en'
        mocks.provider.remoteConfig.getBooleanValue.mockImplementation(
            (_key: string, fallback?: boolean) => fallback ?? false,
        )
        mocks.provider.remoteConfig.getStringValue.mockImplementation(
            (_key: string, fallback?: string) => fallback ?? '',
        )
        mocks.provider.deviceInfo.getDeviceLocales = () => ['en-US']
        mocks.accountsHasHydrated.mockReturnValue(true)
        mocks.accountsOnFinishHydration.mockImplementation(() => () => {})
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    it('bootstraps successfully: bootstrapped true, initError false, persister set, splash hidden', async () => {
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
        expect(result.current.persister).toBeDefined()
        expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1)
        expect(mocks.backfillAccountRecords).toHaveBeenCalledTimes(1)
    })

    it('reconciles accounts and keys after the record backfill and before the chain-state slice hydrates', async () => {
        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.reconcileAccountsAndKeys).toHaveBeenCalledTimes(1)
        expect(
            mocks.backfillAccountRecords.mock.invocationCallOrder[0],
        ).toBeLessThan(
            mocks.reconcileAccountsAndKeys.mock.invocationCallOrder[0],
        )
        expect(
            mocks.reconcileAccountsAndKeys.mock.invocationCallOrder[0],
        ).toBeLessThan(
            mocks.hydrateAccountChainStates.mock.invocationCallOrder[0],
        )
    })

    it('looks for a lost PIN only once the keystore migrations are done', async () => {
        const maintenance = Promise.withResolvers<unknown>()
        mocks.runKeystoreMaintenance.mockReturnValue(maintenance.promise)

        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })
        expect(mocks.requireNewPinIfLost).not.toHaveBeenCalled()

        maintenance.resolve({
            repair: { repaired: 0, failed: 0 },
            passkeySplit: { split: [], normalized: [], failed: [] },
            failedDecodeIds: [],
        })
        await act(async () => {
            await vi.runAllTimersAsync()
        })
        expect(mocks.requireNewPinIfLost).toHaveBeenCalledOnce()
    })

    it('tells the reconciliation how many keystore records could not be decoded', async () => {
        mocks.runKeystoreMaintenance.mockResolvedValue({
            repair: { repaired: 0, failed: 0 },
            passkeySplit: { split: [], normalized: [], failed: [] },
            failedDecodeIds: ['a', 'b'],
        })

        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.reconcileAccountsAndKeys).toHaveBeenCalledWith({
            undecodableKeyRecordCount: 2,
        })
    })

    it('still bootstraps when the reconciliation defers', async () => {
        mocks.reconcileAccountsAndKeys.mockResolvedValue(undefined)

        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
    })

    it('stays unbootstrapped until the chain-state slice has hydrated', async () => {
        let finishHydration: () => void = () => {}
        mocks.hydrateAccountChainStates.mockReturnValue(
            new Promise<void>(resolve => {
                finishHydration = resolve
            }),
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })
        expect(result.current.bootstrapped).toBe(false)

        await act(async () => {
            finishHydration()
            await vi.runAllTimersAsync()
        })
        expect(result.current.bootstrapped).toBe(true)
    })

    it('settles the card session after the stores load and before the app is ready', async () => {
        const settling = Promise.withResolvers<void>()
        mocks.settleCardSession.mockReturnValue(settling.promise)
        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(
            mocks.hydrateAccountChainStates.mock.invocationCallOrder[0],
        ).toBeLessThan(mocks.settleCardSession.mock.invocationCallOrder[0])
        expect(result.current.bootstrapped).toBe(false)

        await act(async () => {
            settling.resolve()
            await vi.runAllTimersAsync()
        })
        expect(result.current.bootstrapped).toBe(true)
    })

    // rAF does not fire while the app produces no frames, so a cold start that
    // begins in the background must still reach hideAsync via the backstop
    // timer — otherwise the splash sits there until the user foregrounds the
    // app.
    it('hides the splash via the backstop when no frames are produced', async () => {
        const rafSpy = vi
            .spyOn(globalThis, 'requestAnimationFrame')
            .mockImplementation(() => 0 as unknown as number)

        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(rafSpy).toHaveBeenCalled()
        expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1)
    })

    it('opens the keystore and the database, but not passkey autofill, while platform services still initialize', async () => {
        let finishInitialize: () => void = () => {}
        mocks.provider.initialize.mockReturnValue(
            new Promise(resolve => {
                finishInitialize = () =>
                    resolve({ notifications: Promise.resolve({}) })
            }),
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })
        expect(mocks.provider.initialize).toHaveBeenCalledOnce()
        expect(mocks.runKeystoreMaintenance).toHaveBeenCalledOnce()
        expect(mocks.initializeDatabase).toHaveBeenCalledOnce()
        expect(mocks.seedNativeAssets).toHaveBeenCalledOnce()
        expect(mocks.runPasskeyAutofillBootstrap).not.toHaveBeenCalled()
        expect(result.current.bootstrapped).toBe(false)

        await act(async () => {
            finishInitialize()
            await vi.advanceTimersByTimeAsync(0)
        })
        expect(mocks.runPasskeyAutofillBootstrap).toHaveBeenCalledOnce()
        expect(result.current.bootstrapped).toBe(true)
    })

    it('binds the outcome sink before reporting a keystore that failed during the wait', async () => {
        mocks.provider.initialize.mockImplementation(async () => {
            await new Promise(resolve => setTimeout(resolve, 1000))
            return { notifications: Promise.resolve({}) }
        })
        mocks.runKeystoreMaintenance.mockRejectedValue(
            new mocks.KeystoreHydrationError(['a']),
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.bindMigrationOutcomeSink).toHaveBeenCalledOnce()
        expect(result.current.initError).toBe('keystore')
    })

    it('keeps the splash and the message of a database upgrade back until the language is known', async () => {
        mocks.provider.initialize.mockImplementation(async () => {
            await new Promise(resolve => setTimeout(resolve, 1000))
            return { notifications: Promise.resolve({}) }
        })
        mocks.initializeDatabase.mockImplementation(
            (_database: unknown, options: { onUpgradeStart: () => void }) => {
                options.onUpgradeStart()
                return new Promise(() => {})
            },
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.advanceTimersByTimeAsync(999)
        })
        expect(result.current.isUpdatingData).toBe(false)
        expect(SplashScreen.hideAsync).not.toHaveBeenCalled()

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1)
        })
        expect(result.current.isUpdatingData).toBe(true)
        expect(SplashScreen.hideAsync).toHaveBeenCalledOnce()
    })

    it('hides the splash onto the loading view when an init step never settles', async () => {
        mocks.provider.initialize.mockReturnValue(new Promise(() => {}))
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.advanceTimersByTimeAsync(9999)
        })
        expect(SplashScreen.hideAsync).not.toHaveBeenCalled()

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1)
        })
        expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1)
        expect(result.current.bootstrapped).toBe(false)
        expect(result.current.initError).toBeNull()
    })

    it('binds the migration outcome sink after provider.initialize() resolves', async () => {
        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.bindMigrationOutcomeSink).toHaveBeenCalledOnce()
        expect(
            mocks.provider.initialize.mock.invocationCallOrder[0],
        ).toBeLessThan(
            mocks.bindMigrationOutcomeSink.mock.invocationCallOrder[0],
        )
    })

    it('does not bind the migration outcome sink when provider.initialize() rejects', async () => {
        mocks.provider.initialize.mockRejectedValue(new Error('boom'))
        renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.bindMigrationOutcomeSink).not.toHaveBeenCalled()
    })

    it('sets initError and hides splash when provider.initialize() rejects', async () => {
        mocks.provider.initialize.mockRejectedValue(new Error('boom'))
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(false)
        expect(result.current.initError).toBe('generic')
        expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1)
    })

    it('bootstraps without waiting for a passkey autofill bootstrap that never settles', async () => {
        mocks.runPasskeyAutofillBootstrap.mockReturnValue(new Promise(() => {}))
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
    })

    it('reports a data update while the database migrates an existing install', async () => {
        mocks.initializeDatabase.mockImplementation(
            (_database: unknown, options: { onUpgradeStart: () => void }) => {
                options.onUpgradeStart()
                return new Promise(() => {})
            },
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })

        expect(result.current.isUpdatingData).toBe(true)
        expect(result.current.bootstrapped).toBe(false)
        expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1)
    })

    it('opens the database with the mobile recovery policy', async () => {
        renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })

        expect(mocks.initializeDatabase).toHaveBeenCalledWith(
            expect.anything(),
            {
                recovery: databaseRecovery,
                onUpgradeStart: expect.any(Function),
            },
        )
    })

    it('sets initError when database initialization rejects', async () => {
        mocks.initializeDatabase.mockRejectedValue(new Error('db down'))
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(false)
        expect(result.current.initError).toBe('generic')
        expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1)
    })

    // Sequencing the passes is the provider's job (see
    // extensions/provider's runKeystoreMaintenance spec); the app only has to
    // wait for it before declaring itself bootstrapped.
    test('waits for keystore maintenance before bootstrapping', async () => {
        renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.runKeystoreMaintenance).toHaveBeenCalledTimes(1)
    })

    // An unreadable master key with records still on disk must not boot into
    // an empty wallet — that is what prompts a destructive re-onboard.
    it('fails bootstrap when keystore maintenance throws', async () => {
        mocks.runKeystoreMaintenance.mockRejectedValue(
            new Error('master key unreadable'),
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(false)
        expect(result.current.initError).toBe('generic')
    })

    // A record the engine cannot decode fails hydration on every launch, so
    // "try again" copy is a dead end — the UI needs to know this failure is
    // a data-integrity one.
    it('reports a keystore initError when hydration fails on undecodable records', async () => {
        mocks.runKeystoreMaintenance.mockRejectedValue(
            new mocks.KeystoreHydrationError(['k/bad']),
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(false)
        expect(result.current.initError).toBe('keystore')

        act(() => result.current.retryBootstrap())

        expect(mocks.restartApp).toHaveBeenCalledOnce()
    })

    it('reports a keystore initError when sealed records have no readable master key', async () => {
        mocks.runKeystoreMaintenance.mockRejectedValue(
            new mocks.KeystoreMasterKeyError('missing'),
        )
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(false)
        expect(result.current.initError).toBe('keystore')
    })

    it('offers the way on without keys when the provider allows it', async () => {
        const error = new mocks.KeystoreMasterKeyError('missing')
        mocks.runKeystoreMaintenance.mockRejectedValue(error)
        mocks.canOpenReplacementKeystore.mockReturnValueOnce(true)
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.canOpenReplacementKeystore).toHaveBeenCalledWith(error)
        expect(result.current.bootstrapped).toBe(false)
        expect(result.current.initError).toBe('keystore-missing')
    })

    it('boots on retry once the master key reads again', async () => {
        mocks.runKeystoreMaintenance
            .mockRejectedValueOnce(new mocks.KeystoreMasterKeyError('locked'))
            .mockResolvedValue({
                repair: { repaired: 0, failed: 0 },
                passkeySplit: { split: [], normalized: [], failed: [] },
                failedDecodeIds: [],
            })
        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })
        expect(result.current.initError).toBe('keystore-locked')

        await act(async () => {
            result.current.retryBootstrap()
        })
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
        expect(mocks.runKeystoreMaintenance).toHaveBeenCalledTimes(2)
    })

    // Records skipped by the reconcile still hydrate fine this session but
    // will fail the strict hydration at the next cold start — they must reach
    // crash reporting while the app still boots.
    it('logs undecodable reconcile records as a non-fatal and still bootstraps', async () => {
        mocks.runKeystoreMaintenance.mockResolvedValue({
            repair: { repaired: 0, failed: 0 },
            passkeySplit: { split: [], normalized: [], failed: [] },
            failedDecodeIds: ['k/bad', 'k/worse'],
        })
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
        expect(mocks.loggerError).toHaveBeenCalledWith(
            'Keystore reconcile skipped undecodable records',
            { recordIds: ['k/bad', 'k/worse'] },
        )
    })

    it('tolerates token undefined from initialize (fcmToken null, no error)', async () => {
        mocks.provider.initialize.mockResolvedValue({
            notifications: Promise.resolve({ token: undefined }),
        })
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
        expect(result.current.fcmToken).toBeNull()
    })

    it('retryBootstrap clears initError and re-runs bootstrap to success', async () => {
        mocks.provider.initialize
            .mockRejectedValueOnce(new Error('first attempt fails'))
            .mockResolvedValue({
                notifications: Promise.resolve({ token: 'fcm-token' }),
            })
        const { result } = renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.initError).toBe('generic')
        expect(result.current.bootstrapped).toBe(false)

        await act(async () => {
            result.current.retryBootstrap()
        })
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.initError).toBeNull()
        expect(result.current.bootstrapped).toBe(true)
    })

    describe('when a startup step never settles', () => {
        const advance = (ms: number) =>
            act(async () => {
                await vi.advanceTimersByTimeAsync(ms)
            })

        const maintenanceResult = {
            repair: { repaired: 0, failed: 0 },
            passkeySplit: { split: [], normalized: [], failed: [] },
            failedDecodeIds: [],
        }

        beforeEach(() => {
            mocks.restartApp.mockClear()
            mocks.runKeystoreMaintenance.mockClear()
        })

        it('reports the stall, and a retry restarts the app instead of queueing behind the stuck step', async () => {
            mocks.runKeystoreMaintenance.mockReturnValue(new Promise(() => {}))
            const { result } = renderHook(() => useAppBootstrap())

            await advance(STALL_LIMIT_MS - 1)
            expect(result.current.initError).toBeNull()
            await advance(1)
            expect(result.current.initError).toBe('stalled')

            act(() => result.current.retryBootstrap())

            expect(mocks.restartApp).toHaveBeenCalledTimes(1)
            expect(mocks.runKeystoreMaintenance).toHaveBeenCalledTimes(1)
        })

        it('goes back to loading for another full limit when asked to keep waiting', async () => {
            mocks.runKeystoreMaintenance.mockReturnValue(new Promise(() => {}))
            const { result } = renderHook(() => useAppBootstrap())
            await advance(STALL_LIMIT_MS)

            act(() => result.current.keepWaiting())

            expect(result.current.initError).toBeNull()
            await advance(STALL_LIMIT_MS - 1)
            expect(result.current.initError).toBeNull()
            await advance(1)
            expect(result.current.initError).toBe('stalled')
            expect(mocks.restartApp).not.toHaveBeenCalled()
            expect(mocks.runKeystoreMaintenance).toHaveBeenCalledTimes(1)
        })

        it('opens the app when the slow step finishes after the limit', async () => {
            let finish: (value: typeof maintenanceResult) => void = () => {}
            mocks.runKeystoreMaintenance.mockReturnValue(
                new Promise(resolve => {
                    finish = resolve
                }),
            )
            const { result } = renderHook(() => useAppBootstrap())
            await advance(STALL_LIMIT_MS)
            expect(result.current.initError).toBe('stalled')

            finish(maintenanceResult)
            await advance(0)

            expect(result.current.initError).toBeNull()
            expect(result.current.bootstrapped).toBe(true)
        })

        it('shows the real error when the slow step fails after the limit', async () => {
            let fail: (error: Error) => void = () => {}
            mocks.runKeystoreMaintenance.mockReturnValue(
                new Promise((_, reject) => {
                    fail = reject
                }),
            )
            const { result } = renderHook(() => useAppBootstrap())
            await advance(STALL_LIMIT_MS)

            fail(new mocks.KeystoreMasterKeyError('locked'))
            await advance(0)

            expect(result.current.initError).toBe('keystore-locked')
        })

        it('has no limit while the database upgrades, and applies it again afterwards', async () => {
            let finishUpgrade: () => void = () => {}
            mocks.initializeDatabase.mockImplementation(
                (_db: unknown, options: { onUpgradeStart: () => void }) => {
                    options.onUpgradeStart()
                    return new Promise<void>(resolve => {
                        finishUpgrade = resolve
                    })
                },
            )
            mocks.runKeystoreMaintenance.mockReturnValue(new Promise(() => {}))
            const { result } = renderHook(() => useAppBootstrap())

            await advance(STALL_LIMIT_MS * 10)
            expect(result.current.initError).toBeNull()

            finishUpgrade()
            await advance(0)
            expect(result.current.initError).toBeNull()
            await advance(STALL_LIMIT_MS)

            expect(result.current.initError).toBe('stalled')
        })
    })

    it('forces English when language selection is disabled, even if a language was previously active', async () => {
        mocks.i18nLanguage = 'de'
        mocks.settingsState.language = 'de'
        mocks.provider.remoteConfig.getBooleanValue.mockReturnValue(false)

        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.i18nChangeLanguage).toHaveBeenCalledWith('en')
        expect(result.current.bootstrapped).toBe(true)
    })

    it('applies a stored override that is still within the effective set once enabled', async () => {
        mocks.i18nLanguage = 'fr'
        mocks.settingsState.language = 'en'
        mocks.provider.remoteConfig.getBooleanValue.mockReturnValue(true)
        mocks.provider.remoteConfig.getStringValue.mockReturnValue('en')

        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.i18nChangeLanguage).toHaveBeenCalledWith('en')
    })

    it('does not call changeLanguage when the effective locale already matches', async () => {
        mocks.i18nLanguage = 'en'
        mocks.settingsState.language = 'system'
        mocks.provider.remoteConfig.getBooleanValue.mockReturnValue(false)

        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.i18nChangeLanguage).not.toHaveBeenCalled()
    })

    it('waits for settings hydration before resolving the effective locale', async () => {
        // 'fr' has no shipped bundle, so it can never be effective regardless
        // of active_locales — use 'en' as the override target and start
        // i18n on a different language so the eventual change is observable.
        mocks.i18nLanguage = 'fr'
        mocks.settingsState.language = 'en'
        mocks.provider.remoteConfig.getBooleanValue.mockReturnValue(true)
        mocks.provider.remoteConfig.getStringValue.mockReturnValue('en')
        mocks.settingsHasHydrated.mockReturnValue(false)
        let finishHydration: (() => void) | undefined
        mocks.settingsOnFinishHydration.mockImplementation(fn => {
            finishHydration = () => fn(mocks.settingsState)
            return () => {}
        })

        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10)
        })
        expect(result.current.bootstrapped).toBe(false)

        finishHydration?.()
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.i18nChangeLanguage).toHaveBeenCalledWith('en')
        expect(result.current.bootstrapped).toBe(true)
    })

    // zustand's persist never fires onFinishHydration when rehydration
    // rejects, so without the bounded wait this leaves the app on the splash
    // screen forever.
    it('bootstraps anyway when settings hydration never finishes', async () => {
        mocks.settingsHasHydrated.mockReturnValue(false)
        mocks.settingsOnFinishHydration.mockImplementation(() => () => {})

        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10)
        })
        expect(result.current.bootstrapped).toBe(false)

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
        expect(SplashScreen.hideAsync).toHaveBeenCalledTimes(1)
    })

    // A flag flipped in the dev Feature Flags screen has to survive the next
    // cold start — bootstrap reads the same override layer useRemoteConfig()
    // applies, not the raw service underneath it.
    it('honours dev remote-config overrides when resolving the locale', async () => {
        mocks.i18nLanguage = 'fr'
        mocks.settingsState.language = 'en'
        // Raw service says the feature is off; only the override turns it on.
        mocks.provider.remoteConfig.getBooleanValue.mockReturnValue(false)
        mocks.provider.remoteConfig.getStringValue.mockReturnValue('')
        mocks.configOverrides = {
            enable_language_selection: true,
            active_locales: 'en',
        }

        renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.i18nChangeLanguage).toHaveBeenCalledWith('en')
        // The raw service was never consulted for the overridden keys.
        expect(
            mocks.provider.remoteConfig.getBooleanValue,
        ).not.toHaveBeenCalledWith('enable_language_selection', false)
        expect(
            mocks.provider.remoteConfig.getStringValue,
        ).not.toHaveBeenCalledWith('active_locales', '')
    })

    // Cold start is the only place the launch account preference is applied,
    // and it must land inside the bootstrap gate so the pinned
    // account is selected before the splash lifts.
    it('applies the launch account preference before bootstrap completes', async () => {
        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.applyLaunchAccountPreference).toHaveBeenCalledTimes(1)
        expect(result.current.bootstrapped).toBe(true)
    })

    it('waits for the accounts store to rehydrate before applying the pin', async () => {
        mocks.accountsHasHydrated.mockReturnValue(false)
        let finishHydration: ((state: unknown) => void) | undefined
        mocks.accountsOnFinishHydration.mockImplementation(
            (callback: (state: unknown) => void) => {
                finishHydration = callback
                return () => {}
            },
        )

        renderHook(() => useAppBootstrap())
        await act(async () => {
            await Promise.resolve()
        })

        expect(mocks.applyLaunchAccountPreference).not.toHaveBeenCalled()

        await act(async () => {
            finishHydration?.(undefined)
            await vi.runAllTimersAsync()
        })

        expect(mocks.applyLaunchAccountPreference).toHaveBeenCalledTimes(1)
    })

    // A store that never finishes rehydrating (corrupt persisted JSON) must not
    // hang the splash gate — the launch preference is simply skipped.
    it('still completes bootstrap when accounts rehydration never finishes', async () => {
        mocks.accountsHasHydrated.mockReturnValue(false)
        mocks.accountsOnFinishHydration.mockImplementation(() => () => {})

        const { result } = renderHook(() => useAppBootstrap())
        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(result.current.bootstrapped).toBe(true)
        expect(result.current.initError).toBeNull()
    })

    it('logs passkey credentials the split left flat', async () => {
        mocks.runKeystoreMaintenance.mockResolvedValue({
            repair: { repaired: 0, failed: 0 },
            passkeySplit: { split: [], normalized: [], failed: ['cred-1'] },
            failedDecodeIds: [],
        })
        renderHook(() => useAppBootstrap())

        await act(async () => {
            await vi.runAllTimersAsync()
        })

        expect(mocks.loggerWarn).toHaveBeenCalledWith(
            'Passkey credentials left flat',
            { credentialIds: ['cred-1'] },
        )
    })
})
