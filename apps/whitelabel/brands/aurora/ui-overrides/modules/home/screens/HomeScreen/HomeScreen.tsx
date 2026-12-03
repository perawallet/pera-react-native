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
import { HoldingRowSkeleton } from '@modules/portfolio'
import { BrandLogo } from '@base/brand'
import { useT } from '@base/i18n'
import {
    useHomeScreen,
    type HomeListItem,
} from '@base/modules/home/screens/HomeScreen/useHomeScreen'
import { AuroraHero } from '../../../../../components/AuroraHero'
import { HoldingTile } from '../../../../../components/HoldingTile'
import { useStyles } from './styles'

const COLUMNS = 2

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

    // Activity is the last section, so the list's last item closes its card.
    const activityCellStyle = (index: number) =>
        index === items.length - 1
            ? [styles.activityCell, styles.activityCellLast]
            : styles.activityCell

    const renderItem = ({
        item,
        index,
    }: {
        item: HomeListItem
        index: number
    }) => {
        switch (item.kind) {
            case 'holding': {
                return (
                    <UIView style={styles.tileCell}>
                        <HoldingTile
                            holding={item.holding}
                            currency={portfolio.currency}
                            onPress={openAsset}
                        />
                    </UIView>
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
                    <UIView style={styles.activityTitle}>
                        <UIText variant='heading'>{t('activity.title')}</UIText>
                    </UIView>
                )
            }
            case 'activity': {
                return (
                    <UIView style={activityCellStyle(index)}>
                        <ActivityRow
                            row={item.row}
                            onPress={openTransaction}
                        />
                    </UIView>
                )
            }
            case 'activity-empty':
            case 'activity-failed':
            case 'activity-search-older': {
                return (
                    <UIView style={activityCellStyle(index)}>
                        <ActivityStandIn
                            state={STAND_IN_STATE[item.kind]}
                            onRetry={activity.retry}
                            onSearchOlder={activity.searchOlder}
                        />
                    </UIView>
                )
            }
            case 'skeleton': {
                return (
                    <UIView style={styles.tileCell}>
                        <HoldingRowSkeleton />
                    </UIView>
                )
            }
        }
    }

    return (
        <UIScreen
            headerLeft={
                <UIIconButton
                    icon='settings'
                    onPress={goToSettings}
                    accessibilityLabel={t('settings.title')}
                    testID='home-settings'
                />
            }
            headerRight={<BrandLogo size='sm' />}
            hasContentPadding={false}
        >
            <ActivityFeeds feeds={activity.feeds} />
            <FlashList
                data={items}
                numColumns={COLUMNS}
                overrideItemLayout={(layout, item) => {
                    layout.span = item.kind === 'holding' ? 1 : COLUMNS
                }}
                keyExtractor={item => item.key}
                getItemType={item => item.kind}
                renderItem={renderItem}
                contentContainerStyle={styles.list}
                ListHeaderComponent={
                    <UIView style={styles.header}>
                        <AuroraHero
                            portfolio={portfolio}
                            onSend={goToSend}
                            onReceive={goToReceive}
                        />
                        <BackupReminderBanner />
                    </UIView>
                }
                onEndReached={activity.fetchMore}
                refreshing={portfolio.isRefreshing}
                onRefresh={portfolio.refetch}
            />
        </UIScreen>
    )
}
