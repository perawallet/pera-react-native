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

import { Decimal } from 'decimal.js'
import { beforeEach, describe, expect, test, vi, type Mock } from 'vitest'
import { queryClient } from '@perawallet/wallet-core-shared'
import { fetchSwapHistory } from '../history'
import { createSwapOrder, fetchSwapOrder, reportSwapOrder } from '../orders'
import { fetchSwapPairs } from '../pairs'
import { createSwapQuotes } from '../quotes'
import { routerRequest } from '../router-request'
import { SCOPE_A } from './routerFixtures'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    queryClient: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-app-integrity', () => ({
    buildIntegrityHeadersWhenReady: vi.fn(async () => ({})),
}))

const ASSET_A = { ...SCOPE_A, assetId: 'native' }
const ASSET_B = { ...SCOPE_A, assetId: '31566704' }

const sentCodes = async (): Promise<readonly string[]> => {
    ;(queryClient as Mock).mockResolvedValue({ data: {} })
    await routerRequest({ scope: SCOPE_A, method: 'GET', path: 'pairs/' })
    return (queryClient as Mock).mock.calls[0][0].expectedErrorCodes
}

describe('routerRequest', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test.each([
        'amount_too_low',
        'amount_too_high',
        'invalid_amount',
        'pair_not_supported',
        'pair_restricted_in_country',
        'quote_not_found',
        'quote_already_used',
        'order_rejected',
        'insufficient_balance',
        'device_not_found',
        'account_not_on_device',
    ])('treats %s as an expected refusal', async code => {
        expect(await sentCodes()).toContain(code)
    })

    test.each([
        'invalid_account',
        'account_chain_mismatch',
        'invalid_asset_id',
        'invalid_cursor',
    ])('keeps %s reportable', async code => {
        expect(await sentCodes()).not.toContain(code)
    })

    test('asks for the device secret on history alone', async () => {
        ;(queryClient as Mock).mockRejectedValue(new Error('stop'))

        await Promise.allSettled([
            createSwapQuotes({
                sourceAsset: ASSET_A,
                destinationAsset: ASSET_B,
                sourceAmount: new Decimal(1),
                sourceAddress: 'A',
                destinationAddress: 'B',
                slippage: null,
            }),
            createSwapOrder('quote-1', SCOPE_A),
            fetchSwapOrder('order-1', SCOPE_A),
            reportSwapOrder('order-1', { status: 'cancelled' }, SCOPE_A),
            fetchSwapPairs({ anchor: ASSET_A, direction: 'source' }),
            fetchSwapHistory({ deviceId: 'dev-1', accounts: [] }, SCOPE_A),
        ])

        const requests = (queryClient as Mock).mock.calls.map(([sent]) => sent)
        expect(requests).toHaveLength(6)
        expect(
            requests
                .filter(sent => 'deviceSecret' in sent)
                .map(({ url, deviceSecret }) => [url, deviceSecret]),
        ).toEqual([['/api/v4/swap/history/', 'ifReadable']])
    })
})
