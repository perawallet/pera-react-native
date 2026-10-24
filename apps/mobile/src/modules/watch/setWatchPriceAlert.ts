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

import { logger } from '@perawallet/wallet-core-shared'
import type { WatchOutcome } from './protocol'
import type { ReadWatchActionState } from './watchActionState'

// The watch's copy isn't trusted, and this id lands in a URL path and a DB
// upsert. Every asset id the phone lists is a decimal integer.
const ASSET_ID_PATTERN = /^\d+$/

export const setWatchPriceAlert = async (
    read: ReadWatchActionState,
    assetId: string,
    isEnabled: boolean,
): Promise<WatchOutcome> => {
    if (!ASSET_ID_PATTERN.test(assetId)) return 'failed'
    const { priceAlertDeviceId, isPriceAlertUnavailable, togglePriceAlert } =
        read()
    if (!priceAlertDeviceId || isPriceAlertUnavailable) return 'failed'
    try {
        await togglePriceAlert({
            assetID: assetId,
            deviceId: priceAlertDeviceId,
            enabled: isEnabled,
        })
        return 'done'
    } catch (error) {
        logger.warn('Watch: switching a price alert failed', { error })
        return 'failed'
    }
}
