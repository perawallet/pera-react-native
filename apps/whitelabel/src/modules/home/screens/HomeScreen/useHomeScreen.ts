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
import { useSendStore } from '@modules/send'
import type { MainStackParamList } from '@navigation/types'
import { SKELETON_ROW_KEYS } from './constants'

/** One list holds both sections, so nothing nests a scroll view. */
export type HomeListItem =
    | { kind: 'holding'; key: string; holding: HoldingRowModel }
    | { kind: 'holdings-empty'; key: string }
    | { kind: 'activity-title'; key: string }
    | { kind: 'activity'; key: string; row: ActivityRowModel }
    | { kind: 'activity-empty'; key: string }
    | { kind: 'activity-failed'; key: string }
    | { kind: 'activity-search-older'; key: string }
    | { kind: 'skeleton'; key: string }

export type UseHomeScreenResult = {
    portfolio: UsePortfolioResult
    activity: UseActivityResult
    items: HomeListItem[]
    goToSend: () => void
    goToReceive: () => void
    goToSettings: () => void
    openAsset: (holding: HoldingRowModel) => void
    openTransaction: (row: ActivityRowModel) => void
}

const skeletonsFor = (section: string): HomeListItem[] =>
    SKELETON_ROW_KEYS.map(key => ({
        kind: 'skeleton',
        key: `${section}-skeleton-${key}`,
    }))

const holdingItems = (
    holdings: HoldingRowModel[],
    isLoading: boolean,
): HomeListItem[] => {
    if (holdings.length > 0) {
        return holdings.map(holding => ({
            kind: 'holding',
            key: `holding-${holding.key}`,
            holding,
        }))
    }
    if (isLoading) return skeletonsFor('holdings')
    return [{ kind: 'holdings-empty', key: 'holdings-empty' }]
}

// Each stand-in is its own kind, so a recycled cell never keeps a state it left.
const ACTIVITY_STAND_INS = {
    failed: { kind: 'activity-failed', key: 'activity-failed' },
    'search-older': {
        kind: 'activity-search-older',
        key: 'activity-search-older',
    },
    empty: { kind: 'activity-empty', key: 'activity-empty' },
} as const satisfies Record<string, HomeListItem>

const activityItems = (
    rows: ActivityRowModel[],
    listState: UseActivityResult['listState'],
    isSearchPaused: boolean,
): HomeListItem[] => {
    if (listState === 'loading') return skeletonsFor('activity')
    if (listState !== 'rows') return [ACTIVITY_STAND_INS[listState]]
    return [
        ...rows.map((row): HomeListItem => ({
            kind: 'activity',
            key: `activity-${row.key}`,
            row,
        })),
        ...(isSearchPaused ? [ACTIVITY_STAND_INS['search-older']] : []),
    ]
}

export const useHomeScreen = (): UseHomeScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<MainStackParamList>>()
    const portfolio = usePortfolio()
    const activity = useActivity({})

    const items = useMemo<HomeListItem[]>(
        () => [
            ...holdingItems(portfolio.holdings, portfolio.isLoading),
            { kind: 'activity-title', key: 'activity-title' },
            ...activityItems(
                activity.rows,
                activity.listState,
                activity.isSearchPaused,
            ),
        ],
        [
            portfolio.holdings,
            portfolio.isLoading,
            activity.rows,
            activity.listState,
            activity.isSearchPaused,
        ],
    )

    const goToSend = useCallback(() => {
        useSendStore.getState().resetState()
        navigation.navigate('Send', { screen: 'SelectAsset' })
    }, [navigation])

    const goToReceive = useCallback(() => {
        navigation.navigate('Receive', {})
    }, [navigation])

    const goToSettings = useCallback(() => {
        navigation.navigate('Settings')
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
        goToSettings,
        openAsset,
        openTransaction,
    }
}
