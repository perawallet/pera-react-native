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
import { unionTokenSets, withAssetIds } from '../tokenSets'

const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const TWIN = MINT.toLowerCase()
const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

describe('unionTokenSets', () => {
    it('returns the first map itself when the second adds nothing', () => {
        const held = { 'ethereum/mainnet': { '0xa': ['0x1', '0x2'] } }

        expect(
            unionTokenSets(held, { 'ethereum/mainnet': { '0xa': ['0x2'] } }),
        ).toBe(held)
    })

    it('unites the ids of one address sorted and without repeats', () => {
        expect(
            unionTokenSets(
                { 'ethereum/mainnet': { '0xa': ['0x3', '0x1'] } },
                { 'ethereum/mainnet': { '0xa': ['0x2', '0x1'] } },
            ),
        ).toEqual({ 'ethereum/mainnet': { '0xa': ['0x1', '0x2', '0x3'] } })
    })

    it('carries over a scope and an address only the second map has', () => {
        expect(
            unionTokenSets(
                { 'ethereum/mainnet': { '0xa': ['0x1'] } },
                {
                    'ethereum/mainnet': { '0xb': ['0x2'] },
                    'unknown/net': { '0xa': ['0x3'] },
                },
            ),
        ).toEqual({
            'ethereum/mainnet': { '0xa': ['0x1'], '0xb': ['0x2'] },
            'unknown/net': { '0xa': ['0x3'] },
        })
    })

    it('adds no entry for an empty list', () => {
        const held = {}

        expect(
            unionTokenSets(held, { 'ethereum/mainnet': { '0xa': [] } }),
        ).toBe(held)
    })
})

describe('base58 ids that differ only in case', () => {
    const both = { 'algorand/mainnet': { A: [MINT, TWIN] } }

    it('stay two entries when two sets are united', () => {
        expect(
            unionTokenSets(
                { 'algorand/mainnet': { A: [MINT] } },
                { 'algorand/mainnet': { A: [TWIN] } },
            ),
        ).toEqual(both)
    })

    it('are added and removed one at a time', () => {
        const held = withAssetIds(
            { 'algorand/mainnet': { A: [MINT] } },
            { address: 'A', scope: SCOPE, assetIds: [TWIN], isIncluded: true },
        )

        expect(held).toEqual(both)
        expect(
            withAssetIds(held, {
                address: 'A',
                scope: SCOPE,
                assetIds: [MINT],
                isIncluded: false,
            }),
        ).toEqual({ 'algorand/mainnet': { A: [TWIN] } })
    })
})
