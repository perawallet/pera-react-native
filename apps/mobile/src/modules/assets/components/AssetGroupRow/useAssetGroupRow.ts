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
    PeraAssetVerificationTier,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import type { IconName } from '@components/core'
import type {
    AssetFiatConverter,
    AssetFiatValue,
} from '../../hooks/useAssetListFiatConverter'
import type {
    AssetGroupItem,
    GroupableHolding,
    GroupedHoldingMember,
} from '../../utils/groupedHoldings'
import {
    groupIconMemberOf,
    isNativeGroupHolding,
} from '../../utils/groupIconMember'
import {
    toAssetUnitPrice,
    type AssetUnitPrice,
} from '../../utils/assetUnitPrice'
import { getVerificationIcon } from '../../utils/verification'

const ONE = new Decimal(1)

// `trusted` isn't a metadata tier: only a chain's native coin earns it, as on single rows.
type GroupTier = PeraAssetVerificationTier | 'trusted'

// Lowest first: a group shows its most cautious member's tier, so one
// suspicious network is never hidden behind a verified one.
const TIER_CAUTION_ORDER: readonly GroupTier[] = [
    PeraAssetVerificationTier.suspicious,
    PeraAssetVerificationTier.unverified,
    PeraAssetVerificationTier.verified,
    'trusted',
]

const cautionRankOf = (tier: GroupTier): number => {
    const rank = TIER_CAUTION_ORDER.indexOf(tier)
    return rank === -1
        ? TIER_CAUTION_ORDER.indexOf(PeraAssetVerificationTier.unverified)
        : rank
}

export type UseAssetGroupRowParams<T extends GroupableHolding> = {
    item: AssetGroupItem<T>
    convertFiat: AssetFiatConverter
}

export type UseAssetGroupRowResult = {
    /** Null until the member it is drawn from has synced. */
    icon: Nullable<PeraAsset>
    /** Null until every member has synced, unless one is already suspicious. */
    verificationIcon: Nullable<IconName>
    isSuspicious: boolean
    chainIds: ChainId[]
    /** The chain of the member `icon` is drawn from. */
    iconChainId: Nullable<ChainId>
    /** The most precise member's, so the summed amount loses none of its digits. */
    decimals: number
    /** Null value while any member's is unknown. */
    fiat: AssetFiatValue
    /** From the native member when priced, else the first priced member; null hides the line. */
    unitPrice: Nullable<AssetUnitPrice>
}

// A stored 0 is a real price but has nothing to show, so it must not shadow a later member's.
const hasUsdPrice = <T extends GroupableHolding>(
    member: GroupedHoldingMember<T>,
): boolean => member.usdPrice !== null && !member.usdPrice.isZero()

const groupPriceMemberOf = <T extends GroupableHolding>(
    members: GroupedHoldingMember<T>[],
): Optional<GroupedHoldingMember<T>> =>
    members.find(
        member => isNativeGroupHolding(member.holding) && hasUsdPrice(member),
    ) ?? members.find(hasUsdPrice)

export const useAssetGroupRow = <T extends GroupableHolding>({
    item,
    convertFiat,
}: UseAssetGroupRowParams<T>): UseAssetGroupRowResult => {
    const { members } = item

    const chainIds = useMemo(
        () => [...new Set(members.map(member => member.holding.scope.chainId))],
        [members],
    )

    // The item's USD total already prices each network on its own; converting
    // it as one unit at that price keeps the native-asset fallback out, which
    // only applies to a single native holding.
    const fiat = useMemo(
        () => convertFiat(null, item.usdValue, ONE),
        [item.usdValue, convertFiat],
    )

    // ref: null keeps the native-asset fallback out, as for `fiat`.
    const unitPrice = useMemo(() => {
        const member = groupPriceMemberOf(members)
        return member
            ? toAssetUnitPrice({
                  convertFiat,
                  ref: null,
                  usdPrice: member.usdPrice,
                  usdChange24hPercent: member.usdChange24hPercent,
              })
            : null
    }, [members, convertFiat])

    // Suspicious shows at once, since no later member can rank lower; any other
    // tier waits for every network, as the amounts do, so it never shows early
    // and then turns out wrong.
    const tier = useMemo((): Nullable<GroupTier> => {
        const tiers = members.map(({ asset, holding }): Nullable<GroupTier> => {
            if (!asset) return null
            return isNativeGroupHolding(holding)
                ? 'trusted'
                : (asset.peraMetadata?.verificationTier ??
                      PeraAssetVerificationTier.unverified)
        })
        if (tiers.includes(PeraAssetVerificationTier.suspicious)) {
            return PeraAssetVerificationTier.suspicious
        }
        const synced = tiers.filter((tier): tier is GroupTier => tier !== null)
        if (synced.length < tiers.length) return null
        return synced.reduce<Nullable<GroupTier>>(
            (lowest, next) =>
                lowest === null || cautionRankOf(next) < cautionRankOf(lowest)
                    ? next
                    : lowest,
            null,
        )
    }, [members])

    const decimals = useMemo(
        () => Math.max(0, ...members.map(({ asset }) => asset?.decimals ?? 0)),
        [members],
    )

    const iconMember = groupIconMemberOf(members)

    return {
        icon: iconMember?.asset ?? null,
        verificationIcon: tier ? getVerificationIcon(tier) : null,
        isSuspicious: tier === PeraAssetVerificationTier.suspicious,
        chainIds,
        iconChainId: iconMember?.holding.scope.chainId ?? null,
        decimals,
        fiat,
        unitPrice,
    }
}
