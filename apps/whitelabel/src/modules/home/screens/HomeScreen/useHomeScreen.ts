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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
    useActivity,
    type ActivityRowModel,
    type UseActivityResult,
} from '@modules/activity'
import {
    usePortfolio,
    type HoldingRowModel,
    type UsePortfolioResult,
} from '@modules/portfolio'
import type { MainStackParamList } from '@navigation/types'
import { SKELETON_ROW_KEYS } from './constants'

/** One list holds both sections, so nothing nests a scroll view. */
export type HomeListItem =
    | { kind: 'holding'; key: string; holding: HoldingRowModel }
    | { kind: 'holdings-empty'; key: string }
    | { kind: 'activity-title'; key: string }
    | { kind: 'activity'; key: string; row: ActivityRowModel }
    | { kind: 'activity-empty'; key: string }
    | { kind: 'skeleton'; key: string }

export type UseHomeScreenResult = {
    portfolio: UsePortfolioResult
    activity: UseActivityResult
    items: HomeListItem[]
    goToSend: () => void
    goToReceive: () => void
    openAsset: (holding: HoldingRowModel) => void
    openTransaction: (row: ActivityRowModel) => void
}

// Rows once loaded; skeletons while the first read runs; then the empty state.
const sectionItems = (
    section: string,
    rows: HomeListItem[],
    isLoading: boolean,
    empty: HomeListItem,
): HomeListItem[] => {
    if (rows.length > 0) return rows
    if (!isLoading) return [empty]
    return SKELETON_ROW_KEYS.map(key => ({
        kind: 'skeleton',
        key: `${section}-skeleton-${key}`,
    }))
}

export const useHomeScreen = (): UseHomeScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<MainStackParamList>>()
    const portfolio = usePortfolio()
    const activity = useActivity({})

    const items = useMemo<HomeListItem[]>(() => {
        const holdings = sectionItems(
            'holdings',
            portfolio.holdings.map(holding => ({
                kind: 'holding',
                key: `holding-${holding.key}`,
                holding,
            })),
            portfolio.isLoading,
            { kind: 'holdings-empty', key: 'holdings-empty' },
        )
        const rows = sectionItems(
            'activity',
            activity.rows.map(row => ({
                kind: 'activity',
                key: `activity-${row.key}`,
                row,
            })),
            activity.isLoading,
            { kind: 'activity-empty', key: 'activity-empty' },
        )
        return [
            ...holdings,
            { kind: 'activity-title', key: 'activity-title' },
            ...rows,
        ]
    }, [
        portfolio.holdings,
        portfolio.isLoading,
        activity.rows,
        activity.isLoading,
    ])

    const goToSend = useCallback(() => {
        navigation.navigate('Send', { screen: 'SelectAsset' })
    }, [navigation])

    const goToReceive = useCallback(() => {
        navigation.navigate('Receive', {})
    }, [navigation])

    const openAsset = useCallback(
        ({ assetId, chainId }: HoldingRowModel) => {
            navigation.navigate('AssetDetail', { assetId, chainId })
        },
        [navigation],
    )

    const openTransaction = useCallback(
        ({ chainId, txId }: ActivityRowModel) => {
            navigation.navigate('TransactionDetail', { chainId, txId })
        },
        [navigation],
    )

    return {
        portfolio,
        activity,
        items,
        goToSend,
        goToReceive,
        openAsset,
        openTransaction,
    }
}
