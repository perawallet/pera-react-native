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

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { assetsChainAdapters } from '../../chain-adapter'
import { registerFakeAssetsAdapter } from '../../__tests__/fakeAssetsChain'
import { PeraAssetVerificationTier, type PeraAsset } from '../../models'
import { useIsAssetTrackable } from '../useIsAssetTrackable'

const mocks = vi.hoisted(() => ({
    useAssetMarketDataQuery: vi.fn(),
    useAssetPricesQuery: vi.fn(),
    useSingleAssetDetailsQuery: vi.fn(),
}))

vi.mock('../useAssetMarketDataQuery', () => ({
    useAssetMarketDataQuery: mocks.useAssetMarketDataQuery,
}))

vi.mock('../useAssetPricesQuery', () => ({
    useAssetPricesQuery: mocks.useAssetPricesQuery,
}))
vi.mock('../useSingleAssetDetailsQuery', () => ({
    useSingleAssetDetailsQuery: mocks.useSingleAssetDetailsQuery,
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const ASSET_ID = '1290751153'
const PRICE = new Decimal('0.0042')

const ASSET: PeraAsset = {
    assetId: ASSET_ID,
    decimals: 6,
    creator: { address: '' },
    totalSupply: new Decimal(0),
    peraMetadata: {
        isDeleted: false,
        verificationTier: PeraAssetVerificationTier.verified,
    },
}

const priced = (usdPrice: Decimal) =>
    new Map([[ASSET_ID, { assetId: ASSET_ID, usdPrice }]])

describe('useIsAssetTrackable', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.useSingleAssetDetailsQuery.mockReturnValue({
            data: ASSET,
            isPending: false,
        })
        mocks.useAssetMarketDataQuery.mockReturnValue({
            hasNoMarketData: false,
            isPending: false,
        })
        mocks.useAssetPricesQuery.mockReturnValue({
            data: priced(PRICE),
            isPending: false,
        })
    })

    afterEach(() => {
        assetsChainAdapters.reset()
    })

    it("answers with the chain's rule, given the asset and its USD price", () => {
        const rule = vi.fn(() => false)
        registerFakeAssetsAdapter({ isAssetTrackable: rule })

        const { result } = renderHook(() =>
            useIsAssetTrackable(SCOPE, ASSET_ID),
        )

        expect(result.current).toBe(false)
        expect(rule).toHaveBeenCalledWith(ASSET, PRICE)
        expect(mocks.useSingleAssetDetailsQuery).toHaveBeenCalledWith(
            ASSET_ID,
            SCOPE,
        )
    })

    it('reads the price once the price source has been asked about the asset', () => {
        registerFakeAssetsAdapter({ isAssetTrackable: () => true })

        renderHook(() => useIsAssetTrackable(SCOPE, ASSET_ID))

        expect(mocks.useAssetMarketDataQuery).toHaveBeenCalledWith(
            SCOPE,
            ASSET_ID,
        )
        expect(mocks.useAssetPricesQuery).toHaveBeenCalledWith(
            SCOPE,
            [ASSET_ID],
            true,
            { fetchMissing: true },
        )
    })

    it('holds the price read while the price source is being asked', () => {
        const rule = vi.fn(() => true)
        registerFakeAssetsAdapter({ isAssetTrackable: rule })
        mocks.useAssetMarketDataQuery.mockReturnValue({
            hasNoMarketData: false,
            isPending: true,
        })

        const { result } = renderHook(() =>
            useIsAssetTrackable(SCOPE, ASSET_ID),
        )

        expect(result.current).toBeUndefined()
        expect(rule).not.toHaveBeenCalled()
        expect(mocks.useAssetPricesQuery).toHaveBeenCalledWith(
            SCOPE,
            [ASSET_ID],
            false,
            { fetchMissing: true },
        )
    })

    it('passes a null price for a recorded miss, even with an older price stored', () => {
        const rule = vi.fn(() => false)
        registerFakeAssetsAdapter({ isAssetTrackable: rule })
        mocks.useAssetMarketDataQuery.mockReturnValue({
            hasNoMarketData: true,
            isPending: false,
        })

        renderHook(() => useIsAssetTrackable(SCOPE, ASSET_ID))

        expect(rule).toHaveBeenCalledWith(ASSET, null)
    })

    it('passes a null price when the asset has none', () => {
        const rule = vi.fn(() => false)
        registerFakeAssetsAdapter({ isAssetTrackable: rule })
        mocks.useAssetPricesQuery.mockReturnValue({
            data: new Map(),
            isPending: false,
        })

        renderHook(() => useIsAssetTrackable(SCOPE, ASSET_ID))

        expect(rule).toHaveBeenCalledWith(ASSET, null)
    })

    it.each([
        ['the asset', 'useSingleAssetDetailsQuery'],
        ['the price', 'useAssetPricesQuery'],
    ] as const)('is undefined while %s loads', (_, hook) => {
        const rule = vi.fn(() => true)
        registerFakeAssetsAdapter({ isAssetTrackable: rule })
        mocks[hook].mockReturnValue({ data: undefined, isPending: true })

        const { result } = renderHook(() =>
            useIsAssetTrackable(SCOPE, ASSET_ID),
        )

        expect(result.current).toBeUndefined()
        expect(rule).not.toHaveBeenCalled()
    })

    it('is false when the asset could not be loaded', () => {
        registerFakeAssetsAdapter({ isAssetTrackable: () => true })
        mocks.useSingleAssetDetailsQuery.mockReturnValue({
            data: undefined,
            isPending: false,
        })

        const { result } = renderHook(() =>
            useIsAssetTrackable(SCOPE, ASSET_ID),
        )

        expect(result.current).toBe(false)
    })

    it('is true without asking for a price on a chain that sets no rule', () => {
        registerFakeAssetsAdapter()
        mocks.useSingleAssetDetailsQuery.mockReturnValue({
            data: undefined,
            isPending: true,
        })

        const { result } = renderHook(() =>
            useIsAssetTrackable(SCOPE, ASSET_ID),
        )

        expect(result.current).toBe(true)
        expect(mocks.useAssetPricesQuery).toHaveBeenCalledWith(
            SCOPE,
            [ASSET_ID],
            false,
            { fetchMissing: true },
        )
    })

    it("is true on a chain whose assets adapter isn't registered", () => {
        assetsChainAdapters.reset()

        const { result } = renderHook(() =>
            useIsAssetTrackable(SCOPE, ASSET_ID),
        )

        expect(result.current).toBe(true)
    })
})
