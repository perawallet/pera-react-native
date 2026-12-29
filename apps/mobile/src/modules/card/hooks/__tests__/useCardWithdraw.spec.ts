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

import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    CardEscrowOtherNetworkError,
    useCardStore,
    type SubmitAndConfirmParams,
} from '@perawallet/wallet-core-card'
import { SubmissionError } from '@perawallet/wallet-core-signing'

const mocks = vi.hoisted(() => ({
    owner: { chains: { algorand: { address: 'OWNER' } } } as unknown,
    pending: null as unknown,
    waitTimeSeconds: 20 as number | null,
    buildRequest: vi.fn(),
    buildWithdraw: vi.fn(),
    buildCancel: vi.fn(),
    invalidatePending: vi.fn(),
    submit: vi.fn(),
    assignFeeToGroup: vi.fn(),
    invalidateQueries: vi.fn(),
    onLedgerChange: undefined as (() => void) | undefined,
}))

vi.mock('@perawallet/wallet-core-card', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-card')),
    useEscrowWithdrawal: () => ({
        buildRequest: mocks.buildRequest,
        buildWithdraw: mocks.buildWithdraw,
        buildCancel: mocks.buildCancel,
    }),
    useCardPendingWithdrawalQuery: () => ({
        pending: mocks.pending,
        waitTimeSeconds: mocks.waitTimeSeconds,
        isLoading: false,
        invalidate: mocks.invalidatePending,
    }),
    useSubmitAndConfirmMutation: () => ({ mutateAsync: mocks.submit }),
}))
vi.mock('@perawallet/wallet-core-signing', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-signing')),
    subscribeToSubmissionLedger: (listener: () => void) => {
        mocks.onLedgerChange = listener
        return () => {
            mocks.onLedgerChange = undefined
        }
    },
    useMinimumFeeCalculator: () => ({
        assignFeeToGroup: mocks.assignFeeToGroup,
    }),
}))
vi.mock(
    '@perawallet/wallet-core-chain-algorand/blockchain',
    async importOriginal => ({
        ...(await importOriginal<
            typeof import('@perawallet/wallet-core-chain-algorand/blockchain')
        >()),
    }),
)

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'testnet' }),
}))
vi.mock('@tanstack/react-query', async () => ({
    ...(await vi.importActual<object>('@tanstack/react-query')),
    useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}))
vi.mock('@hooks/useLanguage')
vi.mock('../useCardOwnerAccount', () => ({
    useCardOwnerAccount: () => mocks.owner as WalletAccount | null,
}))

import { useCardWithdraw } from '../useCardWithdraw'
import { CardEscrowUnavailableError } from '../useCardManualDeposit'
import { registerAlgorandCardAdapter } from '@test-utils/cardChainAdapter'

const nowSeconds = () => Math.floor(Date.now() / 1000)
const pendingCreatedAt = (createdAt: number) => ({
    card: 'CARD',
    recipient: 'OWNER',
    asset: '10458941',
    amount: 250_000n,
    createdAt,
    nonce: 0n,
})

beforeEach(() => {
    registerAlgorandCardAdapter()
})

describe('useCardWithdraw', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useCardStore.setState({
            escrowCardAddress: 'CARD',
            escrowCardScopeKey: toScopeKey({
                chainId: 'algorand',
                networkId: 'testnet',
            }),
        })
        mocks.owner = { chains: { algorand: { address: 'OWNER' } } }
        mocks.pending = null
        mocks.waitTimeSeconds = 20
        mocks.buildRequest.mockResolvedValue(['REQ'])
        mocks.buildWithdraw.mockResolvedValue(['WITHDRAW'])
        mocks.buildCancel.mockResolvedValue(['CANCEL'])
        mocks.assignFeeToGroup.mockImplementation(
            async ({ transactions }: { transactions: unknown[] }) => ({
                transactions,
            }),
        )
        mocks.submit.mockImplementation(
            async ({ buildTransactions }: SubmitAndConfirmParams) => {
                await buildTransactions()
                return { txIds: ['TX'] }
            },
        )
        mocks.invalidatePending.mockResolvedValue(undefined)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('requests a withdrawal from the owner in base units and refreshes the pending state', async () => {
        const { result } = renderHook(() => useCardWithdraw())

        await act(() => result.current.request(new Decimal('0.25')))

        expect(mocks.buildRequest).toHaveBeenCalledWith({
            sender: 'OWNER',
            cardAddress: 'CARD',
            amount: 250_000n,
        })
        expect(mocks.submit).toHaveBeenCalledWith({
            sender: 'OWNER',
            action: 'withdraw-request',
            amount: 250_000n,
            buildTransactions: expect.any(Function),
            source: {
                name: 'card-withdraw-request',
                description:
                    'peraCard.signing.withdraw_request_source_description',
            },
        })
        expect(mocks.invalidatePending).toHaveBeenCalled()
    })

    it('completes the pending request for its stored amount and refreshes both balances', async () => {
        mocks.pending = pendingCreatedAt(nowSeconds() - 60)
        const { result } = renderHook(() => useCardWithdraw())

        await act(() => result.current.complete())

        expect(mocks.buildWithdraw).toHaveBeenCalledWith({
            sender: 'OWNER',
            cardAddress: 'CARD',
            amount: 250_000n,
        })
        expect(mocks.submit).toHaveBeenCalledWith({
            sender: 'OWNER',
            action: 'withdraw-complete',
            amount: 250_000n,
            buildTransactions: expect.any(Function),
            source: {
                name: 'card-withdraw',
                description: 'peraCard.signing.withdraw_source_description',
            },
        })
        expect(mocks.invalidatePending).toHaveBeenCalled()
        // The card balance is read off the escrow account, so it has to be
        // dropped along with the owner's holdings that just received the funds.
        expect(JSON.stringify(mocks.invalidateQueries.mock.calls)).toContain(
            'CARD',
        )
    })

    it('cancels the pending request', async () => {
        mocks.pending = pendingCreatedAt(nowSeconds())
        const { result } = renderHook(() => useCardWithdraw())

        await act(() => result.current.cancel())

        expect(mocks.buildCancel).toHaveBeenCalledWith({
            sender: 'OWNER',
            cardAddress: 'CARD',
        })
        expect(mocks.submit).toHaveBeenCalledWith({
            sender: 'OWNER',
            action: 'withdraw-cancel',
            buildTransactions: expect.any(Function),
            source: {
                name: 'card-withdraw-cancel',
                description:
                    'peraCard.signing.withdraw_cancel_source_description',
            },
        })
    })

    it.each(['request', 'complete', 'cancel'] as const)(
        'keeps the unknown outcome of a %s and still refreshes the pending state',
        async step => {
            mocks.pending = pendingCreatedAt(nowSeconds() - 60)
            const unknown = new SubmissionError(
                ['TX1'],
                'unknown-outcome',
                Object.assign(new Error('not confirmed'), {
                    code: 'confirmation_unknown',
                }),
            )
            mocks.submit.mockRejectedValue(unknown)
            const { result } = renderHook(() => useCardWithdraw())

            await act(async () => {
                await expect(
                    result.current[step](new Decimal('0.25')),
                ).rejects.toBe(unknown)
            })

            expect(mocks.invalidatePending).toHaveBeenCalledTimes(1)
        },
    )

    it('refreshes the card balance and pending state when an attempt settles later', () => {
        const { unmount } = renderHook(() => useCardWithdraw())

        mocks.onLedgerChange?.()

        expect(mocks.invalidatePending).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(mocks.invalidateQueries.mock.calls)).toContain(
            'CARD',
        )
        unmount()
        expect(mocks.onLedgerChange).toBeUndefined()
    })

    it.each(['request', 'complete', 'cancel'] as const)(
        'builds nothing to %s on a card recorded on another network',
        async step => {
            useCardStore.setState({
                escrowCardScopeKey: toScopeKey({
                    chainId: 'algorand',
                    networkId: 'mainnet',
                }),
            })
            mocks.pending = pendingCreatedAt(nowSeconds() - 60)
            const { result } = renderHook(() => useCardWithdraw())

            await act(async () => {
                await expect(
                    result.current[step](new Decimal('0.25')),
                ).rejects.toBeInstanceOf(CardEscrowOtherNetworkError)
            })

            expect(mocks.submit).not.toHaveBeenCalled()
            expect(mocks.buildRequest).not.toHaveBeenCalled()
            expect(mocks.buildWithdraw).not.toHaveBeenCalled()
            expect(mocks.buildCancel).not.toHaveBeenCalled()
        },
    )

    it('refuses every step without a card owner in the wallet', async () => {
        mocks.owner = null
        const { result } = renderHook(() => useCardWithdraw())

        await expect(
            result.current.request(new Decimal('1')),
        ).rejects.toBeInstanceOf(CardEscrowUnavailableError)
        expect(mocks.submit).not.toHaveBeenCalled()
    })

    it('exposes the pending amount in display units and counts down to readiness', () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
        mocks.pending = pendingCreatedAt(nowSeconds())
        const { result } = renderHook(() => useCardWithdraw())

        expect(result.current.pendingAmount.toFixed(2)).toBe('0.25')
        expect(result.current.isReady).toBe(false)
        // 20s wait time plus the 5s block-time buffer.
        expect(result.current.secondsUntilReady).toBe(25)

        act(() => {
            vi.advanceTimersByTime(1000)
        })

        expect(result.current.secondsUntilReady).toBe(24)
    })

    it('is ready once the wait and buffer have elapsed', () => {
        mocks.pending = pendingCreatedAt(nowSeconds() - 60)
        const { result } = renderHook(() => useCardWithdraw())

        expect(result.current.isReady).toBe(true)
        expect(result.current.secondsUntilReady).toBe(0)
    })

    // Without the wait time the contract would reject `withdraw` anyway, so
    // the UI must not offer Complete.
    it('is never ready while the contract has no wait time set', () => {
        mocks.pending = pendingCreatedAt(nowSeconds() - 60)
        mocks.waitTimeSeconds = null
        const { result } = renderHook(() => useCardWithdraw())

        expect(result.current.isReady).toBe(false)
    })
})
