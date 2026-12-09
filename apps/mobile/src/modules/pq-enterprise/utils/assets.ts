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
    baseUnitsToDisplayUnits,
    formatNumber,
} from '@perawallet/wallet-core-shared'

const NATIVE_SYMBOLS: Record<string, string> = {
    algorand: 'ALGO',
    ethereum: 'ETH',
}

/** PQ Enterprise names assets `<network>:native` or `<network>:asa:<id>`, with the family as the network's first word. */
export const assetLabel = (asset: string): string => {
    const [network = '', kind, id] = asset.split(':')
    if (kind === 'native') {
        return NATIVE_SYMBOLS[network.split('-')[0]] ?? network
    }
    return id ? `ASA ${id}` : asset
}

/** `amount` in base units, e.g. microAlgos, shown with its symbol. */
export const formatAssetAmount = (
    amount: Decimal,
    decimals: number,
    asset: string,
): string => {
    const { sign, integer, fraction } = formatNumber(
        baseUnitsToDisplayUnits(amount, decimals),
        decimals,
        undefined,
        2,
    )
    return `${sign}${integer}${fraction} ${assetLabel(asset)}`
}

const FAILED_STATUSES = new Set(['failed', 'rejected', 'blocked', 'expired'])

export const statusChipVariant = (
    status: string,
): 'positive' | 'negative' | 'helper' => {
    if (status === 'completed') return 'positive'
    return FAILED_STATUSES.has(status) ? 'negative' : 'helper'
}
