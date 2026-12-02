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

import { UIBanner, UIButton, UIScreen, UIText } from '@components/core'
import { useT } from '../../../../i18n'
import { PhraseGrid } from '../../components/PhraseGrid'
import { useShowPhraseScreen, type ShowPhraseMode } from './useShowPhraseScreen'

export type ShowPhraseScreenProps = {
    mode: ShowPhraseMode
}

export const ShowPhraseScreen = ({ mode }: ShowPhraseScreenProps) => {
    const t = useT()
    const {
        wordIndices,
        isLoading,
        hasError,
        isPinGateResolved,
        onContinue,
        retry,
    } = useShowPhraseScreen(mode)

    if (!isPinGateResolved) return <UIScreen>{null}</UIScreen>

    return (
        <UIScreen
            isScrollable
            footer={
                <UIButton
                    title={
                        mode === 'onboarding'
                            ? t('backup.show_phrase.continue')
                            : t('backup.show_phrase.done')
                    }
                    onPress={onContinue}
                    // Closing from Settings always works; onboarding can't
                    // move on to the quiz without a phrase on screen.
                    isDisabled={
                        mode === 'onboarding' && (isLoading || hasError)
                    }
                    testID='show-phrase-continue'
                />
            }
        >
            <UIText variant='title'>{t('backup.show_phrase.title')}</UIText>
            <UIText color='textSecondary'>
                {t('backup.show_phrase.body')}
            </UIText>
            {hasError ? (
                <UIBanner
                    tone='negative'
                    title={t('backup.show_phrase.error')}
                    actionLabel={t('common.try_again')}
                    onAction={retry}
                />
            ) : (
                <PhraseGrid wordIndices={wordIndices} />
            )}
        </UIScreen>
    )
}
