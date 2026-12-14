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
import { Decimal } from 'decimal.js'
import {
    PeraAssetVerificationTier,
    type DisplayableAsset,
    type PeraAssetMetadata,
} from '@perawallet/wallet-core-assets'
import { ALGORAND_NATIVE_ASSET } from '../native-asset'
import { isAssetTrackable } from '../trackability'

const ASSET_ID = '1290751153'
const PRICE = new Decimal('0.0042')

const assetWith = (metadata: Partial<PeraAssetMetadata>): DisplayableAsset => ({
    assetId: ASSET_ID,
    peraMetadata: {
        isDeleted: false,
        verificationTier: PeraAssetVerificationTier.verified,
        ...metadata,
    },
})

describe('isAssetTrackable', () => {
    it('takes ALGO whatever its metadata and price', () => {
        expect(isAssetTrackable(ALGORAND_NATIVE_ASSET, null)).toBe(true)
        expect(
            isAssetTrackable(
                { assetId: ALGORAND_NATIVE_ASSET.assetId },
                new Decimal(0),
            ),
        ).toBe(true)
    })

    it('takes a verified, priced asset with no category', () => {
        expect(isAssetTrackable(assetWith({}), PRICE)).toBe(true)
    })

    it('refuses a verified asset with no price', () => {
        expect(isAssetTrackable(assetWith({}), null)).toBe(false)
    })

    it('refuses a verified asset priced at 0', () => {
        expect(isAssetTrackable(assetWith({}), new Decimal(0))).toBe(false)
    })

    it.each([
        PeraAssetVerificationTier.unverified,
        PeraAssetVerificationTier.suspicious,
    ])('refuses a priced %s asset', verificationTier => {
        expect(isAssetTrackable(assetWith({ verificationTier }), PRICE)).toBe(
            false,
        )
    })

    it('refuses a deleted asset, even a priced Rug Ninja one', () => {
        expect(isAssetTrackable(assetWith({ isDeleted: true }), PRICE)).toBe(
            false,
        )
        expect(
            isAssetTrackable(
                assetWith({ isDeleted: true, category: 1 }),
                PRICE,
            ),
        ).toBe(false)
    })

    it('takes a Rug Ninja asset with no price, whatever its tier', () => {
        expect(
            isAssetTrackable(
                assetWith({
                    category: 1,
                    verificationTier: PeraAssetVerificationTier.unverified,
                }),
                null,
            ),
        ).toBe(true)
    })

    it.each([2, 3])(
        'refuses a verified, priced asset in category %i',
        category => {
            expect(isAssetTrackable(assetWith({ category }), PRICE)).toBe(false)
        },
    )

    it('refuses an asset with no Pera metadata', () => {
        expect(isAssetTrackable({ assetId: ASSET_ID }, PRICE)).toBe(false)
    })
})
