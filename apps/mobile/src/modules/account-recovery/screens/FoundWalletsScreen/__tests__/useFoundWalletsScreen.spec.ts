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

import { renderHook, act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useFoundWalletsScreen } from '../useFoundWalletsScreen'

const mocks = vi.hoisted(() => ({
    restore: vi.fn(),
    snooze: vi.fn(),
    decline: vi.fn(),
    successToast: vi.fn(),
    errorToast: vi.fn(),
    loggerError: vi.fn(),
}))

const found = [{ id: 'one', name: 'One' }]

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useFoundAccounts: () => ({
        foundAccounts: found,
        isOffered: true,
        restore: mocks.restore,
        snooze: mocks.snooze,
        decline: mocks.decline,
    }),
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: { error: mocks.loggerError, warn: vi.fn(), info: vi.fn() },
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        successToast: mocks.successToast,
        errorToast: mocks.errorToast,
    }),
}))

describe('useFoundWalletsScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('offers the wallets the reconciliation found', () => {
        const { result } = renderHook(() => useFoundWalletsScreen())

        expect(result.current.foundAccounts).toBe(found)
    })

    it('restores them and says so', () => {
        mocks.restore.mockReturnValueOnce(found)
        const { result } = renderHook(() => useFoundWalletsScreen())

        act(() => result.current.handleRestore())

        expect(mocks.restore).toHaveBeenCalledOnce()
        expect(mocks.successToast).toHaveBeenCalledWith(
            'account_recovery.found_wallets.restored_toast',
            '',
        )
        expect(mocks.errorToast).not.toHaveBeenCalled()
    })

    it('does not claim a restore when no offered key was still free', () => {
        mocks.restore.mockReturnValueOnce([])
        const { result } = renderHook(() => useFoundWalletsScreen())

        act(() => result.current.handleRestore())

        expect(mocks.successToast).not.toHaveBeenCalled()
        expect(mocks.errorToast).not.toHaveBeenCalled()
    })

    it('reports a failed restore and leaves the offer in place', () => {
        mocks.restore.mockImplementationOnce(() => {
            throw new Error('accounts store unavailable')
        })
        const { result } = renderHook(() => useFoundWalletsScreen())

        act(() => result.current.handleRestore())

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'account_recovery.found_wallets.restore_failed',
            '',
        )
        expect(mocks.successToast).not.toHaveBeenCalled()
        expect(mocks.snooze).not.toHaveBeenCalled()
        expect(mocks.decline).not.toHaveBeenCalled()
    })

    it('snoozes the offer on "Not now"', () => {
        const { result } = renderHook(() => useFoundWalletsScreen())

        act(() => result.current.handleNotNow())

        expect(mocks.snooze).toHaveBeenCalledOnce()
        expect(mocks.decline).not.toHaveBeenCalled()
        expect(mocks.restore).not.toHaveBeenCalled()
    })

    it('declines the offer for good on "Don\'t show again"', () => {
        const { result } = renderHook(() => useFoundWalletsScreen())

        act(() => result.current.handleDoNotShowAgain())

        expect(mocks.decline).toHaveBeenCalledOnce()
        expect(mocks.snooze).not.toHaveBeenCalled()
        expect(mocks.restore).not.toHaveBeenCalled()
    })
})
