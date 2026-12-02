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
import { getInitials } from '@perawallet/wallet-core-shared'
import {
    UIAvatar,
    UIButton,
    UIEmptyState,
    UIScreen,
    UIText,
    UIView,
} from '@components/core'
import { ActivityFeeds, ActivityRow } from '@modules/activity'
import {
    HoldingRowSkeleton,
    formatAssetBalance,
    formatFiatTotal,
} from '@modules/portfolio'
import type { MainStackParamList } from '@navigation/types'
import { useT } from '../../../../i18n'
import { SKELETON_ROW_KEYS } from './constants'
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
        activity,
        goBack,
        goToSend,
        goToReceive,
        openTransaction,
    } = useAssetDetailScreen(params.assetId, params.chainId)
    const symbol = asset?.unitName ?? ''
    const name = asset?.name || symbol || params.assetId

    return (
        <UIScreen
            title={symbol || name}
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
                    <UIView style={styles.header}>
                        <UIAvatar
                            uri={asset?.peraMetadata?.logo ?? undefined}
                            svgXml={asset?.peraMetadata?.logoSvg ?? undefined}
                            fallbackText={getInitials(symbol || name)}
                            size='lg'
                        />
                        <UIText color='textSecondary'>{name}</UIText>
                        <UIText
                            variant='display'
                            testID='asset-balance'
                        >
                            {formatAssetBalance(
                                balance,
                                asset?.decimals ?? 0,
                                symbol,
                            )}
                        </UIText>
                        <UIText color='textSecondary'>
                            {formatFiatTotal(fiatValue, currency)}
                        </UIText>
                        <UIView style={styles.actions}>
                            <UIView style={styles.action}>
                                <UIButton
                                    title={t('portfolio.send')}
                                    icon='arrow-up-right'
                                    onPress={goToSend}
                                    testID='asset-send'
                                />
                            </UIView>
                            <UIView style={styles.action}>
                                <UIButton
                                    variant='secondary'
                                    title={t('portfolio.receive')}
                                    icon='arrow-down-left'
                                    onPress={goToReceive}
                                    testID='asset-receive'
                                />
                            </UIView>
                        </UIView>
                        <UIView style={styles.sectionTitle}>
                            <UIText variant='heading'>
                                {t('activity.title')}
                            </UIText>
                        </UIView>
                    </UIView>
                }
                ListEmptyComponent={
                    activity.isLoading ? (
                        <>
                            {SKELETON_ROW_KEYS.map(key => (
                                <HoldingRowSkeleton key={key} />
                            ))}
                        </>
                    ) : (
                        <UIEmptyState
                            icon='arrow-down-left'
                            title={t(
                                activity.isLoadFailed
                                    ? 'activity.load_failed'
                                    : 'activity.empty_title',
                            )}
                            actionLabel={
                                activity.isLoadFailed
                                    ? t('common.try_again')
                                    : undefined
                            }
                            onAction={activity.retry}
                        />
                    )
                }
                onEndReached={activity.hasMore ? activity.fetchMore : undefined}
            />
        </UIScreen>
    )
}
