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

import { describe, expect, it } from 'vitest'
import { normalizeListedAddresses } from '../addresses'

const ALGORAND = 'Q4UBDMH5IVEBJTQ6NBTS5A7LKUPJDGMIIIYMWCTAT2Y5K2FTPYXUC7QRAE'
const EVM = '0x09750ad360fdb7A2ee23669C4503c974D86D8694'
const SOLANA = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdMVM9zYtAWWM'
const LEGACY_BITCOIN = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'

// No codec is registered anywhere in this file, as under update-bundled-lists.
describe('normalizeListedAddresses', () => {
    it('folds and dedupes EVM and Algorand addresses, whatever their letter case', () => {
        expect(
            normalizeListedAddresses([
                EVM,
                EVM.toUpperCase(),
                ` ${ALGORAND} `,
                ALGORAND.toLowerCase(),
            ]),
        ).toEqual([EVM.toLowerCase(), ALGORAND.toLowerCase()])
    })

    it('keeps Solana and legacy Bitcoin addresses exactly as published', () => {
        expect(normalizeListedAddresses([SOLANA, LEGACY_BITCOIN])).toEqual([
            SOLANA,
            LEGACY_BITCOIN,
        ])
    })

    it('keeps both of two base58 entries differing only in case', () => {
        const lower = SOLANA.toLowerCase()

        expect(normalizeListedAddresses([SOLANA, lower])).toEqual([
            SOLANA,
            lower,
        ])
    })

    it('drops anything no chain could sign for', () => {
        expect(
            normalizeListedAddresses(['0x1234', 'phish.example', 'abc', '']),
        ).toEqual([])
    })
})
