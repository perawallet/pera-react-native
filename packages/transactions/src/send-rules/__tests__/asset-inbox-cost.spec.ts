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

import { Decimal } from 'decimal.js'
import { describe, expect, it } from 'vitest'
import {
    assetInboxSendCost,
    canCoverAssetInboxSend,
} from '../asset-inbox-cost'

// Base units of the native asset.
const SUMMARY = { fundingAmount: 300_000n, networkFee: 5500n }

describe('assetInboxSendCost', () => {
    it('adds the group fees to the funding payment', () => {
        expect(assetInboxSendCost(SUMMARY).toFixed()).toBe('305500')
    })
})

describe('canCoverAssetInboxSend', () => {
    it.each([
        ['covers it exactly', 305_500, true],
        ['is one unit short', 305_499, false],
        ['covers the funding but not the fee', 300_000, false],
    ])('when the balance %s', (_, nativeMax, expected) => {
        const canCover = canCoverAssetInboxSend({
            summary: SUMMARY,
            nativeMax: new Decimal(nativeMax),
        })

        expect(canCover).toBe(expected)
    })
})
