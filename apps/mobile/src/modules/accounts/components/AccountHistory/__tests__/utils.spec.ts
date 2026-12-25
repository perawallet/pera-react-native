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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TransactionFilter } from '../../TransactionsFilterContent'
import { emptyHistoryCopy, getFilterTimes } from '../utils'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<object>()),
}))
vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<object>()),
    chainDisplayNameOf: (chainId: string) =>
        chainId === 'ethereum' ? 'Ethereum' : undefined,
}))

describe('getFilterTimes', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    describe.each([
        ['just after midnight', [0, 30]],
        ['just before midnight', [23, 30]],
    ])('on 3 March %s', (_name, [hour, minute]) => {
        beforeEach(() => {
            vi.setSystemTime(new Date(2026, 2, 3, hour, minute))
        })

        it.each([
            [TransactionFilter.AllTime, {}],
            [TransactionFilter.Today, { afterTime: '2026-03-03' }],
            [
                TransactionFilter.Yesterday,
                { afterTime: '2026-03-02', beforeTime: '2026-03-02' },
            ],
            [
                TransactionFilter.LastWeek,
                { afterTime: '2026-02-25', beforeTime: '2026-03-03' },
            ],
            [
                TransactionFilter.LastMonth,
                { afterTime: '2026-02-01', beforeTime: '2026-02-28' },
            ],
        ])('names the days on the device calendar for %s', (filter, range) => {
            expect(getFilterTimes(filter)).toEqual(range)
        })

        it('keeps the picked days of a custom range', () => {
            expect(
                getFilterTimes(TransactionFilter.CustomRange, {
                    from: new Date(2026, 0, 5, hour, minute),
                    to: new Date(2026, 0, 9, hour, minute),
                }),
            ).toEqual({ afterTime: '2026-01-05', beforeTime: '2026-01-09' })
        })
    })
})

describe('emptyHistoryCopy', () => {
    it('says the filter matched nothing before anything else', () => {
        expect(
            emptyHistoryCopy({ isFiltered: true, networkChainId: 'ethereum' }),
        ).toEqual({
            titleKey: 'asset_details.transaction_list.empty_filtered_title',
            bodyKey: 'asset_details.transaction_list.empty_filtered_body',
        })
    })

    it('gives the plain empty message on All', () => {
        expect(
            emptyHistoryCopy({ isFiltered: false, networkChainId: null }),
        ).toEqual({
            titleKey: 'asset_details.transaction_list.empty_title',
            bodyKey: 'asset_details.transaction_list.empty_body',
        })
    })

    it('names the network the history is narrowed to', () => {
        expect(
            emptyHistoryCopy({ isFiltered: false, networkChainId: 'ethereum' }),
        ).toEqual({
            titleKey: 'asset_details.transaction_list.empty_title',
            bodyKey: 'asset_details.transaction_list.empty_on_network_body',
            params: { network: 'Ethereum' },
        })
    })
})
