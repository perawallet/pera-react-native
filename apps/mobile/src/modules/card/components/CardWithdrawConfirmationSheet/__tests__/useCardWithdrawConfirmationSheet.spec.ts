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

import { CALL_OUTCOMES, holdNextCall } from '@test-utils/heldCall'
import { renderHook } from '@test-utils/render'
import { act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    SubmissionError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'

const mocks = vi.hoisted(() => ({
    request: vi.fn(),
    isRequesting: false,
    pending: null as unknown,
    isPendingLoading: false,
    isPendingUnavailable: false,
    refetchPending: vi.fn(),
    cardBalance: '150' as string | null,
    owner: null as unknown,
    resolve: vi.fn(),
    dismiss: vi.fn(),
    showError: vi.fn(),
}))

const owner = { address: 'OWNER', name: 'Main Account' }

vi.mock('../../../hooks', () => ({
    useCardWithdraw: () => ({
        request: mocks.request,
        isRequesting: mocks.isRequesting,
        pending: mocks.pending,
        isPendingLoading: mocks.isPendingLoading,
        isPendingUnavailable: mocks.isPendingUnavailable,
        refetchPending: mocks.refetchPending,
    }),
    useCardEscrowBalance: () => ({
        balance:
            mocks.cardBalance === null ? null : new Decimal(mocks.cardBalance),
        isLoading: false,
    }),
    useCardOwnerAccount: () => mocks.owner,
    useCardErrorToast: () => mocks.showError,
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheetResult: () => ({
        resolve: mocks.resolve,
        dismiss: mocks.dismiss,
    }),
}))

import { useCardWithdrawConfirmationSheet } from '../useCardWithdrawConfirmationSheet'

describe('useCardWithdrawConfirmationSheet', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isRequesting = false
        mocks.pending = null
        mocks.isPendingLoading = false
        mocks.isPendingUnavailable = false
        mocks.cardBalance = '150'
        mocks.owner = owner
        mocks.request.mockResolvedValue(undefined)
    })

    it('requests the withdrawal and resolves the sheet on confirm', async () => {
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('25.5') }),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.request).toHaveBeenCalledWith(new Decimal('25.5'))
        expect(mocks.resolve).toHaveBeenCalledWith('confirm')
    })

    it('formats the amount for display with two decimals', () => {
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('25.5') }),
        )

        expect(result.current.amountDisplay).toBe('25.50')
        expect(result.current.destinationAccount).toBe(owner)
    })

    it.each(['10.006', '0.004', '10.123456'])(
        'names exactly the %s it requests',
        async amount => {
            const { result } = renderHook(() =>
                useCardWithdrawConfirmationSheet({
                    amount: new Decimal(amount),
                }),
            )
            await act(async () => {
                result.current.onConfirm()
            })

            expect(result.current.amountDisplay).toBe(amount)
            expect(mocks.request).toHaveBeenCalledWith(new Decimal(amount))
        },
    )

    it('keeps the sheet open and toasts when the request fails', async () => {
        mocks.request.mockRejectedValue(new Error('boom'))
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.showError).toHaveBeenCalledTimes(1)
        expect(mocks.resolve).not.toHaveBeenCalled()
    })

    it('sends nothing while the card balance is unknown', async () => {
        mocks.cardBalance = null
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.request).not.toHaveBeenCalled()
        expect(mocks.showError).toHaveBeenCalledTimes(1)
    })

    it('sends nothing and reads again while an open request cannot be ruled out', async () => {
        mocks.isPendingUnavailable = true
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.request).not.toHaveBeenCalled()
        expect(mocks.refetchPending).toHaveBeenCalledTimes(1)
        expect(mocks.showError).toHaveBeenCalledTimes(1)
    })

    it('sends nothing while the open request is still being read', async () => {
        mocks.isPendingLoading = true
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(result.current.isConfirmDisabled).toBe(true)
        expect(mocks.request).not.toHaveBeenCalled()
        expect(mocks.showError).not.toHaveBeenCalled()
    })

    it('closes the sheet when the request was sent but not confirmed', async () => {
        const unknown = new SubmissionError(
            ['TX1'],
            'unknown-outcome',
            Object.assign(new Error('not confirmed'), {
                code: 'confirmation_unknown',
            }),
        )
        mocks.request.mockRejectedValue(unknown)
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith(unknown)
        expect(mocks.dismiss).toHaveBeenCalledTimes(1)
        expect(mocks.resolve).not.toHaveBeenCalled()
    })

    // Backing out of the signing review is a user action, not a failure.
    it('stays silent when the user rejects the signing review', async () => {
        mocks.request.mockRejectedValue(new UserRejectedSigningError())
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.showError).not.toHaveBeenCalled()
        expect(mocks.resolve).not.toHaveBeenCalled()
    })

    it.each([
        ['the owner is gone', () => (mocks.owner = null), '1'],
        ['a request is already pending', () => (mocks.pending = {}), '1'],
        [
            'the amount exceeds the card balance',
            () => (mocks.cardBalance = '0.5'),
            '1',
        ],
    ])(
        're-checks before submitting and toasts when %s',
        async (_, arrange, amount) => {
            arrange()
            const { result } = renderHook(() =>
                useCardWithdrawConfirmationSheet({
                    amount: new Decimal(amount),
                }),
            )
            await act(async () => {
                result.current.onConfirm()
            })

            expect(mocks.request).not.toHaveBeenCalled()
            expect(mocks.showError).toHaveBeenCalledWith(null)
        },
    )

    it('shows the button busy while the request is in flight', () => {
        mocks.isRequesting = true
        const { result } = renderHook(() =>
            useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
        )

        expect(result.current.isWithdrawing).toBe(true)
    })

    it.each(CALL_OUTCOMES)(
        'requests once for two taps, and takes another after one that %s',
        async (_outcome, failure) => {
            const held = holdNextCall(mocks.request)
            const { result } = renderHook(() =>
                useCardWithdrawConfirmationSheet({ amount: new Decimal('1') }),
            )

            act(() => {
                result.current.onConfirm()
                result.current.onConfirm()
            })

            expect(mocks.request).toHaveBeenCalledTimes(1)

            await act(async () => held.settle(failure))
            await act(async () => result.current.onConfirm())

            expect(mocks.request).toHaveBeenCalledTimes(2)
        },
    )
})
