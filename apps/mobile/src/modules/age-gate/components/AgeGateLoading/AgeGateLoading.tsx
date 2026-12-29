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

import { useTranslation } from 'react-i18next'

import { PWButton, PWLoadingIndicator, PWText, PWView } from '@components/core'
import { useStyles } from './styles'

type AgeGateLoadingProps = {
    onRetry?: () => void
}

// Shown while the platform age check (or self-declaration) is in flight. The
// native age sheet can take a few seconds to appear on iOS, so this stands in
// for the restricted fallback until a decision is reached. Uses PWLoadingIndicator
// directly rather than LoadingView so the spinner and label stay grouped and
// centered (LoadingView's circle variant fills its parent with flex: 1, which
// pushes the label to the bottom of the screen).
export const AgeGateLoading = ({ onRetry }: AgeGateLoadingProps) => {
    const { t } = useTranslation()
    const styles = useStyles()

    return (
        <PWView
            style={styles.container}
            testID='age-gate-loading'
        >
            <PWLoadingIndicator size='lg' />
            <PWText
                variant='body'
                style={styles.label}
            >
                {t('age_gate.loading.title')}
            </PWText>
            {onRetry && (
                <PWButton
                    variant='primary'
                    testID='age-gate-loading-retry'
                    title={t('age_gate.restricted.retry')}
                    onPress={onRetry}
                />
            )}
        </PWView>
    )
}
