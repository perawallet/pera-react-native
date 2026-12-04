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

import { describe, expect, it, vi } from 'vitest'

// Upper-case is the canonical form, compared case-insensitively, like a base32 codec.
const codec = {
    isValid: vi.fn((address: string) => /^[A-Z0-9]{6}$/i.test(address)),
    normalize: vi.fn((address: string) => address.toUpperCase()),
    areEqual: vi.fn(
        (a: string, b: string) => a.toUpperCase() === b.toUpperCase(),
    ),
}

vi.mock('@perawallet/wallet-core-chain-contract', () => ({
    addressCodecs: {
        has: (chainId: string) => chainId === 'algorand',
        get: () => codec,
    },
}))

import { validateRecipient } from '../validateRecipient'

const OWN = 'OWN111'

describe('validateRecipient', () => {
    it('trims surrounding whitespace and returns the canonical address', () => {
        expect(validateRecipient('algorand', '  \nabc123\t ', OWN)).toEqual({
            address: 'ABC123',
        })
        expect(codec.isValid).toHaveBeenCalledWith('abc123')
    })

    it('rejects what the codec does not accept', () => {
        expect(validateRecipient('algorand', 'not an address', OWN)).toEqual({
            error: 'invalid',
        })
    })

    it('rejects an empty input', () => {
        expect(validateRecipient('algorand', '   ', OWN)).toEqual({
            error: 'invalid',
        })
    })

    it('rejects a chain without an address codec', () => {
        expect(validateRecipient('ethereum', 'ABC123', OWN)).toEqual({
            error: 'invalid',
        })
    })

    it('rejects the sender’s own address in any case', () => {
        expect(validateRecipient('algorand', ' own111 ', OWN)).toEqual({
            error: 'self',
        })
    })
})
