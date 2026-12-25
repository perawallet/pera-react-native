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

import { useCallback } from 'react'
import { PWInfoView, PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import type { PromptViewProps } from '@modules/prompts/models'
import { useStyles } from './styles'
import { useEarlierKeystorePromptActions } from './useEarlierKeystorePromptActions'

export const EARLIER_KEYSTORE_PROMPT_ID = 'earlier_keystore_prompt'

/** Offers the way back once the key of a wallet that was given up on reads again. */
export const EarlierKeystorePrompt = ({ onHide }: PromptViewProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const { isReturning, hasFailed, returnToEarlierWallets } =
        useEarlierKeystorePromptActions()

    const handleLater = useCallback(
        () => onHide(EARLIER_KEYSTORE_PROMPT_ID),
        [onHide],
    )

    return (
        <PWView
            style={styles.container}
            testID='earlier_keystore_prompt'
        >
            <PWInfoView
                title={t('prompts.earlier_keystore.title')}
                body={t('prompts.earlier_keystore.body')}
                footerExtras={
                    hasFailed && (
                        <PWText
                            variant='caption'
                            style={styles.failedText}
                        >
                            {t('prompts.earlier_keystore.failed')}
                        </PWText>
                    )
                }
                primaryAction={{
                    label: t('prompts.earlier_keystore.action'),
                    onPress: () => void returnToEarlierWallets(),
                    isLoading: isReturning,
                    testID: 'earlier_keystore_prompt_return_button',
                }}
                secondaryAction={{
                    label: t('prompts.earlier_keystore.later'),
                    onPress: handleLater,
                    isDisabled: isReturning,
                    testID: 'earlier_keystore_prompt_later_button',
                }}
            />
        </PWView>
    )
}
