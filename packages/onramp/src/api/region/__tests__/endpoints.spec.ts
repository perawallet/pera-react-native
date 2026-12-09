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

import { describe, expect, it, vi, type Mock } from 'vitest'
import { PeraNetworkError, queryClient } from '@perawallet/wallet-core-shared'

import { getRampRegion, isRampRegionRefusal } from '../endpoints'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    queryClient: vi.fn(),
}))

describe('getRampRegion', () => {
    it('lets the request layer log the region refusal at info', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: { country_code: 'US', country_name: 'United States' },
        })

        await getRampRegion({ chainId: 'algorand', networkId: 'mainnet' })

        expect(queryClient).toHaveBeenCalledWith(
            expect.objectContaining({ isExpectedFailure: isRampRegionRefusal }),
        )
    })
})

describe('isRampRegionRefusal', () => {
    it('treats a 403 from the region endpoint as a refusal', () => {
        expect(
            isRampRegionRefusal(
                new PeraNetworkError('client', { status: 403 }),
            ),
        ).toBe(true)
    })

    // The request layer checks before the error is normalized.
    it('treats a raw 403 HTTP error as a refusal', () => {
        expect(
            isRampRegionRefusal(
                Object.assign(new Error('Forbidden'), {
                    response: { status: 403 },
                }),
            ),
        ).toBe(true)
    })

    it('does not treat another client error as a refusal', () => {
        expect(
            isRampRegionRefusal(
                new PeraNetworkError('client', { status: 404 }),
            ),
        ).toBe(false)
    })

    it('does not treat an error without a status as a refusal', () => {
        expect(isRampRegionRefusal(new Error('403'))).toBe(false)
    })
})
