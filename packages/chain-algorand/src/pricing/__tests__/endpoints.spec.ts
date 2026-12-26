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

import { describe, test, expect, vi, beforeEach } from 'vitest'

const queryClientMock = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return {
        ...actual,
        queryClient: queryClientMock,
    }
})

import { ALGORAND_CHAIN_ID } from '../../chain-id'
import { fetchAssetPrices } from '../endpoints'

describe('pricing endpoints', () => {
    beforeEach(() => {
        queryClientMock.mockReset()
    })

    test('fetchAssetPrices hits /api/v3/asset-prices with comma-joined asset_ids', async () => {
        queryClientMock.mockResolvedValue({
            data: [
                { asset_id: '123', price: '1.5', currency: 'USD' },
                { asset_id: '456', price: null, currency: 'USD' },
            ],
        })

        const result = await fetchAssetPrices(['123', '456'], 'mainnet')

        expect(queryClientMock).toHaveBeenCalledWith(
            expect.objectContaining({
                url: '/api/v3/asset-prices',
                params: { asset_ids: '123,456' },
                scope: {
                    chainId: ALGORAND_CHAIN_ID,
                    networkId: 'mainnet',
                } as const,
            }),
        )
        expect(queryClientMock.mock.lastCall?.[0]).not.toHaveProperty(
            'deviceSecret',
        )
        expect(result).toEqual([
            {
                asset_id: '123',
                price: '1.5',
                currency: 'USD',
                last_24_hours_usd_price_change_percentage: null,
            },
            {
                asset_id: '456',
                price: null,
                currency: 'USD',
                last_24_hours_usd_price_change_percentage: null,
            },
        ])
    })

    test('fetchAssetPrices reads a 24h move as a number or string and drops an unreadable one', async () => {
        queryClientMock.mockResolvedValue({
            data: [
                {
                    asset_id: '1',
                    price: '1',
                    currency: 'USD',
                    last_24_hours_usd_price_change_percentage: 3.18,
                },
                {
                    asset_id: '2',
                    price: '1',
                    currency: 'USD',
                    last_24_hours_usd_price_change_percentage: '-0.5',
                },
                {
                    asset_id: '3',
                    price: '1',
                    currency: 'USD',
                    last_24_hours_usd_price_change_percentage: 'abc',
                },
            ],
        })

        const result = await fetchAssetPrices(['1', '2', '3'], 'mainnet')

        expect(
            result.map(row => row.last_24_hours_usd_price_change_percentage),
        ).toEqual([3.18, '-0.5', null])
    })

    test('fetchAssetPrices throws when response fails schema validation', async () => {
        queryClientMock.mockResolvedValue({ data: { bad: 'shape' } })

        await expect(fetchAssetPrices(['123'], 'mainnet')).rejects.toThrow()
    })
})
