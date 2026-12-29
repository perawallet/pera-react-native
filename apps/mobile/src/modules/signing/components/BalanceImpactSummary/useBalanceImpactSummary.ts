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
    computeBalanceImpact,
    useImpactTransactions,
    useSigningRequest,
} from '@perawallet/wallet-core-signing'
import {
    useNativeAsset,
    useAssetPricesQuery,
    useAssetsQuery,
    type DisplayableAsset,
} from '@perawallet/wallet-core-assets'
import {
    baseUnitsToDisplayUnits,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useSignRequestScope } from '../../hooks/useSignRequestScope'
import { balanceImpactItemOf } from './balanceImpactItemOf'

export type BalanceImpactDirection = 'receive' | 'spend'

export type BalanceImpactItem = {
    assetId: string
    /** The chain `assetId` is on. */
    chainId: ChainId
    /** Drives the asset/collectible avatar and the AssetAmount unit + decimals. */
    asset: DisplayableAsset
    isCollectible: boolean
    /**
     * One-of-one, indivisible collectible. Its quantity is implicitly 1, so the
     * row omits the amount; editions and fractional NFTs still show theirs.
     */
    isPureCollectible: boolean
    direction: BalanceImpactDirection
    /** Absolute amount in display units; null while the asset's decimals are unknown. The direction carries the sign. */
    amount: Nullable<Decimal>
    /** `amount` is null because the asset's record is still being read. */
    isAmountLoading?: boolean
    /**
     * The transaction sweeps this asset's entire remaining balance (a
     * close-remainder/close-to), so `amount` understates the true outflow. The
     * row must present it as the full balance rather than the partial figure.
     */
    isFullBalance: boolean
    /**
     * The asset is minted by this group, so it has no id, price or metadata yet
     * — the row labels it as new instead of converting it.
     */
    isNewAsset: boolean
    /** USD unit price, when known — lets the fiat row convert without a lookup. */
    usdPrice?: Decimal
    /** Collectible only. */
    collectibleTitle?: string
    collectibleSubtitle?: string
}

export type UseBalanceImpactSummaryResult = {
    receive: BalanceImpactItem[]
    spend: BalanceImpactItem[]
    /** Known asset movements; an unknown receive can still need a summary. */
    hasImpact: boolean
    /** True while the transaction simulation is still resolving inner txns. */
    isSimulating: boolean
    /**
     * Simulation of an app-call group failed, so the impact is incomplete
     * (the receive side is unknown). The view shows an error instead of a
     * partial impact.
     */
    simulationFailed: boolean
    /** Nothing visibly comes back, but an app call may still credit the user, so "Nothing" would be a guess. */
    isReceiveUnknown: boolean
    /** The one rule for whether a view renders the summary (and its dividers). */
    hasSummary: boolean
}

export const useBalanceImpactSummary = (): UseBalanceImpactSummaryResult => {
    const { currentRequest } = useSigningRequest()
    const scope = useSignRequestScope(currentRequest)
    const nativeAsset = useNativeAsset(scope)
    const { transactions, signableAddresses, isSimulating, simulationFailed } =
        useImpactTransactions(scope)

    const impact = useMemo(
        () =>
            computeBalanceImpact(
                scope.chainId,
                transactions,
                signableAddresses,
            ),
        [transactions, signableAddresses, scope.chainId],
    )

    const assetIds = useMemo(
        () =>
            [
                ...new Set([
                    ...impact.deltas.map(d => d.assetId),
                    // A close-only sweep (no explicit transfer) has no delta but
                    // still needs metadata to render its "entire balance" row.
                    ...impact.closedAssetIds,
                ]),
            ].filter(id => id !== nativeAsset.assetId),
        [impact.deltas, impact.closedAssetIds, nativeAsset.assetId],
    )

    // The signed group can touch assets the user doesn't hold (e.g. a swap
    // into a new asset), so they won't be in the local DB. Fetch them so rows
    // show real names/units instead of falling back to the raw asset id.
    const { data: assets, isPending: isAssetsPending } = useAssetsQuery(
        scope,
        assetIds,
        { fetchMissing: true },
    )
    const { data: prices } = useAssetPricesQuery(scope, [
        nativeAsset.assetId,
        ...assetIds,
    ])

    return useMemo(() => {
        const closedAssetIds = new Set(impact.closedAssetIds)
        const deltaAssetIds = new Set(impact.deltas.map(d => d.assetId))
        // A close-remainder/close-to with no explicit transfer produces no
        // delta, yet still empties the account — synthesize a zero-amount spend
        // row so the sweep is never invisible. Its amount is unused: the row
        // renders "entire balance" rather than the figure.
        const movements = [
            ...impact.deltas,
            ...impact.closedAssetIds
                .filter(id => !deltaAssetIds.has(id))
                .map(assetId => ({ assetId, amount: 0n })),
        ]
        const items = movements.map(({ assetId, amount }) => {
            const item = balanceImpactItemOf({
                assetId,
                chainId: scope.chainId,
                asset:
                    assetId === nativeAsset.assetId
                        ? nativeAsset
                        : assets.get(assetId),
                baseUnits: amount,
                usdPrice: prices.get(assetId)?.usdPrice,
                isFullBalance: closedAssetIds.has(assetId),
            })
            return {
                ...item,
                isAmountLoading: item.amount === null && isAssetsPending,
            }
        })

        // A mint has no asset id yet, so it never reaches `movements` — build its
        // row straight from the acfg params.
        const mintedItems = impact.createdAssets.map<BalanceImpactItem>(
            created => {
                const amount = baseUnitsToDisplayUnits(
                    created.total,
                    created.decimals,
                )
                return {
                    assetId: created.key,
                    chainId: scope.chainId,
                    asset: {
                        assetId: created.key,
                        name: created.name,
                        unitName: created.unitName,
                        decimals: created.decimals,
                    },
                    isCollectible: false,
                    isPureCollectible: false,
                    direction: 'receive',
                    amount,
                    isFullBalance: false,
                    isNewAsset: true,
                }
            },
        )

        // Native asset first, then highest-value first within each section.
        const valueOf = ({ amount, usdPrice }: BalanceImpactItem) =>
            (amount ?? new Decimal(0)).times(usdPrice ?? 1)
        const order = (list: BalanceImpactItem[]): BalanceImpactItem[] =>
            [...list].sort((a, b) => {
                if (a.assetId === nativeAsset.assetId) return -1
                if (b.assetId === nativeAsset.assetId) return 1
                return valueOf(b).comparedTo(valueOf(a))
            })

        const receive = order([
            ...items.filter(item => item.direction === 'receive'),
            ...mintedItems,
        ])
        const spend = order(items.filter(item => item.direction === 'spend'))

        const hasImpact = receive.length > 0 || spend.length > 0
        const isReceiveUnknown =
            receive.length === 0 && impact.hasUntrackedReturn

        return {
            receive,
            spend,
            hasImpact,
            isSimulating,
            simulationFailed,
            isReceiveUnknown,
            hasSummary:
                hasImpact ||
                isSimulating ||
                simulationFailed ||
                isReceiveUnknown,
        }
    }, [
        impact,
        assets,
        isAssetsPending,
        prices,
        isSimulating,
        simulationFailed,
        nativeAsset,
        scope.chainId,
    ])
}
