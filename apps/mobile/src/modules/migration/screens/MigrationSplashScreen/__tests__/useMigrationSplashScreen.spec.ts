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

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

const {
    importAccountFn,
    createHdWalletAccountFn,
    createHDWalletKeyFn,
    hasSeedWithEntropyFn,
    markAccountBackedUpFn,
    migrationService,
    dismissFn,
    setSkippedFn,
    markStartedFn,
    reportDecisionFn,
    requestLockFn,
    accountsState,
} = vi.hoisted(() => ({
    importAccountFn: vi.fn(),
    createHdWalletAccountFn: vi.fn(),
    createHDWalletKeyFn: vi.fn(),
    hasSeedWithEntropyFn: vi.fn(),
    markAccountBackedUpFn: vi.fn(),
    migrationService: { tag: 'migration-service' },
    dismissFn: vi.fn(),
    setSkippedFn: vi.fn(),
    markStartedFn: vi.fn(),
    reportDecisionFn: vi.fn(),
    requestLockFn: vi.fn(),
    accountsState: { hasNoAccounts: false },
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useImportAccount: () => importAccountFn,
    useHasNoAccounts: () => accountsState.hasNoAccounts,
    useCreateAccount: () => ({
        createHdWalletAccountForSeed: createHdWalletAccountFn,
    }),
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    useKMS: () => ({
        createHDWalletKey: createHDWalletKeyFn,
        hasSeedWithEntropy: hasSeedWithEntropyFn,
    }),
}))

vi.mock('@perawallet/wallet-core-backup', () => ({
    useMarkMnemonicBackupComplete: () => markAccountBackedUpFn,
}))

vi.mock('@perawallet/wallet-core-security', () => ({
    useSecurityStore: (
        selector: (state: { requestLock: () => void }) => unknown,
    ) => selector({ requestLock: requestLockFn }),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        migration: migrationService,
        chains: { has: () => false },
    }),
}))

vi.mock('@perawallet/wallet-core-migrate', () => ({
    runMigrationSingleFlight: vi.fn(),
    reportLegacyImportGateDecision: reportDecisionFn,
    useNeedsMigration: () => ({
        isChecking: false,
        needsMigration: true,
        dismiss: dismissFn,
        setSkipped: setSkippedFn,
        markStarted: markStartedFn,
    }),
}))

import { truncateAlgorandAddress } from '@perawallet/wallet-core-shared'
import {
    MIGRATION_SPLASH_TIMEOUT_MS,
    useMigrationSplashScreen,
} from '../useMigrationSplashScreen'
import { runMigrationSingleFlight } from '@perawallet/wallet-core-migrate'

const successfulResult = {
    completed: true,
    incompleteReason: null,
    accounts: { imported: 2, skipped: 0, failed: [] },
    extras: null,
    error: null,
}

const accountsFailedResult = {
    completed: false,
    incompleteReason: 'accounts-failed' as const,
    accounts: {
        imported: 1,
        skipped: 0,
        failed: [
            { address: 'A', name: 'one', reason: 'oops' },
            { address: 'LONGADDRESS1234567890', name: '  ', reason: 'oops' },
        ],
    },
    extras: null,
    error: null,
}

const otherFailureResult = {
    completed: false,
    incompleteReason: 'get-legacy-data-threw' as const,
    accounts: null,
    extras: null,
    error: new Error('disk'),
}

beforeEach(() => {
    dismissFn.mockReset()
    setSkippedFn.mockReset()
    markStartedFn.mockReset()
    reportDecisionFn.mockReset()
    requestLockFn.mockReset()
    accountsState.hasNoAccounts = false
    vi.mocked(runMigrationSingleFlight).mockReset()
})

describe('useMigrationSplashScreen', () => {
    it('starts in the running status', () => {
        vi.mocked(runMigrationSingleFlight).mockReturnValue(
            new Promise(() => {}),
        )
        const { result } = renderHook(() => useMigrationSplashScreen())

        expect(result.current.status).toBe('running')
        expect(result.current.failedWallets).toEqual([])
    })

    it('transitions to success and dismisses after 3 seconds', async () => {
        vi.useFakeTimers()
        try {
            vi.mocked(runMigrationSingleFlight).mockResolvedValue(
                successfulResult as never,
            )
            const { result } = renderHook(() => useMigrationSplashScreen())

            await act(async () => {
                await vi.advanceTimersByTimeAsync(0)
            })
            expect(result.current.status).toBe('success')
            expect(dismissFn).not.toHaveBeenCalled()

            act(() => {
                vi.advanceTimersByTime(3000)
            })

            expect(dismissFn).toHaveBeenCalledTimes(1)
        } finally {
            vi.useRealTimers()
        }
    })

    it('lists the wallets that failed, by name or by truncated address when the name is empty', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            accountsFailedResult as never,
        )
        const { result } = renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        expect(result.current.failedWallets).toEqual([
            { address: 'A', displayName: 'one' },
            {
                address: 'LONGADDRESS1234567890',
                displayName: truncateAlgorandAddress('LONGADDRESS1234567890'),
            },
        ])
        expect(dismissFn).not.toHaveBeenCalled()
    })

    it('lists no wallets for a failure that is not an account failure', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            otherFailureResult as never,
        )
        const { result } = renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        expect(result.current.failedWallets).toEqual([])
    })

    it('moves to failure when runMigrationSingleFlight itself throws', async () => {
        vi.mocked(runMigrationSingleFlight).mockRejectedValue(new Error('boom'))
        const { result } = renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        expect(result.current.failedWallets).toEqual([])
    })

    it('handleContinue calls dismiss', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            accountsFailedResult as never,
        )
        const { result } = renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        act(() => {
            result.current.handleContinue()
        })

        expect(dismissFn).toHaveBeenCalledTimes(1)
    })

    it('offers Do not show again only while accounts exist to land on', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            accountsFailedResult as never,
        )
        const { result, rerender } = renderHook(() =>
            useMigrationSplashScreen(),
        )
        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        expect(result.current.isSkipAvailable).toBe(true)

        accountsState.hasNoAccounts = true
        rerender()

        expect(result.current.isSkipAvailable).toBe(false)
    })

    it('handleSkip sets the skipped flag and dismisses', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            accountsFailedResult as never,
        )
        const { result } = renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        act(() => {
            result.current.handleSkip()
        })

        expect(setSkippedFn).toHaveBeenCalledTimes(1)
        expect(dismissFn).toHaveBeenCalledTimes(1)
    })

    it('requests an app-lock re-check when auto-dismissing after a successful migration', async () => {
        vi.useFakeTimers()
        try {
            vi.mocked(runMigrationSingleFlight).mockResolvedValue(
                successfulResult as never,
            )
            renderHook(() => useMigrationSplashScreen())

            await act(async () => {
                await vi.advanceTimersByTimeAsync(0)
            })
            expect(requestLockFn).not.toHaveBeenCalled()

            act(() => {
                vi.advanceTimersByTime(3000)
            })

            expect(requestLockFn).toHaveBeenCalledTimes(1)
            expect(dismissFn).toHaveBeenCalledTimes(1)
        } finally {
            vi.useRealTimers()
        }
    })

    it('requests an app-lock re-check on handleContinue', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            accountsFailedResult as never,
        )
        const { result } = renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        act(() => {
            result.current.handleContinue()
        })

        expect(requestLockFn).toHaveBeenCalledTimes(1)
        expect(dismissFn).toHaveBeenCalledTimes(1)
    })

    it('requests an app-lock re-check on handleSkip', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            accountsFailedResult as never,
        )
        const { result } = renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(result.current.status).toBe('failure')
        })
        act(() => {
            result.current.handleSkip()
        })

        expect(setSkippedFn).toHaveBeenCalledTimes(1)
        expect(requestLockFn).toHaveBeenCalledTimes(1)
        expect(dismissFn).toHaveBeenCalledTimes(1)
    })

    it('does not dismiss after success if the screen unmounts within the 3s window', async () => {
        vi.useFakeTimers()
        try {
            vi.mocked(runMigrationSingleFlight).mockResolvedValue(
                successfulResult as never,
            )
            const { result, unmount } = renderHook(() =>
                useMigrationSplashScreen(),
            )

            await act(async () => {
                await vi.advanceTimersByTimeAsync(0)
            })
            expect(result.current.status).toBe('success')

            unmount()
            act(() => {
                vi.advanceTimersByTime(3000)
            })

            expect(dismissFn).not.toHaveBeenCalled()
        } finally {
            vi.useRealTimers()
        }
    })

    it('passes the migration service and hook deps into runMigrationSingleFlight', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            successfulResult as never,
        )
        renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(runMigrationSingleFlight).toHaveBeenCalledTimes(1)
        })

        expect(runMigrationSingleFlight).toHaveBeenCalledWith(
            migrationService,
            {
                chainId: 'algorand',
                importAccount: importAccountFn,
                createHdWalletAccount: createHdWalletAccountFn,
                createHDWalletKey: createHDWalletKeyFn,
                hasSeedWithEntropy: hasSeedWithEntropyFn,
                markAccountBackedUp: markAccountBackedUpFn,
            },
        )
    })

    it('marks the import started once, before the first run', async () => {
        vi.mocked(runMigrationSingleFlight).mockResolvedValue(
            successfulResult as never,
        )
        renderHook(() => useMigrationSplashScreen())

        await waitFor(() => {
            expect(runMigrationSingleFlight).toHaveBeenCalledTimes(1)
        })
        expect(markStartedFn).toHaveBeenCalledTimes(1)
        expect(markStartedFn.mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(runMigrationSingleFlight).mock.invocationCallOrder[0],
        )
    })

    describe('deadline and retry', () => {
        beforeEach(() => {
            vi.useFakeTimers()
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        const neverSettles = () => {
            let settle = (_: unknown) => {}
            const run = new Promise(resolve => {
                settle = resolve
            })
            vi.mocked(runMigrationSingleFlight).mockReturnValueOnce(
                run as never,
            )
            return (result: unknown) => settle(result)
        }

        it('fails with no listed wallets and reports a timeout when the run never settles', async () => {
            neverSettles()
            const { result } = renderHook(() => useMigrationSplashScreen())

            await act(async () => {
                await vi.advanceTimersByTimeAsync(
                    MIGRATION_SPLASH_TIMEOUT_MS - 1,
                )
            })
            expect(result.current.status).toBe('running')
            expect(reportDecisionFn).not.toHaveBeenCalled()

            await act(async () => {
                await vi.advanceTimersByTimeAsync(1)
            })

            expect(result.current.status).toBe('failure')
            expect(result.current.failedWallets).toEqual([])
            expect(reportDecisionFn).toHaveBeenCalledWith('timed-out')
        })

        it('does not report a timeout for a run that throws', async () => {
            vi.mocked(runMigrationSingleFlight).mockRejectedValue(
                new Error('boom'),
            )
            const { result } = renderHook(() => useMigrationSplashScreen())

            await act(async () => {
                await vi.advanceTimersByTimeAsync(0)
            })

            expect(result.current.status).toBe('failure')
            expect(reportDecisionFn).not.toHaveBeenCalled()
        })

        it('retry asks for the run again, which the migrate package joins while one is in flight', async () => {
            const finishRun = neverSettles()
            const { result } = renderHook(() => useMigrationSplashScreen())
            await act(async () => {
                await vi.advanceTimersByTimeAsync(MIGRATION_SPLASH_TIMEOUT_MS)
            })
            expect(result.current.status).toBe('failure')
            const inFlight = vi.mocked(runMigrationSingleFlight).mock.results[0]
                ?.value as Promise<unknown>
            vi.mocked(runMigrationSingleFlight).mockReturnValueOnce(
                inFlight as never,
            )

            act(() => {
                result.current.handleRetry()
            })
            expect(result.current.status).toBe('running')

            await act(async () => {
                finishRun(successfulResult)
                await vi.advanceTimersByTimeAsync(0)
            })

            expect(result.current.status).toBe('success')
        })

        it('retry after a settled failure runs the import again', async () => {
            vi.mocked(runMigrationSingleFlight)
                .mockResolvedValueOnce(accountsFailedResult as never)
                .mockResolvedValueOnce(successfulResult as never)
            const { result } = renderHook(() => useMigrationSplashScreen())
            await act(async () => {
                await vi.advanceTimersByTimeAsync(0)
            })
            expect(result.current.status).toBe('failure')

            await act(async () => {
                result.current.handleRetry()
                await vi.advanceTimersByTimeAsync(0)
            })

            expect(runMigrationSingleFlight).toHaveBeenCalledTimes(2)
            expect(result.current.status).toBe('success')
            expect(markStartedFn).toHaveBeenCalledTimes(1)
        })

        it('reports nothing when the screen unmounts before the deadline', async () => {
            neverSettles()
            const { unmount } = renderHook(() => useMigrationSplashScreen())

            unmount()
            await vi.advanceTimersByTimeAsync(MIGRATION_SPLASH_TIMEOUT_MS)

            expect(reportDecisionFn).not.toHaveBeenCalled()
        })
    })
})
