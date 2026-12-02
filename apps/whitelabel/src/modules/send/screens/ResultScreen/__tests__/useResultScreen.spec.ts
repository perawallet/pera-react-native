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

import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { HoldingRowModel } from '@modules/portfolio'

const mocks = vi.hoisted(() => {
    class SubmissionError extends Error {
        readonly classification: string
        readonly isUnanswered: boolean
        readonly nodeError = new Error('node')
        constructor(classification: string, isUnanswered: boolean) {
            super(`Submission ${classification}`)
            this.classification = classification
            this.isUnanswered = isUnanswered
        }
    }
    class UserRejectedSigningError extends Error {}
    const parent = { goBack: vi.fn(), replace: vi.fn(), popTo: vi.fn() }
    return {
        SubmissionError,
        UserRejectedSigningError,
        parent,
        navigation: {
            goBack: vi.fn(),
            getParent: () => parent,
            addListener: vi.fn(() => vi.fn()),
        },
        account: { id: 'account-1', chains: { algorand: { address: 'S' } } },
        asset: { assetId: '0', decimals: 6, unitName: 'ALGO' },
        execute: vi.fn(),
        invalidate: vi.fn(),
        refreshSender: vi.fn(),
        rejectRequest: vi.fn(),
        signingHandlers: [] as {
            predicate: (event: unknown) => boolean
            handler: (event: unknown) => void
        }[],
    }
})

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSelectedAccount: () => mocks.account,
    chainAccountOf: (
        account: typeof mocks.account,
        chainId: keyof typeof mocks.account.chains,
    ) => account.chains[chainId],
    useAccountBalancesInvalidator: () => ({ invalidate: mocks.invalidate }),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useSingleAssetDetailsQuery: () => ({ data: mocks.asset }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@hooks/useSyncRefresh', () => ({
    useSyncRefresh: () => ({
        isRefreshing: false,
        refresh: mocks.refreshSender,
    }),
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useTransactionSendFlow: () => ({ execute: mocks.execute }),
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    SubmissionError: mocks.SubmissionError,
    UserRejectedSigningError: mocks.UserRejectedSigningError,
    useSigningRequest: () => ({ rejectRequest: mocks.rejectRequest }),
    useSigningEvent: (
        predicate: (event: unknown) => boolean,
        handler: (event: unknown) => void,
    ) => {
        mocks.signingHandlers.push({ predicate, handler })
    },
}))

import { useSendStore } from '../../../hooks/useSendStore'
import { useResultScreen } from '../useResultScreen'

const ALGO: HoldingRowModel = {
    key: 'algorand:0',
    assetId: '0',
    chainId: 'algorand',
    name: 'Algo',
    symbol: 'ALGO',
    balance: new Decimal(10),
    decimals: 6,
    fiatValue: null,
}

const emit = (event: unknown) => {
    for (const { predicate, handler } of mocks.signingHandlers) {
        if (predicate(event)) handler(event)
    }
}

describe('useResultScreen', () => {
    beforeEach(() => {
        mocks.signingHandlers.length = 0
        useSendStore.getState().setAsset(ALGO)
        useSendStore.getState().setRecipient('RECIPIENT')
        useSendStore.getState().setAmount(new Decimal('1.5'))
        useSendStore
            .getState()
            .confirmReview(new Decimal('1.5'), new Decimal(1000))
        mocks.execute.mockReturnValue(new Promise(() => {}))
    })

    it('submits once on mount with the reviewed send, even across re-renders', () => {
        const { rerender } = renderHook(() => useResultScreen())
        rerender()
        rerender()

        expect(mocks.execute).toHaveBeenCalledTimes(1)
        expect(mocks.execute).toHaveBeenCalledWith({
            params: {
                sendMode: 'normal',
                sender: mocks.account,
                receiver: 'RECIPIENT',
                asset: mocks.asset,
                amount: new Decimal('1.5'),
                isCloseAccount: false,
                feePreset: 'normal',
                maxFee: new Decimal(1000),
            },
        })
    })

    it('shows the transaction once it is submitted', async () => {
        mocks.execute.mockResolvedValue('TX1')

        const { result } = renderHook(() => useResultScreen())

        await waitFor(() => expect(result.current.status).toBe('success'))
        expect(result.current.txId).toBe('TX1')
        expect(mocks.invalidate).toHaveBeenCalled()
        // So the detail screen finds the row it opens.
        expect(mocks.refreshSender).toHaveBeenCalledTimes(1)

        act(() => result.current.viewTransaction())
        expect(mocks.parent.replace).toHaveBeenCalledWith('TransactionDetail', {
            chainId: 'algorand',
            txId: 'TX1',
        })
    })

    it('offers no retry when no node answered the submission', async () => {
        mocks.execute.mockRejectedValue(
            new mocks.SubmissionError('unknown-outcome', true),
        )

        const { result } = renderHook(() => useResultScreen())

        await waitFor(() => expect(result.current.status).toBe('unknown'))
        expect(result.current.canRetry).toBe(false)
        expect(result.current.error?.title).toBe(
            'send.errors.unknown_outcome_title',
        )
        expect(mocks.navigation.goBack).not.toHaveBeenCalled()

        act(() => result.current.done())
        expect(mocks.parent.popTo).toHaveBeenCalledWith('Home')
    })

    it("returns an unanswered send started on the asset's screen to that screen's activity", async () => {
        useSendStore.getState().setAsset(ALGO, 'asset')
        useSendStore.getState().setRecipient('RECIPIENT')
        useSendStore.getState().setAmount(new Decimal('1.5'))
        mocks.execute.mockRejectedValue(
            new mocks.SubmissionError('unknown-outcome', true),
        )

        const { result } = renderHook(() => useResultScreen())
        await waitFor(() => expect(result.current.status).toBe('unknown'))
        act(() => result.current.done())

        expect(mocks.parent.popTo).toHaveBeenCalledWith('AssetDetail', {
            assetId: '0',
            chainId: 'algorand',
        })
    })

    it('lets an answered unknown outcome go back to the review', async () => {
        mocks.execute.mockRejectedValue(
            new mocks.SubmissionError('unknown-outcome', false),
        )

        const { result } = renderHook(() => useResultScreen())

        await waitFor(() => expect(result.current.status).toBe('failed'))
        expect(result.current.canRetry).toBe(true)
        act(() => result.current.retry())
        expect(mocks.navigation.goBack).toHaveBeenCalled()
    })

    it('returns to the review when the user cancels signing', async () => {
        mocks.execute.mockRejectedValue(new mocks.UserRejectedSigningError())

        const { result } = renderHook(() => useResultScreen())

        await waitFor(() => expect(mocks.navigation.goBack).toHaveBeenCalled())
        expect(result.current.status).toBe('processing')
    })

    it('declines a fee review it has no sheet for and explains the new fee', async () => {
        let rejectSend: (error: Error) => void = () => {}
        mocks.execute.mockReturnValue(
            new Promise((_, reject) => {
                rejectSend = reject
            }),
        )
        const request = { id: 'r1', sourceType: 'local-fee-review' }
        mocks.rejectRequest.mockImplementation(() =>
            rejectSend(new mocks.UserRejectedSigningError()),
        )

        const { result } = renderHook(() => useResultScreen())
        act(() => emit({ type: 'awaiting-user', request }))

        expect(mocks.rejectRequest).toHaveBeenCalledWith(request)
        await waitFor(() => expect(result.current.status).toBe('failed'))
        expect(result.current.error?.title).toBe(
            'errors.transaction.fee_above_shown.title',
        )
        expect(mocks.navigation.goBack).not.toHaveBeenCalled()
    })

    it('leaves a headless request to sign', () => {
        renderHook(() => useResultScreen())

        act(() =>
            emit({
                type: 'awaiting-user',
                request: { id: 'r1', sourceType: 'local' },
            }),
        )

        expect(mocks.rejectRequest).not.toHaveBeenCalled()
    })
})
