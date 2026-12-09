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

import { Fragment } from 'react'
import { UIBanner, UIButton, UIScreen, UIText } from '@components/core'
import { useT } from '../../../../i18n'
import {
    useVerifyPhraseScreen,
    type VerifyPhraseFlow,
} from './useVerifyPhraseScreen'

export type VerifyPhraseScreenProps = {
    flow: VerifyPhraseFlow
}

export const VerifyPhraseScreen = ({ flow }: VerifyPhraseScreenProps) => {
    const t = useT()
    const {
        questions,
        select,
        isComplete,
        submit,
        hasError,
        retry,
        isLoading,
        hasReadError,
        reload,
    } = useVerifyPhraseScreen(flow)

    return (
        <UIScreen
            isScrollable
            footer={
                <UIButton
                    title={t('backup.verify_phrase.submit')}
                    onPress={submit}
                    isLoading={isLoading}
                    isDisabled={!isComplete}
                    testID='verify-phrase-submit'
                />
            }
        >
            <UIText variant='title'>{t('backup.verify_phrase.title')}</UIText>
            <UIText color='textSecondary'>
                {t('backup.verify_phrase.body')}
            </UIText>
            {hasReadError ? (
                <UIBanner
                    tone='negative'
                    title={t('backup.verify_phrase.read_error')}
                    actionLabel={t('common.try_again')}
                    onAction={reload}
                />
            ) : null}
            {hasError ? (
                <UIBanner
                    tone='negative'
                    title={t('backup.verify_phrase.wrong')}
                    actionLabel={t('common.try_again')}
                    onAction={retry}
                />
            ) : null}
            {questions.map((question, q) => (
                <Fragment key={question.position}>
                    <UIText variant='bodyStrong'>
                        {t('backup.verify_phrase.select_word', {
                            number: question.position + 1,
                        })}
                    </UIText>
                    {question.options.map((word, option) => (
                        <UIButton
                            key={word}
                            variant={
                                word === question.selectedWord
                                    ? 'primary'
                                    : 'secondary'
                            }
                            title={word}
                            onPress={() => select(q, option)}
                            testID={`verify-phrase-${q}-${option}`}
                        />
                    ))}
                </Fragment>
            ))}
        </UIScreen>
    )
}
