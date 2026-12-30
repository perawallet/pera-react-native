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

import { PWButton, PWRoundIcon, PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'

export type UncheckedSiteWarningProps = {
    /** The punycode form: the user judges the site by its name alone. */
    host: string
    onReject: () => void
    onContinue: () => void
}

export const UncheckedSiteWarning = ({
    host,
    onReject,
    onContinue,
}: UncheckedSiteWarningProps) => {
    const styles = useStyles()
    const { t } = useLanguage()

    return (
        <PWView
            style={styles.container}
            testID='site_unchecked_warning'
        >
            <PWView style={styles.content}>
                <PWRoundIcon
                    icon='info'
                    size='xl'
                    variant='helper'
                />
                <PWText
                    variant='h3'
                    style={styles.title}
                >
                    {t('site_safety.unchecked.title')}
                </PWText>
                <PWText
                    variant='bodySemibold'
                    style={styles.host}
                    testID='site_unchecked_host'
                >
                    {host}
                </PWText>
                <PWText style={styles.body}>
                    {t('site_safety.unchecked.body')}
                </PWText>
            </PWView>
            <PWView style={styles.actions}>
                <PWButton
                    title={t('site_safety.unchecked.continue')}
                    variant='secondary'
                    onPress={onContinue}
                    testID='site_unchecked_continue'
                />
                <PWButton
                    title={t('site_safety.unchecked.reject')}
                    variant='primary'
                    onPress={onReject}
                    testID='site_unchecked_reject'
                />
            </PWView>
        </PWView>
    )
}
