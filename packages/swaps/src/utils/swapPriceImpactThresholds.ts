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

import {
    RemoteConfigKeys,
    type RemoteConfigKey,
    type RemoteConfigService,
} from '@perawallet/wallet-extension-platform'

// Percent. Kept here, not read from the platform defaults map: an entry
// missing there would come back as NaN, and NaN never warns.
const FALLBACK_LOW_PRICE_IMPACT_THRESHOLD = 1
/** Also the cap: remote config can bring the high-impact warning in earlier, never push it past this. */
const FALLBACK_HIGH_PRICE_IMPACT_THRESHOLD = 5
const FALLBACK_USD_LOSS_THRESHOLD = 5
// Unlike price impact, remote config may raise this one since the USD loss also
// counts provider fees. Capped so a bad value can't switch the warning off.
const MAX_USD_LOSS_THRESHOLD = 10

export type SwapPriceImpactThresholds = {
    /** Percent; an impact below it reads as low. Never above `high`. */
    low: number
    /** Percent; an impact at or above it carries the high-impact warning. */
    high: number
    /** Percent; with no price impact, a USD value loss at or above it warns. */
    usdLoss: number
}

/** The limits that decide whether a swap needs an extra confirmation. */
export type SwapWarningThresholds = Pick<
    SwapPriceImpactThresholds,
    'high' | 'usdLoss'
>

type NumberConfigReader = Pick<RemoteConfigService, 'getNumberValue'>

const readThreshold = (
    remoteConfig: NumberConfigReader,
    key: RemoteConfigKey,
    fallback: number,
): number => {
    const value = remoteConfig.getNumberValue(key, fallback)
    return Number.isFinite(value) && value > 0 ? value : fallback
}

/** A missing, malformed or non-positive remote value falls back to the bundled one. */
export const readSwapPriceImpactThresholds = (
    remoteConfig: NumberConfigReader,
): SwapPriceImpactThresholds => {
    const high = Math.min(
        readThreshold(
            remoteConfig,
            RemoteConfigKeys.swap_price_impact_high_threshold,
            FALLBACK_HIGH_PRICE_IMPACT_THRESHOLD,
        ),
        FALLBACK_HIGH_PRICE_IMPACT_THRESHOLD,
    )
    const low = Math.min(
        readThreshold(
            remoteConfig,
            RemoteConfigKeys.swap_price_impact_low_threshold,
            FALLBACK_LOW_PRICE_IMPACT_THRESHOLD,
        ),
        high,
    )
    const usdLoss = Math.min(
        readThreshold(
            remoteConfig,
            RemoteConfigKeys.swap_usd_loss_threshold,
            FALLBACK_USD_LOSS_THRESHOLD,
        ),
        MAX_USD_LOSS_THRESHOLD,
    )
    return { low, high, usdLoss }
}
