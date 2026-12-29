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
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { forgetKeystoreDamage } from '@perawallet/wallet-extension-provider'
import { PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import type { PromptViewProps } from '@modules/prompts/models'
import { PinEditView } from '@modules/security'
import { useStyles } from './styles'

export const PIN_REQUIRED_PROMPT_ID = 'pin_required_prompt'

export const PinRequiredPrompt = ({ onHide }: PromptViewProps) => {
    const insets = useSafeAreaInsets()
    const styles = useStyles(insets)
    const { t } = useLanguage()

    const handleSuccess = useCallback(() => {
        // Otherwise turning this PIN off before a relaunch asks for one again.
        forgetKeystoreDamage()
        onHide(PIN_REQUIRED_PROMPT_ID)
    }, [onHide])

    return (
        <PWView
            style={styles.container}
            testID='pin_required_prompt'
        >
            <PinEditView
                mode='setup'
                title={t('prompts.security.pin_required_title')}
                onSuccess={handleSuccess}
            />
        </PWView>
    )
}
