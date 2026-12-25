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

import { PWText, PWTouchableOpacity, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'

type CardBalanceUnavailableProps = {
    /** Swaps the error for the offline copy, which needs no retry. */
    isOffline: boolean
    onRetry: () => void
}

/** Says a card balance could not be read, under the amount placeholder. */
export const CardBalanceUnavailable = ({
    isOffline,
    onRetry,
}: CardBalanceUnavailableProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    return (
        <PWView
            style={styles.container}
            testID='card-balance-unavailable'
        >
            <PWText
                variant='body'
                style={styles.message}
            >
                {t(
                    isOffline
                        ? 'common.offline_refresh_body'
                        : 'peraCard.credits.error_body',
                )}
            </PWText>
            {!isOffline && (
                <PWTouchableOpacity
                    onPress={onRetry}
                    hitSlop={8}
                    testID='card-balance-retry'
                >
                    <PWText variant='link'>
                        {t('peraCard.credits.retry')}
                    </PWText>
                </PWTouchableOpacity>
            )}
        </PWView>
    )
}
