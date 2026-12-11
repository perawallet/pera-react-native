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

import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { describe, expect, it, vi } from 'vitest'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import type { EthereumTransactionPresentation } from '../../../hooks/useEthereumTransactionPresentation'
import { useEthereumSimulationSection } from '../../EthereumSimulationSection'
import { useEthereumTransactionReview } from '../useEthereumTransactionReview'

vi.mock('../../EthereumSimulationSection', () => ({
    useEthereumSimulationSection: vi.fn(),
}))

const mockVerifiedCall = vi.hoisted(() => ({
    current: { status: 'idle' } as { status: string; call?: object },
}))
vi.mock('../../../hooks/useEthereumVerifiedCall', () => ({
    useEthereumVerifiedCall: () => mockVerifiedCall.current,
}))

vi.mock('@perawallet/wallet-core-assets', async importOriginal => {
    const { Decimal: PriceDecimal } = await import('decimal.js')
    return {
        ...(await importOriginal<object>()),
        useAssetsQuery: () => ({ data: new Map() }),
        useAssetPricesQuery: () => ({
            data: new Map([['eth', { usdPrice: new PriceDecimal(3000) }]]),
        }),
    }
})

vi.mock('@perawallet/wallet-core-chain-contract', async importOriginal => ({
    ...(await importOriginal<object>()),
    truncateAddressOn: (_chainId: string, address: string) =>
        `short:${address}`,
}))

vi.mock('@modules/signing', () => ({
    PredictedFailureMessage: () => null,
}))

vi.mock('../EthereumHighFeeMessage', () => ({
    EthereumHighFeeMessage: () => null,
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string, params?: object) =>
            params ? `${key}|${JSON.stringify(params)}` : key,
    }),
}))

const presentation = {
    scope: { chainId: 'ethereum', networkId: 'sepolia' },
    titleKey: 'transactions.list_item.contract_call',
    hasHighFee: true,
    reviewFee: { maxAmount: new Decimal(1) },
    isTransfer: false,
    standardCall: undefined,
    contractAction: undefined,
    knownContract: null,
    view: { action: undefined, to: '0xcontract' },
} as unknown as EthereumTransactionPresentation

const review = (
    verifiedOrigin?: string,
    overrides: Partial<EthereumTransactionPresentation> = {},
) =>
    renderHook(() =>
        useEthereumTransactionReview({
            presentation: { ...presentation, ...overrides },
            verifiedOrigin,
        }),
    ).result.current

describe('useEthereumTransactionReview', () => {
    it('makes only the predicted failure high-risk, and the high fee and notices advisory', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'reverted',
            reason: null,
        })

        const { warningItems } = review()

        expect(
            warningItems.map(({ id, isHighRisk }) => [id, isHighRisk]),
        ).toEqual([
            ['predicted_failure_warning', true],
            ['ethereum_high_fee_warning', false],
            ['ethereum_contract_call_warning', false],
        ])
    })

    it('names the requesting host in the unchecked-call notice and the high-fee message', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'hidden',
        })

        const { warningItems } = review('https://app.uniswap.org/swap')

        const byId = (id: string) => warningItems.find(item => item.id === id)
        expect(byId('ethereum_contract_call_warning')?.message).toBe(
            'transactions.contract_call.unchecked_warning|{"domain":"app.uniswap.org"}',
        )
        expect(byId('ethereum_high_fee_warning')?.message).toMatchObject({
            props: {
                maxFee: presentation.reviewFee?.maxAmount,
                requesterHost: 'app.uniswap.org',
            },
        })
    })

    it('uses the no-source notice when nothing observed who asked', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'hidden',
        })

        const { warningItems } = review()

        expect(
            warningItems.find(
                item => item.id === 'ethereum_contract_call_warning',
            )?.message,
        ).toBe('transactions.contract_call.unchecked_warning_no_source')
    })

    it('hands the changes card the native coin a gateway supply sends, priced', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'unavailable',
        })

        const { actionChanges } = review(undefined, {
            contractAction: {
                kind: 'supply',
                amount: {
                    asset: {
                        assetId: 'eth',
                        unitName: 'ETH',
                        decimals: 18,
                    } as PeraAsset,
                    value: new Decimal('0.005'),
                    isBaseUnits: false,
                },
                isEntireBalance: false,
            },
        })

        expect(actionChanges.receive).toEqual([])
        expect(actionChanges.spend).toMatchObject([
            {
                assetId: 'eth',
                direction: 'spend',
                amount: new Decimal('0.005'),
                usdPrice: new Decimal(3000),
            },
        ])
    })

    it('hands the changes card nothing for a call predicted to revert', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'reverted',
            reason: null,
        })

        const { actionChanges } = review(undefined, {
            contractAction: {
                kind: 'borrow',
                amount: {
                    asset: { assetId: 'eth', decimals: 18 } as PeraAsset,
                    value: new Decimal('1'),
                    isBaseUnits: false,
                },
                isEntireBalance: false,
            },
        })

        expect(actionChanges).toEqual({
            spend: [],
            receive: [],
            isReceiveUnknown: false,
        })
    })

    it('names a wrap target without a stored record by its short address, in native decimals', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'unavailable',
        })

        const { actionChanges } = review(undefined, {
            contractAction: {
                kind: 'wrap',
                amount: {
                    asset: {
                        assetId: 'eth',
                        unitName: 'ETH',
                        decimals: 18,
                    } as PeraAsset,
                    value: new Decimal('2'),
                    isBaseUnits: false,
                },
            },
        })

        expect(actionChanges.receive).toMatchObject([
            {
                assetId: '0xcontract',
                asset: { unitName: 'short:0xcontract', decimals: 18 },
                amount: new Decimal('2'),
            },
        ])
    })

    it('leaves an unavailable simulation to the changes card, not the cautions', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'unavailable',
        })

        const { warningItems } = review()

        expect(warningItems.map(({ id }) => id)).not.toContain(
            'ethereum_simulation_unavailable',
        )
    })

    it('asks the user to interact with an unknown contract, aimed at its short address and marked unverified', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'hidden',
        })
        mockVerifiedCall.current = { status: 'idle' }

        const { title, target } = review()

        expect(title).toBe('signing.review.title_contract_interaction')
        expect(target).toEqual({
            label: 'short:0xcontract',
            status: 'unverified',
        })
    })

    it("doesn't headline a verified call to a contract Pera doesn't know with the name its author chose", () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'hidden',
        })
        mockVerifiedCall.current = {
            status: 'decoded',
            call: { functionName: 'Security_Update' },
        }

        const { title, target } = review()

        expect(title).toBe('signing.review.title_contract_interaction')
        expect(target).toEqual({
            label: 'short:0xcontract',
            status: 'unverified',
        })
        mockVerifiedCall.current = { status: 'idle' }
    })

    it('titles a verified call by its function name and a known contract by its label', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'hidden',
        })
        mockVerifiedCall.current = {
            status: 'decoded',
            call: { functionName: 'claimAllRewardsToSelf' },
        }

        const { title, target } = review(undefined, {
            knownContract: { name: 'Aave Rewards' },
        })

        expect(title).toBe('Claim all rewards to self')
        expect(target).toEqual({ label: 'Aave Rewards', status: 'verified' })
        mockVerifiedCall.current = { status: 'idle' }
    })

    it('sends a transfer to its recipient with what it sends as the spend', () => {
        vi.mocked(useEthereumSimulationSection).mockReturnValue({
            status: 'hidden',
        })
        const asset = { assetId: 'native', unitName: 'ETH' }

        const { target, transferSpend } = review(undefined, {
            isTransfer: true,
            counterparty: '0xrecipient',
            amount: { asset, value: new Decimal(1) },
        } as unknown as Partial<EthereumTransactionPresentation>)

        expect(target).toEqual({ label: 'short:0xrecipient' })
        expect(transferSpend).toMatchObject([
            { assetId: 'native', direction: 'spend', amount: new Decimal(1) },
        ])
    })

    it('hands back the simulation it ran once', () => {
        const state = { status: 'hidden' } as const
        vi.mocked(useEthereumSimulationSection).mockReturnValue(state)

        expect(review().simulation).toBe(state)
    })
})
