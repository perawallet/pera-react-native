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
import type { Nullable } from '@perawallet/wallet-core-shared'

/** What a wealth chart and its trend end on, stamped now. A total still loading reads as 0, and the line would drop to it. */
export const chartEndValueOf = ({
    total,
    hasFiatTotal,
    isPending,
}: {
    total: Nullable<Decimal>
    hasFiatTotal: boolean
    isPending: boolean
}): Nullable<Decimal> => (hasFiatTotal && !isPending ? total : null)
