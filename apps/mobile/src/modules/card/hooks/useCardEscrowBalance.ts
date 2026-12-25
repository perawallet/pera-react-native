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

import { useCallback, useMemo } from 'react'
import { Decimal } from 'decimal.js'
import {
    getCardSettlementAssetId,
    useCardStore,
} from '@perawallet/wallet-core-card'
import { useOnChainAccountStateQuery } from '@perawallet/wallet-core-accounts'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import {
    baseUnitsToDisplayUnits,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { useNetworkStatus } from '@modules/network'
import { useCardScope } from './useCardScope'
import { USDC_FALLBACK_DECIMALS } from '../utils/usdc'

const ZERO_BALANCE = new Decimal(0)

export type UseCardEscrowBalanceResult = {
    /** USDC sitting on the card, in display units; null while not read yet. */
    balance: Nullable<Decimal>
    isLoading: boolean
    isOffline: boolean
    refetch: () => void
}

/**
 * The card's own USDC, read from the escrow account on chain.
 *
 * Baanx reports the same figure on `GET /v1/wallet/internal`, but serves that
 * route to custodial platforms only, so the chain is the sole source Pera has.
 */
export const useCardEscrowBalance = (): UseCardEscrowBalanceResult => {
    const scope = useCardScope()
    const escrowCardAddress = useCardStore(state => state.escrowCardAddress)
    const usdcAssetId = useMemo(() => getCardSettlementAssetId(scope), [scope])

    const { hasInternet } = useNetworkStatus()
    const {
        data: accountState,
        isPending,
        isPaused,
        refetch: refetchAccountState,
    } = useOnChainAccountStateQuery(escrowCardAddress ?? '', scope)
    const { data: assets } = useAssetsQuery(
        scope,
        usdcAssetId ? [usdcAssetId] : [],
    )

    const balance = useMemo(() => {
        if (usdcAssetId === null || escrowCardAddress === null) {
            return ZERO_BALANCE
        }
        if (accountState === undefined) return null
        const holding = accountState.holdings.find(
            asset => asset.assetId === usdcAssetId,
        )
        if (holding === undefined) return ZERO_BALANCE
        return baseUnitsToDisplayUnits(
            holding.amount,
            assets.get(usdcAssetId)?.decimals ?? USDC_FALLBACK_DECIMALS,
        )
    }, [accountState, assets, usdcAssetId, escrowCardAddress])

    const refetch = useCallback(() => {
        void refetchAccountState()
    }, [refetchAccountState])

    return {
        balance,
        isLoading: escrowCardAddress !== null && isPending && !isPaused,
        isOffline: isPaused || !hasInternet,
        refetch,
    }
}
