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
import {
    dappRequestChainAdapters,
    type DappRequestChainAdapter,
} from '@perawallet/wallet-core-connections/dappRequest'
import { emptySignaturesResult } from '../emptySignatures'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const register = (
    emptySignaturesFor?: DappRequestChainAdapter['emptySignaturesFor'],
): void => {
    dappRequestChainAdapters.reset()
    dappRequestChainAdapters.register({
        chainId: SCOPE.chainId,
        emptySignaturesFor,
        walletConnect: { caip2ChainIdFor: () => null },
    } as unknown as DappRequestChainAdapter)
}

describe('emptySignaturesResult', () => {
    it('has no answer on a chain without empty signatures', () => {
        register()

        expect(emptySignaturesResult(undefined, ['ADDR'], SCOPE)).toBeNull()
    })

    it("returns the chain's own answer", () => {
        register(addresses =>
            Object.fromEntries(addresses.map(address => [address, 'gA=='])),
        )

        expect(emptySignaturesResult(undefined, ['ADDR'], SCOPE)).toEqual({
            ADDR: 'gA==',
        })
    })
})
