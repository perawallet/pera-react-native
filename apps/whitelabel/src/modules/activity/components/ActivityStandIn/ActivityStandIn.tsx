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

import { UIButton, UIEmptyState } from '@components/core'
import { HoldingRowSkeleton } from '@modules/portfolio'
import { useT } from '../../../../i18n'
import type { UseActivityResult } from '../../hooks/useActivity'
import { SKELETON_ROW_KEYS } from './constants'

export type ActivityStandInProps = {
    state: Exclude<UseActivityResult['listState'], 'rows'>
    onRetry: () => void
    onSearchOlder: () => void
}

/** What the activity list shows where it has no rows, or below them while a search is paused. */
export const ActivityStandIn = ({
    state,
    onRetry,
    onSearchOlder,
}: ActivityStandInProps) => {
    const t = useT()

    switch (state) {
        case 'loading': {
            return (
                <>
                    {SKELETON_ROW_KEYS.map(key => (
                        <HoldingRowSkeleton key={key} />
                    ))}
                </>
            )
        }
        case 'failed': {
            return (
                <UIEmptyState
                    icon='info'
                    title={t('activity.load_failed')}
                    actionLabel={t('common.try_again')}
                    onAction={onRetry}
                />
            )
        }
        case 'search-older': {
            return (
                <UIButton
                    variant='ghost'
                    title={t('activity.search_older')}
                    onPress={onSearchOlder}
                    testID='activity-search-older'
                />
            )
        }
        case 'empty': {
            return (
                <UIEmptyState
                    icon='arrow-down-left'
                    title={t('activity.empty_title')}
                />
            )
        }
    }
}
