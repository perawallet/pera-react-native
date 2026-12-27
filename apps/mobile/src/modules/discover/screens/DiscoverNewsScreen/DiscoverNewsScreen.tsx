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

import {
    PWButton,
    PWFlatList,
    PWRefreshControl,
    PWScreen,
    PWSkeleton,
    PWView,
} from '@components/core'
import { EmptyState } from '@components/EmptyState'
import { EmptyView } from '@components/EmptyView'
import { OfflineTolerantView } from '@components/OfflineTolerantView'
import { useLanguage } from '@hooks/useLanguage'
import { NewsCard } from '../../components/NewsCard'
import type { DiscoverNewsCardItem } from '../DiscoverHomeScreen/useDiscoverHomeScreen'
import { useDiscoverNewsScreen } from './useDiscoverNewsScreen'
import { useStyles } from './styles'

const SKELETON_CARD_COUNT = 3
// lanekeep-ignore-next-line pera/no-numeric-sizes reason: card placeholder height, about a banner plus its title
const SKELETON_CARD_HEIGHT = 240

export const DiscoverNewsScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const screen = useDiscoverNewsScreen()

    const renderCard = ({ item }: { item: DiscoverNewsCardItem }) => (
        <NewsCard
            title={item.title}
            banner={item.banner}
            dateDisplay={item.dateDisplay}
            showReadAction
            onPress={() => screen.openNewsItem(item)}
            testID={`discover_news_card_${item.id}`}
        />
    )

    const renderEmpty = () => {
        if (screen.isLoading) {
            return (
                <PWView
                    style={styles.skeleton}
                    testID='discover_news_loading'
                >
                    {Array.from({ length: SKELETON_CARD_COUNT }, (_, i) => (
                        <PWSkeleton
                            key={i}
                            height={SKELETON_CARD_HEIGHT}
                        />
                    ))}
                </PWView>
            )
        }
        if (screen.isError) {
            return (
                <EmptyView
                    body={t('discover.news.list_failure')}
                    style={styles.empty}
                    testID='discover_news_error'
                    button={
                        <PWButton
                            variant='secondary'
                            title={t('common.retry.label')}
                            onPress={screen.retry}
                            testID='discover_news_retry'
                        />
                    }
                />
            )
        }
        return (
            <EmptyState
                visual='search'
                placement='screen'
                title={t('discover.search.no_results')}
                body={t('discover.search.no_results_body')}
                testID='discover_news_empty'
            />
        )
    }

    return (
        <PWScreen
            scroll='never'
            testID='discover_news_screen'
        >
            <PWFlatList
                data={screen.items}
                renderItem={renderCard}
                keyExtractor={item => item.id}
                cardLayout
                ListEmptyComponent={
                    <OfflineTolerantView
                        isOffline={screen.isOffline}
                        onRetry={screen.retry}
                        offlineTestID='discover_news_offline'
                        style={styles.empty}
                    >
                        {renderEmpty()}
                    </OfflineTolerantView>
                }
                refreshControl={
                    <PWRefreshControl
                        isRefreshing={screen.isRefreshing}
                        onRefresh={() => {
                            void screen.refresh()
                        }}
                    />
                }
            />
        </PWScreen>
    )
}
