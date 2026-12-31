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
    needsReceiverHolding,
    routeFromChainHoldings,
    routeFromStoredHoldings,
    type ChainHoldingsRouteInput,
    type StoredHoldingsRouteInput,
} from '../send-route'

const TOKEN = '123'

const stored = (
    overrides: Partial<StoredHoldingsRouteInput> = {},
): StoredHoldingsRouteInput => ({
    hasSendFlow: true,
    assetId: TOKEN,
    isNativeAsset: false,
    receiverHoldings: undefined,
    ...overrides,
})

const fromChain = (
    overrides: Partial<ChainHoldingsRouteInput> = {},
): ChainHoldingsRouteInput => ({
    assetId: TOKEN,
    receiverHoldings: [],
    isReceiverSignable: false,
    canUseAssetInbox: true,
    isPeraBacked: true,
    ...overrides,
})

describe('needsReceiverHolding', () => {
    it('asks the receiver to hold a token on a chain with a send flow', () => {
        expect(needsReceiverHolding(stored())).toBe(true)
    })

    it.each([
        ['the chain has no send flow', { hasSendFlow: false }],
        ['the asset is the native one', { isNativeAsset: true }],
        ['there is no asset id', { assetId: undefined }],
    ])('asks nothing of the receiver when %s', (_, overrides) => {
        expect(needsReceiverHolding(stored(overrides))).toBe(false)
    })
})

describe('routeFromStoredHoldings', () => {
    it.each([
        ['the chain has no send flow', { hasSendFlow: false }],
        ['the asset is the native one', { isNativeAsset: true }],
        ['there is no asset id', { assetId: undefined }],
    ])('sends normally when %s', (_, overrides) => {
        expect(routeFromStoredHoldings(stored(overrides))).toBe('normal')
    })

    it('sends normally to a receiver whose stored holdings have the asset', () => {
        const route = routeFromStoredHoldings(
            stored({ receiverHoldings: [{ assetId: TOKEN }] }),
        )

        expect(route).toBe('normal')
    })

    // An account that has not synced also reads as holding nothing.
    it.each([
        ['missing', undefined],
        ['empty', []],
        ['of other assets only', [{ assetId: '999' }]],
    ])(
        'asks the chain when the stored holdings are %s',
        (_, receiverHoldings) => {
            const route = routeFromStoredHoldings(stored({ receiverHoldings }))

            expect(route).toBe('needs-chain-read')
        },
    )
})

describe('routeFromChainHoldings', () => {
    it.each([true, false])(
        'sends normally to a receiver that holds the asset (signable: %s)',
        isReceiverSignable => {
            const route = routeFromChainHoldings(
                fromChain({
                    receiverHoldings: [{ assetId: TOKEN }],
                    isReceiverSignable,
                }),
            )

            expect(route).toBe('normal')
        },
    )

    it('sends express to a signable receiver that does not hold the asset', () => {
        const route = routeFromChainHoldings(
            fromChain({ isReceiverSignable: true }),
        )

        expect(route).toBe('express')
    })

    it('sends express to a signable receiver even without the inbox', () => {
        const route = routeFromChainHoldings(
            fromChain({
                isReceiverSignable: true,
                canUseAssetInbox: false,
                isPeraBacked: false,
            }),
        )

        expect(route).toBe('express')
    })

    it('sends to the inbox when the receiver cannot be signed for', () => {
        expect(routeFromChainHoldings(fromChain())).toBe('sendAssetInbox')
    })

    it.each([
        ['the capability is off', { canUseAssetInbox: false }],
        ['the network has no Pera deployment', { isPeraBacked: false }],
    ])('has no inbox route when %s', (_, overrides) => {
        expect(routeFromChainHoldings(fromChain(overrides))).toBe(
            'inbox-unavailable',
        )
    })
})
