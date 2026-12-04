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

import { FlashList } from '@shopify/flash-list'
import { useRoute, type RouteProp } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { UIScreen } from '@components/core'
import { ActivityFeeds, ActivityRow, ActivityStandIn } from '@modules/activity'
import type { MainStackParamList } from '@navigation/types'
import { useT } from '../../../../i18n'
import { AssetDetailHeader } from '../../components/AssetDetailHeader'
import { useStyles } from './styles'
import { useAssetDetailScreen } from './useAssetDetailScreen'

export const AssetDetailScreen = () => {
    const t = useT()
    const { bottom } = useSafeAreaInsets()
    const styles = useStyles({ bottomInset: bottom })
    const { params } = useRoute<RouteProp<MainStackParamList, 'AssetDetail'>>()
    const {
        asset,
        balance,
        fiatValue,
        currency,
        isLoading,
        isRefreshing,
        refresh,
        activity,
        goBack,
        goToSend,
        goToReceive,
        openTransaction,
    } = useAssetDetailScreen(params.assetId, params.chainId)
    const symbol = asset?.unitName ?? ''

    return (
        <UIScreen
            title={symbol || asset?.name || ''}
            onBack={goBack}
            backLabel={t('common.back')}
            hasContentPadding={false}
        >
            <ActivityFeeds feeds={activity.feeds} />
            <FlashList
                data={activity.rows}
                keyExtractor={row => row.key}
                renderItem={({ item }) => (
                    <ActivityRow
                        row={item}
                        onPress={openTransaction}
                    />
                )}
                contentContainerStyle={styles.list}
                ListHeaderComponent={
                    <AssetDetailHeader
                        assetId={params.assetId}
                        chainId={params.chainId}
                        asset={asset}
                        balance={balance}
                        fiatValue={fiatValue}
                        currency={currency}
                        isLoading={isLoading}
                        onSend={goToSend}
                        onReceive={goToReceive}
                    />
                }
                ListEmptyComponent={
                    activity.listState === 'rows' ? null : (
                        <ActivityStandIn
                            state={activity.listState}
                            onRetry={activity.retry}
                            onSearchOlder={activity.searchOlder}
                        />
                    )
                }
                ListFooterComponent={
                    activity.listState === 'rows' && activity.isSearchPaused ? (
                        <ActivityStandIn
                            state='search-older'
                            onRetry={activity.retry}
                            onSearchOlder={activity.searchOlder}
                        />
                    ) : null
                }
                onEndReached={activity.fetchMore}
                refreshing={isRefreshing}
                onRefresh={refresh}
            />
        </UIScreen>
    )
}
