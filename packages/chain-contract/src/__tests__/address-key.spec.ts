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

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
    addressCodecs,
    addressKeyOf,
    addressMatchIndex,
    type AddressCodec,
} from '../contracts/address-codec'
import type { ChainId } from '../models/identity'
import { FIXTURE_CHAIN_ID, fixtureCodec } from './fixture-chain'

const BASE58_CHAIN_ID = 'fixture58' as ChainId
const BASE58_SHAPE = /^[1-9A-HJ-NP-Za-km-z]{26,44}$/
const base58Codec = {
    chainId: BASE58_CHAIN_ID,
    isValid: (address: string) => BASE58_SHAPE.test(address),
    normalize: (address: string) => address,
} as AddressCodec

// The `0` keeps it out of the base58 shape.
const UPPER_SHAPE = /^0u[0-9a-f]{40}$/i
const upperCanonicalCodec = {
    chainId: 'fixtureUpper' as ChainId,
    isValid: (address: string) => UPPER_SHAPE.test(address),
    normalize: (address: string) =>
        UPPER_SHAPE.test(address) ? address.toUpperCase() : address,
} as AddressCodec

const BLIND = `fx${'ab'.repeat(20)}`
const BASE58 = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdMVM9zYtAWWM'

beforeEach(() => {
    addressCodecs.register(fixtureCodec)
    addressCodecs.register(base58Codec)
    addressCodecs.register(upperCanonicalCodec)
})
afterEach(() => addressCodecs.reset())

describe('addressKeyOf', () => {
    it('gives every letter case of a case-blind address one lowercase key', () => {
        expect(addressKeyOf(BLIND)).toBe(BLIND)
        expect(addressKeyOf(BLIND.toUpperCase())).toBe(BLIND)
    })

    it('lowercases a case-blind key even when the canonical spelling is uppercase', () => {
        const address = `0u${'aB'.repeat(20)}`

        expect(addressKeyOf(address)).toBe(address.toLowerCase())
    })

    it('keeps two base58 addresses differing only in case apart', () => {
        const lower = BASE58.toLowerCase()

        expect(addressKeyOf(BASE58)).toBe(BASE58)
        expect(addressKeyOf(lower)).toBe(lower)
    })

    it('keys an address no codec accepts as given', () => {
        expect(addressKeyOf('Not-An-Address')).toBe('Not-An-Address')
    })

    it('keys an address as given when no codec is registered', () => {
        addressCodecs.reset()

        expect(addressKeyOf(BLIND.toUpperCase())).toBe(BLIND.toUpperCase())
    })

    it.each([BLIND.toUpperCase(), BASE58, 'Not-An-Address'])(
        'gives the same key when applied to its own key for %s',
        address => {
            const key = addressKeyOf(address)

            expect(addressKeyOf(key)).toBe(key)
        },
    )
})

describe('addressMatchIndex', () => {
    it('ignores case where the codec reads it as noise', () => {
        expect(addressMatchIndex(FIXTURE_CHAIN_ID, BLIND, 'BABA')).toBe(3)
    })

    it('matches a base58 fragment only in its own case', () => {
        expect(addressMatchIndex(BASE58_CHAIN_ID, BASE58, 'WzDX')).toBe(1)
        expect(addressMatchIndex(BASE58_CHAIN_ID, BASE58, 'wzdx')).toBe(-1)
    })

    it('matches exactly on a chain with no codec', () => {
        addressCodecs.reset()

        expect(addressMatchIndex(FIXTURE_CHAIN_ID, BLIND, 'abab')).toBe(2)
        expect(addressMatchIndex(FIXTURE_CHAIN_ID, BLIND, 'ABAB')).toBe(-1)
    })
})
