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

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { store, discoverChains } = vi.hoisted(() => ({
    store: { ids: ['first', 'second'] },
    discoverChains: vi.fn(async (_accountId: string) => []),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: {
        getState: () => ({
            accounts: store.ids.map(id => ({ id })),
            discoverChains,
        }),
    },
}))

import { discoverOwedChains, oweChainDiscovery } from '../discoverOwedChains'

const never = () => false
const discovered = () => discoverChains.mock.calls.map(([id]) => id)

describe('discoverOwedChains', () => {
    beforeEach(async () => {
        store.ids = ['first', 'second']
        await discoverOwedChains(never)
        discoverChains.mockClear()
        oweChainDiscovery('first')
        oweChainDiscovery('second')
    })

    it('looks once for each account', async () => {
        await discoverOwedChains(never)
        await discoverOwedChains(never)

        expect(discovered()).toEqual(['first', 'second'])
    })

    it('keeps what a stop left for the next run', async () => {
        const isStopped = vi.fn(() => true).mockReturnValueOnce(false)
        isStopped.mockReturnValueOnce(false)
        await discoverOwedChains(isStopped)
        expect(discovered()).toEqual(['first'])

        discoverChains.mockClear()
        await discoverOwedChains(never)

        expect(discovered()).toEqual(['second'])
    })

    it('looks again for the account whose search a stop landed in', async () => {
        await discoverOwedChains(vi.fn(() => true).mockReturnValueOnce(false))
        expect(discovered()).toEqual(['first'])

        await discoverOwedChains(never)

        expect(discovered()).toEqual(['first', 'first', 'second'])
    })

    it('forgets an account the wallet no longer holds', async () => {
        store.ids = ['second']

        await discoverOwedChains(never)

        expect(discovered()).toEqual(['second'])
    })
})
