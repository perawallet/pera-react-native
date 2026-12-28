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

import { afterEach, describe, expect, it } from 'vitest'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { deeplinkAdapters } from '../chain-adapter'
import {
    PERA_LINK_CHAIN_ID,
    toPeraLinkAction,
    toPeraLinkAssetRef,
    toPeraLinkPaymentData,
} from '../pera-link-chain'
import { registerPeraLinkChain } from './peraLinkChain'

describe('pera-link-chain', () => {
    afterEach(() => {
        addressCodecs.reset()
        deeplinkAdapters.reset()
    })

    describe('toPeraLinkAction', () => {
        it('hands the sender and fields to the Pera-link chain adapter', () => {
            registerPeraLinkChain()

            expect(toPeraLinkAction('S', { votekey: 'k' })).toEqual({
                family: 'algorand',
                action: 'keyreg',
                sender: 'S',
                votekey: 'k',
            })
        })

        it('is undefined when the adapter refuses a field', () => {
            registerPeraLinkChain()

            expect(toPeraLinkAction('S', { fee: 'abc' })).toBeUndefined()
        })

        it('is undefined when no adapter is registered', () => {
            expect(toPeraLinkAction('S', {})).toBeUndefined()
        })
    })

    describe('toPeraLinkAssetRef', () => {
        it('maps an id through the registered adapter', () => {
            registerPeraLinkChain()

            expect(toPeraLinkAssetRef('31566704')).toEqual({
                chainId: PERA_LINK_CHAIN_ID,
                assetId: '31566704',
            })
            expect(toPeraLinkAssetRef('abc')).toBeUndefined()
        })

        it('is undefined when no adapter is registered', () => {
            expect(toPeraLinkAssetRef('1')).toBeUndefined()
        })
    })

    describe('toPeraLinkPaymentData', () => {
        it('hands the fields to the Pera-link chain adapter', () => {
            registerPeraLinkChain()

            expect(toPeraLinkPaymentData({ xnote: 'locked' })).toEqual({
                family: 'algorand',
                xnote: 'locked',
            })
            expect(toPeraLinkPaymentData({})).toBeUndefined()
        })

        it('is undefined when no adapter is registered', () => {
            expect(toPeraLinkPaymentData({ xnote: 'locked' })).toBeUndefined()
        })
    })
})
