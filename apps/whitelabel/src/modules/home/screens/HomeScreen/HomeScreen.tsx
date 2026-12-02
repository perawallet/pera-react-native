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
import { UIEmptyState, UIIcon, UIScreen, UIView } from '@components/core'
import { BackupReminderBanner } from '@modules/backup'
import {
    HoldingRow,
    HoldingRowSkeleton,
    PortfolioHeader,
} from '@modules/portfolio'
import { BrandLogo } from '../../../../brand'
import { useT } from '../../../../i18n'
import { SKELETON_ROW_KEYS } from './constants'
import { useStyles } from './styles'
import { useHomeScreen } from './useHomeScreen'

export const HomeScreen = () => {
    const t = useT()
    const { bottom } = useSafeAreaInsets()
    const styles = useStyles({ bottomInset: bottom })
    const { portfolio, goToSend, goToReceive } = useHomeScreen()

    return (
        <UIScreen
            headerLeft={<BrandLogo size='sm' />}
            headerRight={<UIIcon name='settings' />}
            hasContentPadding={false}
        >
            <FlashList
                data={portfolio.holdings}
                keyExtractor={holding => holding.key}
                renderItem={({ item }) => (
                    <HoldingRow
                        holding={item}
                        currency={portfolio.currency}
                    />
                )}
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
                ListEmptyComponent={
                    portfolio.isLoading ? (
                        <>
                            {SKELETON_ROW_KEYS.map(key => (
                                <HoldingRowSkeleton key={key} />
                            ))}
                        </>
                    ) : (
                        <UIEmptyState
                            icon='arrow-down-left'
                            title={t('portfolio.empty_title')}
                            actionLabel={t('portfolio.receive')}
                            onAction={goToReceive}
                        />
                    )
                }
                refreshing={portfolio.isRefreshing}
                onRefresh={portfolio.refetch}
            />
        </UIScreen>
    )
}
