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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
    chainAccountOf,
    useAccountAssetBalanceQuery,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import {
    useSingleAssetDetailsQuery,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    useActivity,
    type ActivityRowModel,
    type UseActivityResult,
} from '@modules/activity'
import { useSendStore } from '@modules/send'
import { useSyncRefresh } from '@hooks/useSyncRefresh'
import type { MainStackParamList } from '@navigation/types'

export type UseAssetDetailScreenResult = {
    asset: Nullable<PeraAsset>
    /** Display units; zero until the holding loads. */
    balance: Decimal
    /** Preferred currency; `null` when the price is unknown, never 0 for unknown. */
    fiatValue: Nullable<Decimal>
    currency: string
    isLoading: boolean
    isRefreshing: boolean
    refresh: () => void
    activity: UseActivityResult
    goBack: () => void
    goToSend: () => void
    goToReceive: () => void
    openTransaction: (row: ActivityRowModel) => void
}

export const useAssetDetailScreen = (
    assetId: string,
    chainId: ChainId,
): UseAssetDetailScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<MainStackParamList>>()
    const account = useSelectedAccount()
    const scope = useSelectedScope(chainId)
    const { preferredCurrency, usdToPreferred } = useCurrency(scope)

    const { data: asset, isPending: isAssetPending } =
        useSingleAssetDetailsQuery(assetId, scope)
    const { data: holding, isPending: isHoldingPending } =
        useAccountAssetBalanceQuery(account ?? undefined, assetId, scope)
    const activity = useActivity({ assetId, chainId })

    const address = account
        ? chainAccountOf(account, chainId)?.address
        : undefined
    const addresses = useMemo(() => (address ? [address] : []), [address])
    const { isRefreshing, refresh } = useSyncRefresh({ addresses, scope })

    const fiatValue = useMemo(
        () => (holding?.fiatValue ? usdToPreferred(holding.fiatValue) : null),
        [holding, usdToPreferred],
    )

    const balance = useMemo(() => holding?.amount ?? new Decimal(0), [holding])

    // Without the asset's decimals the send can't be sized, so the user picks it instead.
    const goToSend = useCallback(() => {
        if (!asset) {
            useSendStore.getState().resetState()
            navigation.navigate('Send', { screen: 'SelectAsset' })
            return
        }
        useSendStore.getState().setAsset(
            {
                key: `${chainId}:${assetId}`,
                assetId,
                chainId,
                name: asset.name || asset.unitName || assetId,
                symbol: asset.unitName ?? '',
                logoUri: asset.peraMetadata?.logo ?? undefined,
                logoSvg: asset.peraMetadata?.logoSvg ?? undefined,
                balance,
                decimals: asset.decimals,
                fiatValue,
            },
            'asset',
        )
        navigation.navigate('Send', { screen: 'Recipient' })
    }, [navigation, asset, assetId, chainId, balance, fiatValue])
    const goToReceive = useCallback(() => {
        navigation.navigate('Receive', { chainId })
    }, [navigation, chainId])
    const openTransaction = useCallback(
        (row: ActivityRowModel) => {
            navigation.navigate('TransactionDetail', {
                chainId: row.chainId,
                txId: row.txId,
                assetId,
            })
        },
        [navigation, assetId],
    )

    return {
        asset: asset ?? null,
        balance,
        fiatValue,
        currency: preferredCurrency,
        isLoading: isAssetPending || isHoldingPending,
        isRefreshing,
        refresh,
        activity,
        goBack: navigation.goBack,
        goToSend,
        goToReceive,
        openTransaction,
    }
}
