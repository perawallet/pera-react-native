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
import { FIXTURE_CHAIN_ID } from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureDeviceAdapter } from '@perawallet/wallet-core-chain-fixture/device'
import { buildDeviceAccountRegistrations } from '../buildDeviceAccountRegistrations'
import { deviceChainAdapters } from '../chain-adapter'

// `CHAIN_IDS` is closed over the shipped chains, so the fixture joins it here.
vi.mock('@perawallet/wallet-core-chain-contract', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-chain-contract')
        >()
    return { ...actual, CHAIN_IDS: [...actual.CHAIN_IDS, 'fixturehex'] }
})

const address = `fx${'a'.repeat(40)}`

describe('device registrations for a chain of another family', () => {
    beforeEach(() => {
        deviceChainAdapters.reset()
        deviceChainAdapters.register(fixtureDeviceAdapter)
    })

    it('registers the address an account holds on the chain', () => {
        const account = { chains: { [FIXTURE_CHAIN_ID]: { address } } }

        expect(buildDeviceAccountRegistrations([account], [])).toEqual([
            {
                chainId: FIXTURE_CHAIN_ID,
                address,
                accountType: 'fixturehex',
                rank: 1,
                receiveNotifications: true,
            },
        ])
    })

    it('mutes the registration when the account is muted on any chain', () => {
        const account = {
            chains: {
                [FIXTURE_CHAIN_ID]: { address },
                algorand: { address: 'ALGO' },
            },
        }

        const [registration] = buildDeviceAccountRegistrations(
            [account],
            ['ALGO'],
        )

        expect(registration.receiveNotifications).toBe(false)
    })

    it('registers nothing for an account with no address on the chain', () => {
        const account = { chains: { algorand: { address: 'ALGO' } } }

        expect(buildDeviceAccountRegistrations([account], [])).toEqual([])
    })
})
