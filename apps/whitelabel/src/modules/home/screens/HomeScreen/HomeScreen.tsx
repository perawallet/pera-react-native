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
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
    UIEmptyState,
    UIIconButton,
    UIScreen,
    UIText,
    UIView,
} from '@components/core'
import { ActivityFeeds, ActivityRow, ActivityStandIn } from '@modules/activity'
import { BackupReminderBanner } from '@modules/backup'
import {
    HoldingRow,
    HoldingRowSkeleton,
    PortfolioHeader,
} from '@modules/portfolio'
import { BrandLogo } from '../../../../brand'
import { useT } from '../../../../i18n'
import { useStyles } from './styles'
import { useHomeScreen, type HomeListItem } from './useHomeScreen'

const STAND_IN_STATE = {
    'activity-empty': 'empty',
    'activity-failed': 'failed',
    'activity-search-older': 'search-older',
} as const

export const HomeScreen = () => {
    const t = useT()
    const { bottom } = useSafeAreaInsets()
    const styles = useStyles({ bottomInset: bottom })
    const {
        portfolio,
        activity,
        items,
        goToSend,
        goToReceive,
        goToSettings,
        openAsset,
        openTransaction,
    } = useHomeScreen()

    const renderItem = ({ item }: { item: HomeListItem }) => {
        switch (item.kind) {
            case 'holding': {
                return (
                    <HoldingRow
                        holding={item.holding}
                        currency={portfolio.currency}
                        onPress={openAsset}
                    />
                )
            }
            case 'holdings-empty': {
                return (
                    <UIEmptyState
                        icon='arrow-down-left'
                        title={t('portfolio.empty_title')}
                        actionLabel={t('portfolio.receive')}
                        onAction={goToReceive}
                    />
                )
            }
            case 'activity-title': {
                return (
                    <UIView style={styles.sectionTitle}>
                        <UIText variant='heading'>{t('activity.title')}</UIText>
                    </UIView>
                )
            }
            case 'activity': {
                return (
                    <ActivityRow
                        row={item.row}
                        onPress={openTransaction}
                    />
                )
            }
            case 'activity-empty':
            case 'activity-failed':
            case 'activity-search-older': {
                return (
                    <ActivityStandIn
                        state={STAND_IN_STATE[item.kind]}
                        onRetry={activity.retry}
                        onSearchOlder={activity.searchOlder}
                    />
                )
            }
            case 'skeleton': {
                return <HoldingRowSkeleton />
            }
        }
    }

    return (
        <UIScreen
            headerLeft={<BrandLogo size='sm' />}
            headerRight={
                <UIIconButton
                    icon='settings'
                    onPress={goToSettings}
                    accessibilityLabel={t('settings.title')}
                    testID='home-settings'
                />
            }
            hasContentPadding={false}
        >
            <ActivityFeeds feeds={activity.feeds} />
            <FlashList
                data={items}
                keyExtractor={item => item.key}
                getItemType={item => item.kind}
                renderItem={renderItem}
                contentContainerStyle={styles.list}
                ListHeaderComponent={
                    <UIView style={styles.header}>
                        <BackupReminderBanner />
                        <PortfolioHeader
                            totalFiat={portfolio.totalFiat}
                            isTotalPartial={portfolio.isTotalPartial}
                            hasFiatTotal={portfolio.hasFiatTotal}
                            currency={portfolio.currency}
                            isLoading={portfolio.isLoading}
                            onSend={goToSend}
                            onReceive={goToReceive}
                        />
                    </UIView>
                }
                onEndReached={activity.fetchMore}
                refreshing={portfolio.isRefreshing}
                onRefresh={portfolio.refetch}
            />
        </UIScreen>
    )
}
