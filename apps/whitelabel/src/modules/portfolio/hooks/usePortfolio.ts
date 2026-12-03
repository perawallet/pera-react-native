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

import { useMemo } from 'react'
import { Decimal } from 'decimal.js'
import {
    addressOn,
    assetFromHoldingLiteRow,
    useAccountAssetsQuery,
    useAccountHoldingSources,
    useAccountValueTotalsQuery,
    useEnsureAccountEnriched,
    useSelectedAccount,
    useUnreadHoldingChainIds,
    type AccountHoldingSource,
    type AccountHoldingsFilters,
    type AccountHoldingsLiteRow,
} from '@perawallet/wallet-core-accounts'
import { findNativeAsset } from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import {
    baseUnitsToDisplayUnits,
    type Maybe,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import { useSyncRefreshAll } from '@hooks/useSyncRefresh'

export type HoldingRowModel = {
    key: string
    assetId: string
    chainId: ChainId
    name: string
    symbol: string
    logoUri?: string
    logoSvg?: string
    /** Display units. */
    balance: Decimal
    /** The asset's own decimals, which cap how many a balance shows. */
    decimals: number
    /** Preferred currency; `null` when the price or rate is unknown, never 0 for unknown. */
    fiatValue: Nullable<Decimal>
}

export type UsePortfolioResult = {
    /** Preferred currency; `null` when unknown, or on a network whose value never counts as money. */
    totalFiat: Nullable<Decimal>
    /** The total leaves out holdings without a price. */
    isTotalPartial: boolean
    /** False on a test-tier network: its value never counts toward a fiat total. */
    hasFiatTotal: boolean
    currency: string
    holdings: HoldingRowModel[]
    isLoading: boolean
    isRefreshing: boolean
    refetch: () => void
}

// Mobile's list defaults, fixed: this app has no filter or NFT views.
const HOLDINGS_FILTERS: AccountHoldingsFilters = {
    hideNfts: true,
    hideUnapproved: true,
    excludeHidden: true,
}

const toHoldingRowModel = (
    row: AccountHoldingsLiteRow,
    unreadChainIds: ReadonlySet<ChainId>,
    usdToPreferred: (usd: Maybe<Decimal>) => Nullable<Decimal>,
): HoldingRowModel[] => {
    const { chainId } = row.scope
    const asset = assetFromHoldingLiteRow(row, chainId)
    // Without its decimals the amount can't be shown; the row appears once metadata syncs.
    if (!asset) return []

    const balance = baseUnitsToDisplayUnits(row.amount, asset.decimals)
    // A zero no read vouches for may be a placeholder, so its value is unknown too.
    const isUnknownZero = balance.isZero() && unreadChainIds.has(chainId)
    const fiatValue =
        row.usdPrice === null || isUnknownZero
            ? null
            : usdToPreferred(balance.mul(row.usdPrice))

    return [
        {
            key: `${chainId}:${row.assetId}`,
            assetId: row.assetId,
            chainId,
            name: asset.name || asset.unitName || row.assetId,
            symbol: asset.unitName ?? '',
            logoUri: asset.peraMetadata?.logo ?? undefined,
            logoSvg: asset.peraMetadata?.logoSvg ?? undefined,
            balance,
            decimals: asset.decimals,
            fiatValue,
        },
    ]
}

// A chain's read writes no native row for an address that never held the
// coin, yet every enabled chain should still list it. Its value is unknown.
const missingNativeRows = (
    sources: readonly AccountHoldingSource[],
    holdings: readonly HoldingRowModel[],
): HoldingRowModel[] =>
    sources.flatMap(({ scope: { chainId } }) => {
        const native = findNativeAsset(chainId)
        if (!native) return []
        const key = `${chainId}:${native.assetId}`
        if (holdings.some(holding => holding.key === key)) return []
        return [
            {
                key,
                assetId: native.assetId,
                chainId,
                name: native.name || native.unitName || native.assetId,
                symbol: native.unitName ?? '',
                logoUri: native.peraMetadata?.logo ?? undefined,
                logoSvg: native.peraMetadata?.logoSvg ?? undefined,
                balance: new Decimal(0),
                decimals: native.decimals,
                fiatValue: null,
            },
        ]
    })

export const usePortfolio = (): UsePortfolioResult => {
    const account = useSelectedAccount()
    const scope = useHomeChainScope()
    const { preferredCurrency, usdToPreferred } = useCurrency(scope)

    const accounts = useMemo(() => (account ? [account] : []), [account])
    const {
        portfolioFiatValue,
        isPortfolioFiatValuePartial,
        hasFiatTotal,
        isPending: isTotalPending,
    } = useAccountValueTotalsQuery(accounts, scope)

    // The background poll enriches metadata and prices only on its own
    // schedule; viewing the account is when they must be current.
    useEnsureAccountEnriched(
        account ? addressOn(account, scope) : undefined,
        scope,
    )

    const sources = useAccountHoldingSources(account)
    const { holdings: rows, isPending: isHoldingsPending } =
        useAccountAssetsQuery(sources, { filters: HOLDINGS_FILTERS })
    const unreadChainIds = useUnreadHoldingChainIds(sources)

    const holdings = useMemo(() => {
        const read = rows.flatMap(row =>
            toHoldingRowModel(row, unreadChainIds, usdToPreferred),
        )
        return isHoldingsPending
            ? read
            : [...read, ...missingNativeRows(sources, read)]
    }, [rows, unreadChainIds, usdToPreferred, sources, isHoldingsPending])

    const totalFiat = useMemo(
        () => (hasFiatTotal ? usdToPreferred(portfolioFiatValue) : null),
        [hasFiatTotal, portfolioFiatValue, usdToPreferred],
    )

    // A query refetch would only re-read SQLite (`staleTime: Infinity`); the
    // sync service pulls fresh chain state, then invalidates those reads.
    const refreshTargets = useMemo(
        () =>
            sources.map(({ address, scope: sourceScope }) => ({
                addresses: [address],
                scope: sourceScope,
            })),
        [sources],
    )
    const { isRefreshing, refresh } = useSyncRefreshAll(refreshTargets)

    return {
        totalFiat,
        isTotalPartial: isPortfolioFiatValuePartial && totalFiat !== null,
        hasFiatTotal,
        currency: preferredCurrency,
        holdings,
        isLoading: isTotalPending || isHoldingsPending,
        isRefreshing,
        refetch: refresh,
    }
}
