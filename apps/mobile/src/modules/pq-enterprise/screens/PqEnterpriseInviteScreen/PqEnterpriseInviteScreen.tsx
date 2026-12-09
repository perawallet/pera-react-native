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
    PWInput,
    PWInputLabel,
    PWRadioButton,
    PWScreen,
    PWText,
    PWView,
} from '@components/core'
import { ScreenHeader } from '@components/ScreenHeader'
import { useLanguage } from '@hooks/useLanguage'
import { usePqEnterpriseInviteScreen } from './usePqEnterpriseInviteScreen'
import { useStyles } from './styles'

export const PqEnterpriseInviteScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const screen = usePqEnterpriseInviteScreen()
    const { invitation } = screen

    if (invitation) {
        return (
            <PWScreen
                footer={
                    <PWButton
                        testID='pq_enterprise_invite_done_button'
                        variant='primary'
                        title={t('pq_enterprise.invite.done_button')}
                        onPress={screen.handleDone}
                    />
                }
            >
                <ScreenHeader
                    title={t('pq_enterprise.invite.link_title')}
                    description={t('pq_enterprise.invite.link_body', {
                        name: screen.name.trim(),
                        time: new Date(invitation.expiresAt).toLocaleString(),
                    })}
                />
                <PWView style={styles.linkCard}>
                    <PWText
                        variant='body'
                        selectable
                        testID='pq_enterprise_invite_link'
                    >
                        {invitation.link}
                    </PWText>
                </PWView>
                <PWView style={styles.row}>
                    <PWButton
                        testID='pq_enterprise_invite_copy_button'
                        variant='secondary'
                        title={t('pq_enterprise.invite.copy_button')}
                        onPress={screen.handleCopy}
                        style={styles.flex}
                    />
                    <PWButton
                        testID='pq_enterprise_invite_share_button'
                        variant='secondary'
                        title={t('pq_enterprise.invite.share_button')}
                        onPress={screen.handleShare}
                        style={styles.flex}
                    />
                </PWView>
            </PWScreen>
        )
    }

    return (
        <PWScreen
            footer={
                <PWButton
                    testID='pq_enterprise_invite_button'
                    variant='primary'
                    title={t('pq_enterprise.invite.invite_button')}
                    onPress={() => void screen.handleInvite()}
                    isDisabled={!screen.canInvite}
                    isLoading={screen.isInviting}
                />
            }
        >
            <ScreenHeader
                title={t('pq_enterprise.invite.title')}
                description={t('pq_enterprise.invite.description')}
            />
            <PWView style={styles.fields}>
                <PWInput
                    testID='pq_enterprise_invite_name_input'
                    label={t('pq_enterprise.invite.name_label')}
                    value={screen.name}
                    onChangeText={screen.setName}
                />
                <PWInput
                    testID='pq_enterprise_invite_email_input'
                    label={t('pq_enterprise.invite.email_label')}
                    value={screen.email}
                    onChangeText={screen.setEmail}
                    keyboardType='email-address'
                    autoCapitalize='none'
                    autoCorrect={false}
                />
                <PWView>
                    <PWInputLabel>
                        {t('pq_enterprise.invite.role_label')}
                    </PWInputLabel>
                    {screen.roleOptions.map(option => (
                        <PWRadioButton
                            key={option.role}
                            testID={`pq_enterprise_invite_role_${option.role}`}
                            title={option.label}
                            isSelected={screen.role === option.role}
                            onPress={() => screen.setRole(option.role)}
                        />
                    ))}
                </PWView>
            </PWView>
        </PWScreen>
    )
}
