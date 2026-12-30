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
import { ChainAdapterNotRegisteredError } from '@perawallet/wallet-core-chain-contract'
import {
    isSameName,
    nameServiceAdapterFor,
    nameServiceChainAdapters,
} from '../chain-adapter'
import { fakeNameServiceAdapter } from './fakeNameServiceAdapter'

describe('nameServiceAdapterFor', () => {
    beforeEach(() => {
        nameServiceChainAdapters.reset()
    })

    it("resolves a legacy network to its chain's adapter", () => {
        const adapter = fakeNameServiceAdapter()
        nameServiceChainAdapters.register(adapter)

        expect(
            nameServiceAdapterFor({
                chainId: 'algorand',
                networkId: 'betanet',
            } as const),
        ).toBe(adapter)
    })

    it('names the missing feature when no adapter is registered', () => {
        expect(() =>
            nameServiceAdapterFor({
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).toThrow(ChainAdapterNotRegisteredError)
        expect(() =>
            nameServiceAdapterFor({
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).toThrow('No name service adapter is registered for chain "algorand"')
    })
})

describe('isSameName', () => {
    const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

    beforeEach(() => {
        nameServiceChainAdapters.reset()
    })

    it('ignores case where the service has no normal form of its own', () => {
        nameServiceChainAdapters.register(fakeNameServiceAdapter())

        expect(isSameName(SCOPE, 'Alice.ALGO', 'alice.algo')).toBe(true)
        expect(isSameName(SCOPE, 'alice.algo', 'alice2.algo')).toBe(false)
    })

    it("compares the service's normal forms, and never matches a refused name", () => {
        nameServiceChainAdapters.register(
            fakeNameServiceAdapter({
                normalizeName: name =>
                    name.startsWith('!')
                        ? undefined
                        : name.replace('-', '').toLowerCase(),
            }),
        )

        expect(isSameName(SCOPE, 'Al-ice.eth', 'alice.eth')).toBe(true)
        expect(isSameName(SCOPE, '!alice.eth', '!alice.eth')).toBe(false)
    })
})
