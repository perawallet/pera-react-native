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

import type { Decimal } from 'decimal.js'
import {
    PeraAssetVerificationTier,
    type DisplayableAsset,
} from '@perawallet/wallet-core-assets'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { isAlgorandNativeAssetId } from '../descriptor'

// The backend's `Asset.Category.RUG_NINJA`.
const RUG_NINJA_CATEGORY = 1

/**
 * Mirrors the backend's `available_on_discover_mobile` (algorand-backend
 * bun/src/modules/devices/repositories/device-assets.repository.ts,
 * `findDiscoverMobileAssetId`): toggle-favorite and toggle-price-alert answer
 * 404 for any other asset. ALGO skips that lookup. `usdPrice` is per whole unit.
 */
export const isAssetTrackable = (
    asset: DisplayableAsset,
    usdPrice: Nullable<Decimal>,
): boolean => {
    if (isAlgorandNativeAssetId(asset.assetId)) return true
    const metadata = asset.peraMetadata
    if (!metadata || metadata.isDeleted) return false
    if (metadata.category === RUG_NINJA_CATEGORY) return true
    return (
        metadata.category === undefined &&
        metadata.verificationTier === PeraAssetVerificationTier.verified &&
        usdPrice !== null &&
        usdPrice.greaterThan(0)
    )
}
