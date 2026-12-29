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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@perawallet/wallet-core-shared'

// surface values the real module uses
type Surface = 'popup' | 'expanded' | 'approval'

const mocks = vi.hoisted(() => ({
    surface: 'popup' as Surface,
    isInitialized: null as boolean | null,
    isUnlocked: null as boolean | null,
    showOnboarding: false,
    hasAccounts: false,
    keystoreReady: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    armAutoLock: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    initializeDatabase: vi
        .fn<() => Promise<void>>()
        .mockResolvedValue(undefined),
    getDatabase: vi.fn(() => ({ __db: true })),
    seedNativeAssets: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    hydrateAccountChainStates: vi
        .fn<() => Promise<void>>()
        .mockResolvedValue(undefined),
    settleCardSession: vi.fn<() => Promise<void>>(),
    backfillAccountRecords: vi.fn(),
    reconcileIfOnlyPage: vi
        .fn<(count: number) => Promise<void>>()
        .mockResolvedValue(undefined),
    isFoundWalletsOffered: false,
    initializeSyncService: vi.fn(),
    syncStart: vi.fn(),
    syncStop: vi.fn(),
    syncIsRunning: vi.fn(() => false),
    setOnConfirmedHandler: vi.fn(),
    getCurrentApproval: vi
        .fn<() => Promise<{ requestId: string; kind: string } | null>>()
        .mockResolvedValue(null),
    bindMigrationOutcomeSink: vi.fn(),
    platformInitialize: vi
        .fn<() => Promise<{ token: string | undefined }>>()
        .mockResolvedValue({ token: undefined }),
    checkLegacyMaterial: vi.fn<() => Promise<unknown>>().mockResolvedValue({
        reminted: 0,
        unrecoverable: [],
    }),
    setEngineKeySource: vi.fn(),
    requireSessionMasterKey: vi.fn(),
    passkeySetupPending: false as boolean | null,
    hydratePasskeySetup: vi
        .fn<() => Promise<void>>()
        .mockResolvedValue(undefined),
}))

vi.mock('@perawallet/wallet-extension-platform-chrome', () => ({
    getSurface: (): Surface => mocks.surface,
}))
vi.mock('@perawallet/wallet-core-browser-runtime', () => ({
    getCurrentApproval: () => mocks.getCurrentApproval(),
}))

vi.mock('@modules/vault', () => ({
    useVaultLockState: () => ({
        isInitialized: mocks.isInitialized,
        isUnlocked: mocks.isUnlocked,
    }),
    usePasskeySetupStore: (selector: (state: unknown) => unknown) =>
        selector({
            isPending: mocks.passkeySetupPending,
            hydrate: mocks.hydratePasskeySetup,
        }),
}))

vi.mock('@hooks/useShowOnboarding', () => ({
    useShowOnboarding: () => mocks.showOnboarding,
}))

vi.mock('../bootstrap/settleCardSession', () => ({
    settleCardSession: () => mocks.settleCardSession(),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...original,
        useHasAccounts: () => mocks.hasAccounts,
        useFoundAccounts: () => ({ isOffered: mocks.isFoundWalletsOffered }),
        hydrateAccountChainStates: () => mocks.hydrateAccountChainStates(),
        backfillAccountRecords: () => mocks.backfillAccountRecords(),
    }
})

vi.mock('../bootstrap/reconcileIfOnlyPage.web', () => ({
    reconcileIfOnlyPage: mocks.reconcileIfOnlyPage,
}))

vi.mock('../bootstrap/migration-outcome-sink', () => ({
    bindMigrationOutcomeSink: mocks.bindMigrationOutcomeSink,
}))

vi.mock('@perawallet/wallet-extension-provider', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@perawallet/wallet-extension-provider')
        >()
    return {
        ...original,
        getKeystore: () => ({ ready: mocks.keystoreReady() }),
        getProvider: () => ({
            chains: { has: () => false },
            database: {},
            initialize: mocks.platformInitialize,
        }),
        checkLegacyMaterial: () => mocks.checkLegacyMaterial(),
        setEngineKeySource: (source: unknown) =>
            mocks.setEngineKeySource(source),
    }
})

vi.mock('@perawallet/wallet-extension-vault-chrome', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@perawallet/wallet-extension-vault-chrome')
        >()
    return {
        ...original,
        armAutoLock: () => mocks.armAutoLock(),
        requireSessionMasterKey: mocks.requireSessionMasterKey,
    }
})

vi.mock('@perawallet/wallet-core-database', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@perawallet/wallet-core-database')
        >()
    return {
        ...original,
        initializeDatabase: (...args: unknown[]) =>
            mocks.initializeDatabase(...(args as [])),
        getDatabase: () => mocks.getDatabase(),
    }
})

vi.mock('@perawallet/wallet-core-assets', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-assets')>()
    return {
        ...original,
        seedNativeAssets: (...args: unknown[]) =>
            mocks.seedNativeAssets(...(args as [])),
    }
})

vi.mock('@perawallet/wallet-core-background', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@perawallet/wallet-core-background')
        >()
    return {
        ...original,
        initializeSyncService: (...args: unknown[]) =>
            mocks.initializeSyncService(...args),
        getSyncService: () => ({
            start: mocks.syncStart,
            stop: mocks.syncStop,
            isRunning: mocks.syncIsRunning,
        }),
    }
})

vi.mock('@perawallet/wallet-core-signing', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-signing')>()
    return {
        ...original,
        broadcasterChainAdapters: {
            list: () => [
                {
                    chainId: 'algorand',
                    setOnConfirmedHandler: mocks.setOnConfirmedHandler,
                },
                {
                    chainId: 'ethereum',
                    setOnConfirmedHandler: mocks.setOnConfirmedHandler,
                },
            ],
        },
    }
})

import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import { useDatabaseReadinessStore } from '@hooks/useDatabaseReadinessStore.web'
import { useWebAppShell } from '../useWebAppShell.web'

// Read before any test runs: vitest clears mock calls before each one, and
// this call happens only once, at import.
const engineKeySourceCallsAtImport = [...mocks.setEngineKeySource.mock.calls]

describe('useWebAppShell module import', () => {
    it('registers the vault session key as the engine key source at import', () => {
        expect(engineKeySourceCallsAtImport).toContainEqual([
            mocks.requireSessionMasterKey,
        ])
    })
})

describe('useWebAppShell', () => {
    const flush = () => act(async () => {})

    beforeEach(() => {
        // The mocked storage never completes a rehydrate; the real extension
        // has hydrated the accounts store long before the vault unlocks.
        vi.spyOn(useAccountsStore.persist, 'hasHydrated').mockReturnValue(true)
        mocks.surface = 'popup'
        mocks.isInitialized = null
        mocks.isUnlocked = null
        mocks.showOnboarding = false
        mocks.hasAccounts = false
        mocks.isFoundWalletsOffered = false
        mocks.reconcileIfOnlyPage.mockResolvedValue(undefined)
        mocks.passkeySetupPending = false
        useDatabaseReadinessStore.getState().resetState()
        mocks.initializeDatabase.mockResolvedValue(undefined)
        mocks.seedNativeAssets.mockResolvedValue(undefined)
        mocks.hydrateAccountChainStates.mockResolvedValue(undefined)
        mocks.keystoreReady.mockResolvedValue(undefined)
        mocks.armAutoLock.mockResolvedValue(undefined)
        mocks.getCurrentApproval.mockResolvedValue(null)
        mocks.hydratePasskeySetup.mockResolvedValue(undefined)
        mocks.platformInitialize.mockResolvedValue({ token: undefined })
        mocks.bindMigrationOutcomeSink.mockClear()
        mocks.checkLegacyMaterial.mockResolvedValue({
            reminted: 0,
            unrecoverable: [],
        })
    })

    it('initializes platform services (crash reporting, remote config, analytics) while still locked', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = false

        renderHook(() => useWebAppShell())

        // Remote Config gates feature flags read by the first screen, so this
        // must not wait on the unlock-gated bootstrap below it.
        await flush()
        expect(mocks.platformInitialize).toHaveBeenCalledOnce()
        expect(mocks.keystoreReady).not.toHaveBeenCalled()
    })

    it('binds the migration outcome sink once the platform services have initialized', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = false
        let resolveInit: (value: {
            token: string | undefined
        }) => void = () => {}
        mocks.platformInitialize.mockReturnValue(
            new Promise(resolve => {
                resolveInit = resolve
            }),
        )

        renderHook(() => useWebAppShell())
        await flush()
        expect(mocks.bindMigrationOutcomeSink).not.toHaveBeenCalled()

        resolveInit({ token: undefined })
        await flush()

        expect(mocks.bindMigrationOutcomeSink).toHaveBeenCalledOnce()
    })

    it('initializes platform services only once across re-renders', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true

        const { rerender } = renderHook(() => useWebAppShell())
        await flush()
        expect(mocks.platformInitialize).toHaveBeenCalledOnce()

        rerender()
        rerender()

        expect(mocks.platformInitialize).toHaveBeenCalledOnce()
    })

    it('logs the resolved config under keys the logger does not redact', () => {
        const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = false

        renderHook(() => useWebAppShell())

        expect(infoSpy).toHaveBeenCalledWith(
            'Web shell config',
            expect.objectContaining({
                appEnvironment: expect.anything(),
                integrityHeaderEnabled: expect.anything(),
            }),
        )

        infoSpy.mockRestore()
    })

    it('still reaches main when platform service init rejects (flags degrade, shell does not)', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false
        mocks.platformInitialize.mockRejectedValue(new Error('no firebase'))

        const { result } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('main')
    })

    it('compares accounts with keys after the backfill and before the shell opens', async () => {
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.checkLegacyMaterial.mockResolvedValue({
            reminted: 0,
            unrecoverable: ['k1', 'k2'],
        })
        let finish: () => void = () => {}
        mocks.reconcileIfOnlyPage.mockReturnValue(
            new Promise(resolve => {
                finish = resolve
            }),
        )

        const { result } = renderHook(() => useWebAppShell())
        await flush()

        expect(mocks.backfillAccountRecords).toHaveBeenCalledOnce()
        expect(mocks.reconcileIfOnlyPage).toHaveBeenCalledExactlyOnceWith(2)
        expect(result.current.shellState).toBe('resolving')

        finish()
        await flush()
        expect(result.current.shellState).toBe('main')
    })

    it.each([true, false])(
        'offers found wallets before anything else (onboarding due: %s)',
        async showOnboarding => {
            mocks.isInitialized = true
            mocks.isUnlocked = true
            mocks.showOnboarding = showOnboarding
            mocks.isFoundWalletsOffered = true

            const { result } = renderHook(() => useWebAppShell())
            await flush()

            expect(result.current.shellState).toBe('found-wallets')
        },
    )

    it('returns approval-placeholder when surface is approval, regardless of vault state', () => {
        mocks.surface = 'approval'
        mocks.isInitialized = null
        mocks.isUnlocked = null

        const { result } = renderHook(() => useWebAppShell())
        expect(result.current.shellState).toBe('approval-placeholder')
    })

    it('routes popup surface to dapp-request when a pending approval is discovered', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = null
        mocks.isUnlocked = null
        mocks.getCurrentApproval.mockResolvedValue({
            requestId: 'r1',
            kind: 'connection-proposal',
        })

        const { result } = renderHook(() => useWebAppShell())

        expect(result.current.shellState).toBe('resolving')

        await flush()
        expect(result.current.shellState).toBe('dapp-request')
    })

    it('falls through to the normal wallet flow when the popup has no pending enable', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false
        mocks.getCurrentApproval.mockResolvedValue(null)

        const { result } = renderHook(() => useWebAppShell())

        await flush()
        expect(mocks.getCurrentApproval).toHaveBeenCalledOnce()

        expect(result.current.shellState).not.toBe('dapp-request')
        expect(result.current.shellState).toBe('main')
    })

    it('returns resolving when vault state is still null', () => {
        mocks.surface = 'popup'
        mocks.isInitialized = null
        mocks.isUnlocked = null

        const { result } = renderHook(() => useWebAppShell())
        expect(result.current.shellState).toBe('resolving')
    })

    it('returns create-password when vault is not initialized', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = false
        mocks.isUnlocked = false

        const { result } = renderHook(() => useWebAppShell())
        // Popup surface waits on the pending-enable check (resolves to null
        // here) before falling through to vault-state routing.
        await flush()
        expect(result.current.shellState).toBe('create-password')
    })

    it('returns onboarding when initialized+unlocked and showOnboarding is true, after bootstrap resolves', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = true

        const { result } = renderHook(() => useWebAppShell())

        // Initially resolving while the bootstrap chain runs
        expect(result.current.shellState).toBe('resolving')

        await flush()
        expect(result.current.shellState).toBe('onboarding')

        expect(mocks.keystoreReady).toHaveBeenCalledOnce()
    })

    it('returns main when initialized+unlocked and showOnboarding is false, after bootstrap resolves', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false

        const { result } = renderHook(() => useWebAppShell())

        expect(result.current.shellState).toBe('resolving')

        // Stays 'resolving' until DB + sync bootstrap resolve, not just keystore.
        await flush()
        expect(mocks.keystoreReady).toHaveBeenCalledOnce()
        expect(mocks.initializeDatabase).toHaveBeenCalledOnce()

        expect(result.current.shellState).toBe('main')
    })

    it('calls keystore ready only once per unlock transition, not on every render', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false

        const { result, rerender } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('main')

        // Force re-renders
        act(() => {
            rerender()
            rerender()
            rerender()
        })

        expect(mocks.keystoreReady).toHaveBeenCalledOnce()
    })

    it('hydrates the keystore once across lock/unlock cycles', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false

        const { result, rerender } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('main')
        expect(mocks.keystoreReady).toHaveBeenCalledOnce()

        mocks.isUnlocked = false
        act(() => {
            rerender()
        })
        mocks.isUnlocked = true
        act(() => {
            rerender()
        })

        await flush()
        expect(result.current.shellState).toBe('main')
        expect(mocks.keystoreReady).toHaveBeenCalledOnce()
    })

    it.each<Surface>(['approval', 'popup', 'expanded'])(
        'never re-arms auto-lock when the %s surface opens while unlocked',
        async surface => {
            // A page can open approval surfaces at will; arming on mount would
            // let it hold the vault unlocked. Only user input may re-arm.
            mocks.surface = surface
            mocks.isInitialized = true
            mocks.isUnlocked = true
            mocks.getCurrentApproval.mockResolvedValue({
                requestId: 'r1',
                kind: 'sign',
            })

            const { result } = renderHook(() => useWebAppShell())

            await flush()
            expect(result.current.shellState).not.toBe('resolving')
            expect(mocks.armAutoLock).not.toHaveBeenCalled()
        },
    )

    it('bootstraps in order: keystore ready before initializeDatabase; seedNativeAssets receives getDatabase(); initializeSyncService called once with queryClient + a completion handler for every broadcaster', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false

        const callOrder: string[] = []
        mocks.keystoreReady.mockImplementation(async () => {
            callOrder.push('keystoreReady')
        })
        mocks.initializeDatabase.mockImplementation(async () => {
            callOrder.push('initializeDatabase')
        })
        mocks.seedNativeAssets.mockImplementation(async () => {
            callOrder.push('seedNativeAssets')
        })
        mocks.hydrateAccountChainStates.mockImplementation(async () => {
            callOrder.push('hydrateAccountChainStates')
        })
        mocks.settleCardSession.mockImplementation(async () => {
            callOrder.push('settleCardSession')
        })
        // Reads the keystore, and writes the keys offscreen can't open itself.
        mocks.backfillAccountRecords.mockImplementation(() => {
            callOrder.push('backfillAccountRecords')
        })

        const { result } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('main')

        expect(callOrder).toEqual([
            'keystoreReady',
            'backfillAccountRecords',
            'initializeDatabase',
            'seedNativeAssets',
            'hydrateAccountChainStates',
            'settleCardSession',
        ])
        expect(mocks.seedNativeAssets).toHaveBeenCalledWith(
            mocks.getDatabase.mock.results[0]?.value,
        )
        expect(mocks.initializeSyncService).toHaveBeenCalledOnce()
        const initArgs = mocks.initializeSyncService.mock.calls[0]?.[0] as {
            queryClient: unknown
            registerCompletionHandler: unknown
            quietSignalIntervalMs: number
        }
        expect(initArgs.queryClient).toBeDefined()
        expect(initArgs.quietSignalIntervalMs).toBe(10_000)
        const handler = vi.fn()
        ;(initArgs.registerCompletionHandler as (h: unknown) => void)(handler)
        expect(mocks.setOnConfirmedHandler.mock.calls).toEqual([
            [handler],
            [handler],
        ])
    })

    it('starts sync when hasAccounts && unlocked, stops on lock, never starts with no accounts', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false
        mocks.hasAccounts = false

        const { result, rerender } = renderHook(() => useWebAppShell())
        await flush()
        expect(result.current.shellState).toBe('main')

        // No accounts yet: sync never starts.
        expect(mocks.syncStart).not.toHaveBeenCalled()

        // Accounts appear: sync starts.
        mocks.hasAccounts = true
        act(() => {
            rerender()
        })
        await flush()
        expect(mocks.syncStart).toHaveBeenCalledOnce()

        // Lock: sync stops.
        mocks.isUnlocked = false
        act(() => {
            rerender()
        })
        await flush()
        expect(mocks.syncStop).toHaveBeenCalledOnce()
    })

    it('sets shellState to error when initializeDatabase rejects (fail loud, not silent main)', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.showOnboarding = false
        mocks.initializeDatabase.mockRejectedValue(new Error('db init failed'))

        const { result } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('error')
    })

    it('marks the database ready once it opens, before the rest of bootstrap finishes', async () => {
        mocks.surface = 'approval'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.seedNativeAssets.mockReturnValue(new Promise(() => undefined))

        renderHook(() => useWebAppShell())

        expect(useDatabaseReadinessStore.getState().readiness).toBe('pending')
        await flush()
        expect(useDatabaseReadinessStore.getState().readiness).toBe('ready')
        expect(mocks.initializeSyncService).not.toHaveBeenCalled()
    })

    it('marks the database failed when bootstrap ends before it opens', async () => {
        mocks.surface = 'approval'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.initializeDatabase.mockRejectedValue(new Error('db init failed'))

        renderHook(() => useWebAppShell())

        await flush()
        expect(useDatabaseReadinessStore.getState().readiness).toBe('failed')
    })

    it('keeps the database ready when a later bootstrap step fails', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.seedNativeAssets.mockRejectedValue(new Error('seed failed'))

        const { result } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('error')
        expect(useDatabaseReadinessStore.getState().readiness).toBe('ready')
    })

    it('re-seals legacy material after keystore ready and before the database initialises', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true

        const callOrder: string[] = []
        mocks.keystoreReady.mockImplementation(async () => {
            callOrder.push('keystoreReady')
        })
        mocks.checkLegacyMaterial.mockImplementation(async () => {
            callOrder.push('checkLegacyMaterial')
            return {
                reminted: 0,
                unrecoverable: [],
            }
        })
        mocks.initializeDatabase.mockImplementation(async () => {
            callOrder.push('initializeDatabase')
        })

        const { result } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('main')
        expect(callOrder).toEqual([
            'keystoreReady',
            'checkLegacyMaterial',
            'initializeDatabase',
        ])
    })

    it('logs unrecoverable ids from the legacy check through logger.warn', async () => {
        mocks.surface = 'popup'
        mocks.isInitialized = true
        mocks.isUnlocked = true
        mocks.checkLegacyMaterial.mockResolvedValue({
            reminted: 1,
            unrecoverable: ['k1'],
        })
        const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})

        const { result } = renderHook(() => useWebAppShell())

        await flush()
        expect(result.current.shellState).toBe('main')
        expect(warnSpy).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ ids: ['k1'] }),
        )

        warnSpy.mockRestore()
    })

    describe('passkey setup step', () => {
        it('routes to passkey-setup while the step is pending, ahead of the bootstrap wait', async () => {
            mocks.isInitialized = true
            mocks.isUnlocked = true
            mocks.passkeySetupPending = true
            mocks.keystoreReady.mockReturnValue(new Promise(() => undefined))

            const { result } = renderHook(() => useWebAppShell())

            await flush()
            expect(result.current.shellState).toBe('passkey-setup')
        })

        it('hydrates the pending flag once on mount', async () => {
            mocks.isInitialized = true
            mocks.isUnlocked = true

            const { rerender } = renderHook(() => useWebAppShell())
            rerender()
            rerender()

            await flush()
            expect(mocks.hydratePasskeySetup).toHaveBeenCalledOnce()
        })

        it('stays resolving while the pending flag is unknown', async () => {
            mocks.isInitialized = true
            mocks.isUnlocked = true
            mocks.passkeySetupPending = null

            const { result } = renderHook(() => useWebAppShell())

            await flush()
            expect(mocks.initializeDatabase).toHaveBeenCalledOnce()
            await flush()
            expect(result.current.shellState).toBe('resolving')
        })

        it('moves on to onboarding once the step clears the flag', async () => {
            mocks.isInitialized = true
            mocks.isUnlocked = true
            mocks.showOnboarding = true
            mocks.passkeySetupPending = true

            const { result, rerender } = renderHook(() => useWebAppShell())
            await flush()
            expect(result.current.shellState).toBe('passkey-setup')

            mocks.passkeySetupPending = false
            rerender()

            await flush()
            expect(result.current.shellState).toBe('onboarding')
        })

        it('keeps create-password ahead of the step when no vault exists', async () => {
            mocks.isInitialized = false
            mocks.isUnlocked = false
            mocks.passkeySetupPending = true

            const { result } = renderHook(() => useWebAppShell())

            await flush()
            expect(result.current.shellState).toBe('create-password')
        })
    })
})
