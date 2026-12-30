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

import { beforeEach, describe, expect, it } from 'vitest'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { nameServiceChainAdapters } from '@perawallet/wallet-core-names'
import { matchesTypedName } from '../matchesTypedName'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const resolution = {
    isNameResolved: true,
    resolvedName: 'alice.algo',
    resolvedScope: SCOPE,
}

describe('matchesTypedName', () => {
    beforeEach(() => {
        nameServiceChainAdapters.reset()
        nameServiceChainAdapters.register({
            chainId: 'algorand',
            service: 'nfd',
            isValidAddress: () => true,
        })
    })

    it('accepts the resolved name however it was capitalised', () => {
        expect(matchesTypedName('Alice.ALGO', resolution)).toBe(true)
    })

    it("refuses another name's result", () => {
        expect(matchesTypedName('alice2.algo', resolution)).toBe(false)
    })

    it.each([
        { missing: 'a resolution', override: { isNameResolved: false } },
        { missing: 'a name', override: { resolvedName: undefined } },
        { missing: 'a scope', override: { resolvedScope: undefined } },
    ])('refuses a result without $missing', ({ override }) => {
        expect(
            matchesTypedName('alice.algo', { ...resolution, ...override }),
        ).toBe(false)
    })
})
