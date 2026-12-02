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
import { Linking } from 'react-native'
import {
    useNavigation,
    useRoute,
    type RouteProp,
} from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
    getChainDescriptor,
    useSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import {
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { MainStackParamList } from '@navigation/types'
import type { HistoryFeedProps } from '../../hooks/useMergedTransactionHistoryRows'
import { useActivity, type ActivityRowModel } from '../../hooks/useActivity'

export type UseTransactionDetailScreenResult = {
    row: Nullable<ActivityRowModel>
    isLoading: boolean
    feeds: HistoryFeedProps[]
    /** Unset on a network without an explorer. */
    openExplorer: Optional<() => void>
    goBack: () => void
}

export const useTransactionDetailScreen =
    (): UseTransactionDetailScreenResult => {
        const navigation =
            useNavigation<NativeStackNavigationProp<MainStackParamList>>()
        const { params } =
            useRoute<RouteProp<MainStackParamList, 'TransactionDetail'>>()
        const { chainId, txId, assetId } = params
        const scope = useSelectedScope(chainId)
        // The history the row was listed in is already loaded, so it reads from cache.
        const { rows, isLoading, feeds } = useActivity({ chainId, assetId })
        const row = useMemo(
            () => rows.find(entry => entry.txId === txId) ?? null,
            [rows, txId],
        )

        const explorerUrl = getChainDescriptor(chainId).explorer.transactionUrl(
            scope.networkId,
            txId,
        )
        const openExplorer = useCallback(() => {
            if (!explorerUrl) return
            // oxlint-disable-next-line pera/no-unvalidated-open-url -- built by the chain descriptor from build config
            Linking.openURL(explorerUrl).catch(error => {
                logger.warn('Unable to open the explorer', { error })
            })
        }, [explorerUrl])

        return {
            row,
            isLoading: isLoading && !row,
            feeds,
            openExplorer: explorerUrl ? openExplorer : undefined,
            goBack: navigation.goBack,
        }
    }
