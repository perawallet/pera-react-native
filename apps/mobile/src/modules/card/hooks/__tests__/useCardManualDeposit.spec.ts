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
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import { assertOnline, NoConnectionError } from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    CardEscrowOtherNetworkError,
    CardOwnerMismatchError,
    useCardStore,
    type SubmitAndConfirmParams,
} from '@perawallet/wallet-core-card'
import { SubmissionError } from '@perawallet/wallet-core-signing'

const { mockBuildDeposit, mockSettlementAsset } = vi.hoisted(() => ({
    mockBuildDeposit: vi.fn(),
    mockSettlementAsset: vi.fn(),
}))
const mockSubmit = vi.fn()
const mockAssignFeeToGroup = vi.fn()
const mockInvalidateQueries = vi.fn()

vi.mock('@perawallet/wallet-core-card', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-card')),
    useSubmitAndConfirmMutation: () => ({ mutateAsync: mockSubmit }),
    buildCardManualDeposit: mockBuildDeposit,
    getCardSettlementAssetId: mockSettlementAsset,
}))

vi.mock('@perawallet/wallet-core-signing', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-signing')),
    useMinimumFeeCalculator: () => ({
        assignFeeToGroup: mockAssignFeeToGroup,
    }),
}))

const SCOPE = { chainId: 'algorand', networkId: 'testnet' }
vi.mock('../useCardScope', () => ({ useCardScope: () => SCOPE }))
vi.mock('@hooks/useLanguage')

vi.mock('@tanstack/react-query', async () => ({
    ...(await vi.importActual<object>('@tanstack/react-query')),
    useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}))

import {
    useCardManualDeposit,
    CardEscrowUnavailableError,
} from '../useCardManualDeposit'

const account: WalletAccount = {
    id: 'funding',
    name: '',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: 'FUNDINGADDR' } },
}
const ESCROW = 'ESCROWCARDADDR'

describe('useCardManualDeposit', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useCardStore.setState({
            escrowCardAddress: ESCROW,
            escrowCardScopeKey: toScopeKey({
                chainId: 'algorand',
                networkId: 'testnet',
            }),
        })
        mockSettlementAsset.mockReturnValue('10458941')
        mockBuildDeposit.mockResolvedValue(['TXN'])
        mockAssignFeeToGroup.mockResolvedValue({ transactions: ['FEED_TXN'] })
        mockSubmit.mockImplementation(
            async ({ buildTransactions }: SubmitAndConfirmParams) => {
                await buildTransactions()
                return { txIds: ['TX1'] }
            },
        )
    })

    it('transfers USDC in base units from the account to the escrow card', async () => {
        const { result } = renderHook(() => useCardManualDeposit())

        await result.current.deposit({ account, amount: new Decimal('0.4') })

        expect(mockSettlementAsset).toHaveBeenCalledWith(SCOPE)
        expect(mockBuildDeposit).toHaveBeenCalledWith(
            { sender: 'FUNDINGADDR', cardAddress: ESCROW, amount: 400_000n },
            SCOPE,
        )
        expect(mockAssignFeeToGroup).toHaveBeenCalledWith({
            transactions: ['TXN'],
        })
        expect(mockSubmit).toHaveBeenCalledWith({
            sender: 'FUNDINGADDR',
            action: 'deposit',
            amount: 400_000n,
            buildTransactions: expect.any(Function),
            source: {
                name: 'card-add-funds',
                description: 'peraCard.signing.add_funds_source_description',
            },
        })
        const [{ buildTransactions }] = mockSubmit.mock.calls[0]
        await expect(buildTransactions()).resolves.toEqual(['FEED_TXN'])
    })

    // The card balance is read off the escrow account, so a deposit that
    // doesn't invalidate it leaves the screen showing the pre-deposit figure.
    it('invalidates the escrow balance and the sender holdings', async () => {
        const { result } = renderHook(() => useCardManualDeposit())

        await result.current.deposit({ account, amount: new Decimal('1') })

        expect(mockInvalidateQueries).toHaveBeenCalled()
        const keys = mockInvalidateQueries.mock.calls.map(call =>
            JSON.stringify(call[0]),
        )
        expect(keys.some(key => key.includes(ESCROW))).toBe(true)
    })

    it('keeps the unknown outcome and still refreshes the balances', async () => {
        const unknown = new SubmissionError(
            ['TX1'],
            'unknown-outcome',
            Object.assign(new Error('not confirmed'), {
                code: 'confirmation_unknown',
            }),
        )
        mockSubmit.mockRejectedValue(unknown)
        const { result } = renderHook(() => useCardManualDeposit())

        await expect(
            result.current.deposit({ account, amount: new Decimal('1') }),
        ).rejects.toBe(unknown)
        expect(JSON.stringify(mockInvalidateQueries.mock.calls)).toContain(
            ESCROW,
        )
        expect(mockBuildDeposit).not.toHaveBeenCalled()
    })

    it('offline, still runs the submit so an earlier transfer can be rechecked, but builds nothing', async () => {
        vi.mocked(assertOnline).mockImplementationOnce(() => {
            throw new NoConnectionError()
        })
        const { result } = renderHook(() => useCardManualDeposit())

        await expect(
            result.current.deposit({ account, amount: new Decimal('1') }),
        ).rejects.toBeInstanceOf(NoConnectionError)
        expect(mockSubmit).toHaveBeenCalledTimes(1)
        expect(mockBuildDeposit).not.toHaveBeenCalled()
    })

    it('refuses to deposit when no card has been created', async () => {
        useCardStore.setState({ escrowCardAddress: null })
        const { result } = renderHook(() => useCardManualDeposit())

        await expect(
            result.current.deposit({ account, amount: new Decimal('1') }),
        ).rejects.toBeInstanceOf(CardEscrowUnavailableError)
        expect(mockSubmit).not.toHaveBeenCalled()
    })

    it.each([toScopeKey({ chainId: 'algorand', networkId: 'mainnet' }), null])(
        'builds nothing for a card recorded on %s',
        async escrowCardScopeKey => {
            useCardStore.setState({ escrowCardScopeKey })
            const { result } = renderHook(() => useCardManualDeposit())

            await expect(
                result.current.deposit({ account, amount: new Decimal('1') }),
            ).rejects.toBeInstanceOf(CardEscrowOtherNetworkError)
            expect(mockBuildDeposit).not.toHaveBeenCalled()
            expect(mockSubmit).not.toHaveBeenCalled()
        },
    )

    it('never assigns fees when the card owner check refuses the stored address', async () => {
        const mismatch = new CardOwnerMismatchError()
        mockBuildDeposit.mockRejectedValueOnce(mismatch)
        const { result } = renderHook(() => useCardManualDeposit())

        await expect(
            result.current.deposit({ account, amount: new Decimal('1') }),
        ).rejects.toBe(mismatch)
        expect(mockBuildDeposit).toHaveBeenCalledExactlyOnceWith(
            { sender: 'FUNDINGADDR', cardAddress: ESCROW, amount: 1_000_000n },
            SCOPE,
        )
        expect(mockAssignFeeToGroup).not.toHaveBeenCalled()
    })

    it('refuses to deposit on a network with no settlement asset', async () => {
        mockSettlementAsset.mockReturnValue(null)
        const { result } = renderHook(() => useCardManualDeposit())

        await expect(
            result.current.deposit({ account, amount: new Decimal('1') }),
        ).rejects.toBeInstanceOf(CardEscrowUnavailableError)
        expect(mockBuildDeposit).not.toHaveBeenCalled()
    })

    it('refuses to deposit from an account with no address on the card chain', async () => {
        const { result } = renderHook(() => useCardManualDeposit())

        await expect(
            result.current.deposit({
                account: {
                    ...account,
                    chains: { ethereum: { address: '0xF' } },
                },
                amount: new Decimal('1'),
            }),
        ).rejects.toBeInstanceOf(CardEscrowUnavailableError)
        expect(mockBuildDeposit).not.toHaveBeenCalled()
    })
})
