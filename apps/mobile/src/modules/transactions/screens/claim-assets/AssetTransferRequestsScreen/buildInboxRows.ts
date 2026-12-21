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
    toWholeUnits,
} from '@perawallet/wallet-core-assets'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type {
    ClaimRow,
    InboxRequestRow,
    SelectableRow,
    TokenRow,
} from './inboxRequestRow'

export type InboxSortOrder = 'value' | 'network'

export type BuildInboxRowsInput = {
    claimRows: ClaimRow[]
    tokenRows: TokenRow[]
    /** The account's sources, in the order their network sections show. */
    scopes: ChainScope[]
    sortOrder: InboxSortOrder
    isValuedOnly: boolean
}

const assetOf = (row: SelectableRow) =>
    row.kind === 'claim' ? row.request.asset : row.asset

export const isFlaggedInboxRow = (row: SelectableRow): boolean =>
    assetOf(row).peraMetadata?.verificationTier ===
    PeraAssetVerificationTier.suspicious

/** Total USD value of the row; null when unpriced, worth nothing, or flagged, whatever its price feed says. */
export const inboxRowUsdValue = (row: SelectableRow): Nullable<Decimal> => {
    if (isFlaggedInboxRow(row)) return null
    const [amount, usdPrice] =
        row.kind === 'claim'
            ? [
                  toWholeUnits(row.request.totalAmount, row.request.asset),
                  row.request.usdValue,
              ]
            : [row.amount, row.usdPrice]
    if (usdPrice === null) return null
    const value = amount.times(usdPrice)
    return value.gt(0) ? value : null
}

// Valued rows first, then unpriced, then flagged.
const rankOf = (row: SelectableRow, value: Nullable<Decimal>): number => {
    if (value !== null) return 0
    return isFlaggedInboxRow(row) ? 2 : 1
}

const byValue = (rows: SelectableRow[]): SelectableRow[] =>
    rows
        .map(row => {
            const value = inboxRowUsdValue(row)
            return { row, value, rank: rankOf(row, value) }
        })
        .sort((a, b) => {
            if (a.rank !== b.rank) return a.rank - b.rank
            if (a.value === null || b.value === null) return 0
            return b.value.comparedTo(a.value)
        })
        .map(({ row }) => row)

export const buildInboxRows = ({
    claimRows,
    tokenRows,
    scopes,
    sortOrder,
    isValuedOnly,
}: BuildInboxRowsInput): InboxRequestRow[] => {
    const isShown = (row: SelectableRow) =>
        !isValuedOnly || inboxRowUsdValue(row) !== null
    const sections: SelectableRow[][] = [
        claimRows,
        ...scopes.map(scope =>
            tokenRows.filter(
                row => toScopeKey(row.scope) === toScopeKey(scope),
            ),
        ),
    ]
        .map(section => section.filter(isShown))
        .filter(section => section.length > 0)

    if (sortOrder === 'value') return byValue(sections.flat())

    return sections.flatMap(section => [
        {
            kind: 'header' as const,
            key: `header|${toScopeKey(section[0]!.scope)}`,
            chainId: section[0]!.scope.chainId,
        },
        ...section,
    ])
}
