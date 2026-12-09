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

import React from 'react'
import { PWButton, PWInput, PWScreen, PWView } from '@components/core'
import { ScreenHeader } from '@components/ScreenHeader'
import { useLanguage } from '@hooks/useLanguage'
import { usePqEnterpriseConnectScreen } from './usePqEnterpriseConnectScreen'
import { useStyles } from './styles'

export const PqEnterpriseConnectScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const screen = usePqEnterpriseConnectScreen()
    const isInvitation = screen.mode === 'invitation'

    return (
        <PWScreen
            footer={
                <PWButton
                    testID='pq_enterprise_connect_button'
                    variant='primary'
                    title={t(
                        isInvitation
                            ? 'pq_enterprise.connect.join_button'
                            : 'pq_enterprise.connect.create_button',
                    )}
                    onPress={() => void screen.handleConnect()}
                    isDisabled={!screen.canConnect}
                    isLoading={screen.isConnecting}
                />
            }
        >
            <ScreenHeader
                title={t('pq_enterprise.connect.title')}
                description={t(
                    isInvitation
                        ? 'pq_enterprise.connect.join_description'
                        : 'pq_enterprise.connect.create_description',
                )}
            />
            <PWView style={styles.fields}>
                {isInvitation ? (
                    <PWInput
                        testID='pq_enterprise_invitation_input'
                        label={t('pq_enterprise.connect.invitation_label')}
                        placeholder={t(
                            'pq_enterprise.connect.invitation_placeholder',
                        )}
                        value={screen.invitation}
                        onChangeText={screen.setInvitation}
                        autoCapitalize='none'
                        autoCorrect={false}
                    />
                ) : (
                    <>
                        <PWInput
                            testID='pq_enterprise_workspace_input'
                            label={t('pq_enterprise.connect.workspace_label')}
                            value={screen.workspaceName}
                            onChangeText={screen.setWorkspaceName}
                        />
                        <PWInput
                            testID='pq_enterprise_name_input'
                            label={t('pq_enterprise.connect.name_label')}
                            value={screen.adminName}
                            onChangeText={screen.setAdminName}
                        />
                        <PWInput
                            testID='pq_enterprise_email_input'
                            label={t('pq_enterprise.connect.email_label')}
                            value={screen.adminEmail}
                            onChangeText={screen.setAdminEmail}
                            keyboardType='email-address'
                            autoCapitalize='none'
                            autoCorrect={false}
                        />
                    </>
                )}
                <PWInput
                    testID='pq_enterprise_api_url_input'
                    label={t('pq_enterprise.connect.api_url_label')}
                    value={screen.apiUrl}
                    onChangeText={screen.setApiUrl}
                    keyboardType='url'
                    autoCapitalize='none'
                    autoCorrect={false}
                />
                <PWInput
                    testID='pq_enterprise_origin_input'
                    label={t('pq_enterprise.connect.origin_label')}
                    value={screen.origin}
                    onChangeText={screen.setOrigin}
                    keyboardType='url'
                    autoCapitalize='none'
                    autoCorrect={false}
                />
                <PWButton
                    testID='pq_enterprise_toggle_mode_button'
                    variant='link'
                    title={t(
                        isInvitation
                            ? 'pq_enterprise.connect.switch_to_create'
                            : 'pq_enterprise.connect.switch_to_join',
                    )}
                    onPress={screen.handleToggleMode}
                />
            </PWView>
        </PWScreen>
    )
}
