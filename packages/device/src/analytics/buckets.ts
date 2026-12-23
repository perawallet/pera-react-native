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

import type { Maybe } from '@perawallet/wallet-core-shared'
import type { ValueBucket } from './catalog'

/** Coarse size of a USD value, so the exact amount never reaches analytics. */
export const usdBucket = (
    usdValue: Maybe<{ toString: () => string }>,
): ValueBucket => {
    // Precision past 2^53 cannot move a value between these buckets.
    const usd = Number.parseFloat(String(usdValue))
    if (!(usd >= 0)) return 'unknown'
    if (usd < 10) return 'under_10'
    if (usd < 100) return '10_100'
    if (usd < 1000) return '100_1k'
    if (usd < 10_000) return '1k_10k'
    return 'over_10k'
}
