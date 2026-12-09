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

const mocks = vi.hoisted(() => ({
    account: { id: 'account-1', chains: {} },
    accounts: [] as { id: string }[],
    buildHdWalletAccount: vi.fn(),
    saveAccount: vi.fn(),
    setSelectedAccountId: vi.fn(),
    clearPendingAccountRollback: vi.fn(),
    consumePendingAccountRollback: vi.fn(),
    finishPendingWipe: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useCreateAccount: () => ({
        buildHdWalletAccount: mocks.buildHdWalletAccount,
        saveAccount: mocks.saveAccount,
    }),
    useSelectedAccountId: () => ({
        setSelectedAccountId: mocks.setSelectedAccountId,
    }),
    getAllAccounts: () => mocks.accounts,
    nextAccountName: () => 'Account #1',
    clearPendingAccountRollback: mocks.clearPendingAccountRollback,
    consumePendingAccountRollback: mocks.consumePendingAccountRollback,
}))

vi.mock('@hooks/useDeleteAllData', () => ({
    useDeleteAllData: () => ({ finishPendingWipe: mocks.finishPendingWipe }),
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'testnet' }),
}))

import { useOnboardingStore } from '../useOnboardingStore'
import { useCreateWallet } from '../useCreateWallet'

describe('useCreateWallet', () => {
    beforeEach(() => {
        useOnboardingStore.getState().resetState()
        mocks.accounts = []
        mocks.buildHdWalletAccount.mockResolvedValue(mocks.account)
        mocks.saveAccount.mockResolvedValue(undefined)
        mocks.finishPendingWipe.mockResolvedValue(undefined)
        mocks.consumePendingAccountRollback.mockResolvedValue(undefined)
    })

    it('builds one wallet when create is called twice in the same tick', async () => {
        const { result } = renderHook(() => useCreateWallet())

        let outcomes: boolean[] = []
        await act(async () => {
            outcomes = await Promise.all([
                result.current.createWallet(),
                result.current.createWallet(),
            ])
        })

        expect(mocks.buildHdWalletAccount).toHaveBeenCalledTimes(1)
        expect(outcomes).toEqual([true, false])
    })

    it('saves the named account, keeps its seed and selects it', async () => {
        const { result } = renderHook(() => useCreateWallet())

        await act(async () => {
            await result.current.createWallet()
        })

        expect(mocks.buildHdWalletAccount).toHaveBeenCalledWith({
            account: 0,
            keyIndex: 0,
        })
        expect(mocks.saveAccount).toHaveBeenCalledTimes(1)
        expect(mocks.saveAccount).toHaveBeenCalledWith({
            ...mocks.account,
            name: 'Account #1',
        })
        expect(mocks.clearPendingAccountRollback).toHaveBeenCalled()
        expect(mocks.consumePendingAccountRollback).not.toHaveBeenCalled()
        expect(mocks.setSelectedAccountId).toHaveBeenCalledWith('account-1')
        expect(useOnboardingStore.getState().isOnboarding).toBe(true)
        expect(result.current.isCreating).toBe(false)
        expect(result.current.error).toBeNull()
    })

    it('rolls the seed back and leaves the flow when saving fails', async () => {
        const failure = new Error('disk full')
        mocks.saveAccount.mockRejectedValueOnce(failure)
        const { result } = renderHook(() => useCreateWallet())

        let created = true
        await act(async () => {
            created = await result.current.createWallet()
        })

        expect(created).toBe(false)
        expect(mocks.consumePendingAccountRollback).toHaveBeenCalledTimes(1)
        expect(mocks.setSelectedAccountId).not.toHaveBeenCalled()
        expect(result.current.error).toBe(failure)
        expect(useOnboardingStore.getState().isOnboarding).toBe(false)
    })

    it('lets the user retry after a failure', async () => {
        mocks.buildHdWalletAccount.mockRejectedValueOnce(new Error('keystore'))
        const { result } = renderHook(() => useCreateWallet())
        await act(async () => {
            await result.current.createWallet()
        })

        await act(async () => {
            await result.current.createWallet()
        })

        expect(mocks.buildHdWalletAccount).toHaveBeenCalledTimes(2)
        expect(mocks.saveAccount).toHaveBeenCalledTimes(1)
        expect(result.current.error).toBeNull()
    })

    // An unfinished wipe resumed after the new seed exists would delete it.
    it('finishes a pending wipe before building the wallet', async () => {
        let isWipeDone = false
        mocks.finishPendingWipe.mockImplementationOnce(async () => {
            await Promise.resolve()
            isWipeDone = true
        })
        let wasWipeDoneAtBuild = false
        mocks.buildHdWalletAccount.mockImplementationOnce(async () => {
            wasWipeDoneAtBuild = isWipeDone
            return mocks.account
        })
        const { result } = renderHook(() => useCreateWallet())

        await act(async () => {
            await result.current.createWallet()
        })

        expect(wasWipeDoneAtBuild).toBe(true)
    })

    it('does not build a wallet when the pending wipe fails', async () => {
        mocks.finishPendingWipe.mockRejectedValueOnce(new Error('wipe'))
        const { result } = renderHook(() => useCreateWallet())

        await act(async () => {
            await result.current.createWallet()
        })

        expect(mocks.buildHdWalletAccount).not.toHaveBeenCalled()
        expect(useOnboardingStore.getState().isOnboarding).toBe(false)
    })

    it('rolls back a seed built after the screen unmounted, without saving it', async () => {
        let resolveBuild: (value: typeof mocks.account) => void = () => {}
        mocks.buildHdWalletAccount.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    resolveBuild = resolve
                }),
        )
        const { result, unmount } = renderHook(() => useCreateWallet())

        let pending: Promise<boolean> = Promise.resolve(false)
        act(() => {
            pending = result.current.createWallet()
        })
        await vi.waitFor(() =>
            expect(mocks.buildHdWalletAccount).toHaveBeenCalled(),
        )
        unmount()
        // The unmount itself consumes nothing yet: the seed's rollback is
        // registered only once the build resolves.
        const rollbacksAtUnmount =
            mocks.consumePendingAccountRollback.mock.calls.length
        await act(async () => {
            resolveBuild(mocks.account)
            await pending
        })

        expect(mocks.saveAccount).not.toHaveBeenCalled()
        expect(mocks.consumePendingAccountRollback).toHaveBeenCalledTimes(
            rollbacksAtUnmount + 1,
        )
        expect(useOnboardingStore.getState().isOnboarding).toBe(false)
    })

    it('mints no seed when the screen unmounts during the pending wipe', async () => {
        let finishWipe: () => void = () => {}
        mocks.finishPendingWipe.mockImplementationOnce(
            () =>
                new Promise<void>(resolve => {
                    finishWipe = resolve
                }),
        )
        const { result, unmount } = renderHook(() => useCreateWallet())

        let pending: Promise<boolean> = Promise.resolve(true)
        act(() => {
            pending = result.current.createWallet()
        })
        unmount()
        let created = true
        await act(async () => {
            finishWipe()
            created = await pending
        })

        expect(created).toBe(false)
        expect(mocks.buildHdWalletAccount).not.toHaveBeenCalled()
        expect(useOnboardingStore.getState().isOnboarding).toBe(false)
    })

    it('refuses to create a second wallet when an account already exists', async () => {
        mocks.accounts = [{ id: 'existing' }]
        const { result } = renderHook(() => useCreateWallet())

        let created = true
        await act(async () => {
            created = await result.current.createWallet()
        })

        expect(created).toBe(false)
        expect(mocks.buildHdWalletAccount).not.toHaveBeenCalled()
        expect(mocks.saveAccount).not.toHaveBeenCalled()
    })

    it("keeps a stored account's seed when a step after saving throws", async () => {
        mocks.saveAccount.mockImplementationOnce(async () => {
            mocks.accounts = [mocks.account]
        })
        mocks.setSelectedAccountId.mockImplementationOnce(() => {
            throw new Error('persist failed')
        })
        const { result } = renderHook(() => useCreateWallet())

        let created = true
        await act(async () => {
            created = await result.current.createWallet()
        })

        expect(created).toBe(false)
        expect(mocks.consumePendingAccountRollback).not.toHaveBeenCalled()
        expect(mocks.clearPendingAccountRollback).toHaveBeenCalled()
        expect(result.current.error?.message).toBe('persist failed')
    })

    it('keeps the saved wallet when the screen unmounts after creating it', async () => {
        const { result, unmount } = renderHook(() => useCreateWallet())
        await act(async () => {
            await result.current.createWallet()
        })

        unmount()

        expect(mocks.consumePendingAccountRollback).not.toHaveBeenCalled()
    })
})
