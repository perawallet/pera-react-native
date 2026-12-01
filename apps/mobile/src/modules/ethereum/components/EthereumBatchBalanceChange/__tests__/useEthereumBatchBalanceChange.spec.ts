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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import { useEthereumBatchBalanceChange } from '../useEthereumBatchBalanceChange'

const SCOPE = { chainId: 'ethereum', networkId: 'mainnet' }
const SIGNER = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'
const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ROUTER = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45'
const ETH = { assetId: 'eth', unitName: 'ETH', decimals: 18 } as PeraAsset
const USDC = {
    assetId: TOKEN,
    unitName: 'USDC',
    decimals: 6,
    peraMetadata: { verificationTier: 'verified' },
} as PeraAsset

const mockViews = vi.hoisted(() => ({ current: null as unknown }))
const mockAssets = vi.hoisted(() => ({
    current: { data: new Map(), isFetched: true },
}))
const mockIsDecoding = vi.hoisted(() => ({ current: true }))
const mockUseAssetPricesQuery = vi.hoisted(() =>
    vi.fn(() => ({ data: new Map() })),
)
vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<object>()),
    useChainCapability: () => mockIsDecoding.current,
}))
vi.mock('../../../hooks/useEthereumBatchViews', () => ({
    useEthereumBatchViews: () => ({ scope: SCOPE, views: mockViews.current }),
}))
vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<object>()),
    useSigningPipeline: () => ({
        currentRequest: { verifiedOrigin: 'https://app.example.org' },
    }),
}))
vi.mock('@perawallet/wallet-core-assets', async importOriginal => ({
    ...(await importOriginal<object>()),
    useNativeAsset: () => ETH,
    useAssetsQuery: () => mockAssets.current,
    useAssetPricesQuery: mockUseAssetPricesQuery,
}))

const call = (fields: object) => ({
    kind: 'contract-call',
    from: SIGNER,
    to: TOKEN,
    value: new Decimal(0),
    data: '0xdeadbeef',
    isPreview: true,
    ...fields,
})

const TRANSFER = call({
    call: {
        kind: 'transfer',
        contract: TOKEN,
        from: SIGNER,
        to: OTHER,
        value: new Decimal(2_500_000),
    },
})
const APPROVAL = call({
    call: {
        kind: 'approve',
        contract: TOKEN,
        spender: ROUTER,
        value: new Decimal(1),
    },
})

describe('useEthereumBatchBalanceChange', () => {
    beforeEach(() => {
        mockAssets.current = { data: new Map([[TOKEN, USDC]]), isFetched: true }
        mockIsDecoding.current = true
    })

    it('Given decoding is switched off, when a decoded transfer is rendered, then nothing is listed and the change is incomplete', () => {
        mockViews.current = [TRANSFER, APPROVAL]
        mockIsDecoding.current = false

        const { result } = renderHook(() => useEthereumBatchBalanceChange())

        expect(result.current).toMatchObject({
            spend: [],
            receive: [],
            isComplete: false,
        })
    })

    it('Given a transfer of a token Pera has not verified, when rendered, then the row shows but the change is incomplete', () => {
        mockViews.current = [TRANSFER]
        mockAssets.current = {
            data: new Map([
                [
                    TOKEN,
                    {
                        ...USDC,
                        peraMetadata: { verificationTier: 'unverified' },
                    },
                ],
            ]),
            isFetched: true,
        }

        const { result } = renderHook(() => useEthereumBatchBalanceChange())

        expect(result.current.spend).toHaveLength(1)
        expect(result.current.isComplete).toBe(false)
    })

    afterEach(() => {
        mockViews.current = null
    })

    it('Given a token whose record is still being read, when rendered, then the change is loading', () => {
        mockViews.current = [TRANSFER]
        mockAssets.current = { data: new Map(), isFetched: false }

        const { result } = renderHook(() => useEthereumBatchBalanceChange())

        expect(result.current.isLoading).toBe(true)
    })

    it('Given a token the read could not find, when rendered, then the change stops loading, falls back to its id and is incomplete', () => {
        mockViews.current = [TRANSFER]
        mockAssets.current = { data: new Map(), isFetched: true }

        const { result } = renderHook(() => useEthereumBatchBalanceChange())

        expect(result.current.isLoading).toBe(false)
        expect(result.current.spend[0].asset.unitName).toBe(TOKEN)
        expect(result.current.isComplete).toBe(false)
    })

    it('Given a transfer and an approval, when rendered, then the transfer is spent in display units and nothing else moves', () => {
        mockViews.current = [TRANSFER, APPROVAL]

        const { result } = renderHook(() => useEthereumBatchBalanceChange())

        expect(result.current.isComplete).toBe(true)
        expect(result.current.receive).toEqual([])
        expect(result.current.spend).toEqual([
            expect.objectContaining({
                assetId: TOKEN,
                asset: USDC,
                direction: 'spend',
                amount: new Decimal('2.5'),
            }),
        ])
    })

    it('Given a transferFrom on a contract with no fungible record, when rendered, then only the native coin is priced', () => {
        const NFT = '0x3333333333333333333333333333333333333333'
        mockViews.current = [
            call({
                to: NFT,
                call: {
                    kind: 'transfer-from',
                    contract: NFT,
                    from: SIGNER,
                    to: OTHER,
                    value: new Decimal(7),
                },
            }),
        ]
        mockAssets.current = { data: new Map(), isFetched: true }

        renderHook(() => useEthereumBatchBalanceChange())

        expect(mockUseAssetPricesQuery).toHaveBeenLastCalledWith(
            SCOPE,
            [ETH.assetId],
            true,
            { fetchMissing: true },
        )
    })

    it('Given a transfer of a known token, when rendered, then the token is priced beside the native coin', () => {
        mockViews.current = [TRANSFER]

        renderHook(() => useEthereumBatchBalanceChange())

        expect(mockUseAssetPricesQuery).toHaveBeenLastCalledWith(
            SCOPE,
            [ETH.assetId, TOKEN],
            true,
            { fetchMissing: true },
        )
    })

    it('Given a call no decoder reads, when rendered, then the change is incomplete and names the requesting site', () => {
        mockViews.current = [
            TRANSFER,
            call({ to: ROUTER, value: new Decimal('1e18') }),
        ]

        const { result } = renderHook(() => useEthereumBatchBalanceChange())

        expect(result.current.isComplete).toBe(false)
        expect(result.current.requesterHost).toBe('app.example.org')
        expect(result.current.spend.map(item => item.assetId)).toEqual([
            TOKEN,
            'eth',
        ])
        expect(result.current.spend[1].amount).toEqual(new Decimal(1))
    })

    it('Given calls that could not be read, when rendered, then the change is incomplete with nothing listed', () => {
        const { result } = renderHook(() => useEthereumBatchBalanceChange())

        expect(result.current).toMatchObject({
            spend: [],
            receive: [],
            isComplete: false,
        })
    })
})
