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
import { normalizeListedAddresses } from '../addresses'
import { toListedAddressKey } from '../listedAddressKey'

const ALGORAND = 'Q4UBDMH5IVEBJTQ6NBTS5A7LKUPJDGMIIIYMWCTAT2Y5K2FTPYXUC7QRAE'
const EVM = '0x09750ad360fdb7A2ee23669C4503c974D86D8694'
const SOLANA = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdMVM9zYtAWWM'

// Stand-ins for the chain packages' codecs: each reads any letter case as one
// address and spells it one way, not the lowercase way.
const evmCodec = {
    chainId: 'fake-evm' as ChainId,
    isValid: (address: string) => /^0x[0-9a-fA-F]{40}$/.test(address),
    normalize: (address: string) =>
        /^0x[0-9a-f]{40}$/i.test(address)
            ? `0x${address.slice(2).toUpperCase()}`
            : address,
} as AddressCodec

const algorandCodec = {
    chainId: 'fake-algorand' as ChainId,
    isValid: (address: string) => /^[A-Z2-7]{58}$/.test(address),
    normalize: (address: string) =>
        /^[a-z2-7]{58}$/i.test(address) ? address.toUpperCase() : address,
} as AddressCodec

describe.each([
    ['no codec registered', []],
    ['codecs registered', [algorandCodec, evmCodec]],
])('toListedAddressKey with %s', (_label, codecs) => {
    beforeEach(() => codecs.forEach(codec => addressCodecs.register(codec)))
    afterEach(() => addressCodecs.reset())

    it.each([
        ['a checksummed EVM', EVM, EVM.toLowerCase()],
        ['an uppercase 0X EVM', EVM.toUpperCase(), EVM.toLowerCase()],
        ['a padded Algorand', ` ${ALGORAND} `, ALGORAND.toLowerCase()],
        ['a base58', SOLANA, SOLANA],
        ['a lowercase base58', SOLANA.toLowerCase(), SOLANA.toLowerCase()],
    ])('keys %s address as the list stores it', (_name, address, key) => {
        expect(toListedAddressKey(address)).toBe(key)
        expect(normalizeListedAddresses([address])).toEqual([key])
    })
})
