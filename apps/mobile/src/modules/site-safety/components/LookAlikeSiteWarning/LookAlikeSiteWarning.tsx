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

import { useState } from 'react'
import type { ImpersonationTarget } from '@perawallet/wallet-core-site-safety'
import {
    PWButton,
    PWCheckbox,
    PWRoundIcon,
    PWText,
    PWView,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'

export type LookAlikeSiteWarningProps = {
    host: string
    imitates: ImpersonationTarget
    /** The list of unsafe sites couldn't be read, so this one may be on it. */
    isListUnread: boolean
    onReject: () => void
    onContinue: () => void
}

export const LookAlikeSiteWarning = ({
    host,
    imitates,
    isListUnread,
    onReject,
    onContinue,
}: LookAlikeSiteWarningProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const [isAcknowledged, setIsAcknowledged] = useState(false)

    const handleToggleAcknowledged = (): void => {
        setIsAcknowledged(previous => !previous)
    }

    return (
        <PWView
            style={styles.container}
            testID='site_look_alike_warning'
        >
            <PWView style={styles.content}>
                <PWRoundIcon
                    icon='shield-warning'
                    size='xl'
                    variant='error'
                />
                <PWText
                    variant='h3'
                    style={styles.title}
                >
                    {t('site_safety.look_alike.title')}
                </PWText>
                <PWText
                    variant='bodySemibold'
                    style={styles.host}
                    testID='site_look_alike_host'
                >
                    {host}
                </PWText>
                <PWText
                    style={styles.body}
                    testID='site_look_alike_body'
                >
                    {imitates.name === imitates.domain
                        ? t('site_safety.look_alike.body_domain', {
                              domain: imitates.domain,
                          })
                        : t('site_safety.look_alike.body', {
                              name: imitates.name,
                              domain: imitates.domain,
                          })}
                </PWText>
                {isListUnread && (
                    <PWText
                        style={styles.body}
                        testID='site_look_alike_list_unread'
                    >
                        {t('site_safety.look_alike.list_unread')}
                    </PWText>
                )}
            </PWView>
            <PWView style={styles.actions}>
                <PWCheckbox
                    label={
                        <PWText style={styles.acknowledgeLabel}>
                            {t('site_safety.look_alike.acknowledge', {
                                name: imitates.name,
                            })}
                        </PWText>
                    }
                    isChecked={isAcknowledged}
                    onPress={handleToggleAcknowledged}
                    style={styles.acknowledge}
                    testID='site_look_alike_acknowledge'
                />
                <PWButton
                    title={t('site_safety.look_alike.continue')}
                    variant='secondary'
                    isDisabled={!isAcknowledged}
                    onPress={onContinue}
                    testID='site_look_alike_continue'
                />
                <PWButton
                    title={t('site_safety.look_alike.reject')}
                    variant='primary'
                    onPress={onReject}
                    testID='site_look_alike_reject'
                />
            </PWView>
        </PWView>
    )
}
