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

import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    addressCodecs,
    type AddressCodec,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { matchAccount } from '../matchAccount'

const CHAINS = [
    { id: 'algorand' },
    { id: 'ethereum' },
    { id: 'base' },
    { id: 'bsc' },
    { id: 'arbitrum' },
    { id: 'avalanche' },
    { id: 'polygon' },
] as const

// Stand-ins for the chain packages' codecs: EVM and Algorand read any letter
// case as one address, base58 does not.
const codecOf = (
    chainId: string,
    shape: RegExp,
    normalize: (address: string) => string,
) =>
    ({
        chainId: chainId as ChainId,
        isValid: (address: string) => shape.test(address),
        normalize: (address: string) =>
            shape.test(address) ? normalize(address) : address,
    }) as AddressCodec

const registerCodecs = () => {
    addressCodecs.register(
        codecOf('algorand', /^[a-z2-7]{58}$/i, address =>
            address.toUpperCase(),
        ),
    )
    for (const chainId of ['ethereum', 'base']) {
        addressCodecs.register(
            codecOf(chainId, /^0x[0-9a-f]+$/i, address =>
                address.toLowerCase(),
            ),
        )
    }
    addressCodecs.register(
        codecOf('fake-base58', /^[1-9A-HJ-NP-Za-km-z]{26,44}$/, a => a),
    )
}

const BASE58_ID = 'fake-base58' as ChainId
const BASE58 = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdMVM9zYtAWWM'

const ETH = CHAINS[1]
const BASE = CHAINS[2]

const makeAccount = (
    chains: WalletAccount['chains'],
    name?: string,
): WalletAccount => ({
    id: 'acc',
    name,
    custody: { kind: 'local', seed: null },
    chains,
})

const TWO_CHAIN = makeAccount(
    {
        algorand: {
            address: `G5EAWABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDE${'A'.repeat(11)}2WVGE`,
        },
        ethereum: { address: '0xC3D7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa5300' },
    },
    'ETH',
)

describe('matchAccount', () => {
    beforeAll(registerCodecs)
    afterAll(() => addressCodecs.reset())

    test('an EVM address match picks that chain', () => {
        expect(matchAccount(TWO_CHAIN, '0xc3', CHAINS)).toEqual({
            account: TWO_CHAIN,
            chainId: 'ethereum',
        })
    })

    test('an Algorand address match picks the Algorand chain', () => {
        expect(matchAccount(TWO_CHAIN, 'g5eaw', CHAINS)?.chainId).toBe(
            'algorand',
        )
    })

    test.each([
        ['EVM', 'C3D7AAAA', 'ethereum'],
        ['Algorand', 'G5EAWABC', 'algorand'],
        ['Algorand, typed in lowercase', 'wvge', 'algorand'],
    ])('an %s fragment matches in any letter case', (_name, query, chainId) => {
        expect(matchAccount(TWO_CHAIN, query, CHAINS)?.chainId).toBe(chainId)
    })

    test('a base58 address matches only in its own case', () => {
        const account = makeAccount({ [BASE58_ID]: { address: BASE58 } })
        const chains = [{ id: BASE58_ID }]

        expect(matchAccount(account, 'WzDXwB', chains)?.chainId).toBe(BASE58_ID)
        expect(matchAccount(account, 'wzdxwb', chains)).toBeUndefined()
    })

    test('a name matches in any letter case', () => {
        expect(matchAccount(TWO_CHAIN, 'Eth', CHAINS)?.account).toBe(TWO_CHAIN)
    })

    test('a network name matches no account', () => {
        expect(matchAccount(makeAccount(TWO_CHAIN.chains), 'eth', CHAINS)).toBe(
            undefined,
        )
        expect(
            matchAccount(makeAccount(TWO_CHAIN.chains), 'ethereum', CHAINS),
        ).toBeUndefined()
    })

    test('a name-only match carries no chain', () => {
        expect(matchAccount(TWO_CHAIN, 'etz', CHAINS)).toBeUndefined()
        const named = makeAccount({ algorand: { address: 'ALGO' } }, 'Savings')

        expect(matchAccount(named, 'sav', CHAINS)).toEqual({
            account: named,
            chainId: undefined,
        })
    })

    test('a filter turns a name match into that chain', () => {
        const named = makeAccount(
            {
                algorand: { address: 'ALGO' },
                ethereum: { address: '0xAAAA' },
            },
            'Savings',
        )

        expect(matchAccount(named, 'sav', CHAINS, 'ethereum')).toEqual({
            account: named,
            chainId: 'ethereum',
        })
    })

    test('a filter leaves out an account that is not on that chain', () => {
        const named = makeAccount({ algorand: { address: 'ALGO' } }, 'Savings')

        expect(matchAccount(named, 'sav', CHAINS, 'ethereum')).toBeUndefined()
    })

    test('a filter ignores a match on another chain', () => {
        expect(matchAccount(TWO_CHAIN, 'g5eaw', CHAINS, 'ethereum')).toBe(
            undefined,
        )
        expect(matchAccount(TWO_CHAIN, 'base', CHAINS, 'ethereum')).toBe(
            undefined,
        )
    })

    test('a filter on a chain the account is on keeps an address match on it', () => {
        const onBase = makeAccount({ base: { address: '0xBA5E' } })

        expect(matchAccount(onBase, '0xba', [ETH, BASE], 'base')?.chainId).toBe(
            'base',
        )
    })
})
