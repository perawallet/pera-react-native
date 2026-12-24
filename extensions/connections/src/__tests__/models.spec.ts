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

import {
    addressCodecs,
    type AddressCodec,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { accountGrantedAt, isConnection, withAccountsGranted } from '../models'

const caseBlindCodec = {
    chainId: 'fake-hex' as ChainId,
    isValid: (address: string) => /^0x[0-9a-f]{40}$/i.test(address),
    normalize: (address: string) =>
        /^0x[0-9a-f]{40}$/i.test(address)
            ? `0x${address.slice(2).toUpperCase()}`
            : address,
} as AddressCodec

const base58Codec = {
    chainId: 'fake-base58' as ChainId,
    isValid: (address: string) => /^[1-9A-HJ-NP-Za-km-z]{26,44}$/.test(address),
    normalize: (address: string) => address,
} as AddressCodec

describe('accountGrantedAt', () => {
    beforeEach(() => {
        addressCodecs.register(caseBlindCodec)
        addressCodecs.register(base58Codec)
    })
    afterEach(() => addressCodecs.reset())

    it('reads an existing lowercase stamp for the canonical spelling', () => {
        const canonical = `0x${'AB'.repeat(20)}`

        expect(
            accountGrantedAt(
                {
                    accountsGrantedAt: { [canonical.toLowerCase()]: 7 },
                    createdAt: 1,
                },
                canonical,
            ),
        ).toBe(7)
    })

    it('keeps separate grant times for two base58 addresses differing in case', () => {
        const address = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdMVM9zYtAWWM'
        const variant = address.toLowerCase()

        const accountsGrantedAt = withAccountsGranted(
            withAccountsGranted(undefined, [address], 5),
            [variant],
            9,
        )

        const connection = { accountsGrantedAt, createdAt: 1 }
        expect(accountGrantedAt(connection, address)).toBe(5)
        expect(accountGrantedAt(connection, variant)).toBe(9)
    })
})

describe('isConnection', () => {
    const valid = {
        id: 'client-1',
        kind: 'walletconnect-v1',
        name: 'Tinyman',
        peer: { name: 'Tinyman' },
        accounts: ['AAAA'],
        status: 'active',
        createdAt: 1,
        lastActiveAt: 2,
    }

    it('accepts a well-formed record', () => {
        expect(isConnection(valid)).toBe(true)
    })

    it('rejects a record missing its kind', () => {
        const { kind, ...withoutKind } = valid
        expect(isConnection(withoutKind)).toBe(false)
    })

    it('rejects a record whose accounts are not strings', () => {
        expect(isConnection({ ...valid, accounts: [1] })).toBe(false)
    })

    it('rejects null and primitives', () => {
        expect(isConnection(null)).toBe(false)
        expect(isConnection('connection')).toBe(false)
    })
})
