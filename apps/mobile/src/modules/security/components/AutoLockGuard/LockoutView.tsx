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
    PWView,
    PWText,
    PWIcon,
    PWButton,
    PWSlideToConfirm,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { formatTime } from '@perawallet/wallet-core-shared'
import { useLockoutViewStyles } from './styles'
import { useLockoutView } from './useLockoutView'

type LockoutViewProps = {
    remainingSeconds: number
    onResetData?: () => void | Promise<void>
}

export const LockoutView = ({
    remainingSeconds,
    onResetData,
}: LockoutViewProps) => {
    const styles = useLockoutViewStyles()
    const { t } = useLanguage()
    const {
        isConfirmingReset,
        isResetting,
        mayHaveUnimportedAccounts,
        requestReset,
        cancelReset,
        confirmReset,
    } = useLockoutView({ onResetData })

    if (isConfirmingReset) {
        return (
            <PWView
                style={styles.lockoutContainer}
                testID='security_lockout_confirm_view'
            >
                <PWView style={styles.lockoutContent}>
                    <PWView style={styles.lockoutIconContainer}>
                        <PWIcon
                            name='trash'
                            size='xl'
                            variant='white'
                        />
                    </PWView>
                    <PWText
                        variant='h3'
                        style={styles.lockoutTitle}
                    >
                        {t('security.lockout.confirm_title')}
                    </PWText>
                    <PWText
                        variant='body'
                        style={styles.lockoutSubtitle}
                    >
                        {t('security.lockout.confirm_message')}
                    </PWText>
                    {mayHaveUnimportedAccounts && (
                        <PWText
                            variant='body'
                            style={styles.lockoutSubtitle}
                            testID='security_lockout_unimported_warning'
                        >
                            {t('settings.main.remove_unimported_warning')}
                        </PWText>
                    )}
                    <PWText
                        variant='body'
                        style={styles.lockoutSubtitle}
                        testID='security_lockout_confirm_countdown'
                    >
                        {`${t('security.lockout.tryagain_in')} ${formatTime(remainingSeconds)}`}
                    </PWText>
                </PWView>
                <PWView style={styles.lockoutActions}>
                    <PWSlideToConfirm
                        title={t('security.lockout.confirm_slide')}
                        onConfirm={() => void confirmReset()}
                        isLoading={isResetting}
                        testID='security_lockout_confirm_slide'
                    />
                    <PWButton
                        variant='secondary'
                        title={t('common.cancel.label')}
                        isDisabled={isResetting}
                        onPress={cancelReset}
                        style={styles.cancelButton}
                        testID='security_lockout_cancel_button'
                    />
                </PWView>
            </PWView>
        )
    }

    return (
        <PWView
            style={styles.lockoutContainer}
            testID='security_lockout_view'
        >
            <PWView style={styles.lockoutContent}>
                <PWView style={styles.lockoutIconContainer}>
                    <PWIcon
                        name='locked'
                        size='xl'
                        variant='white'
                    />
                </PWView>
                <PWText
                    variant='h3'
                    style={styles.lockoutTitle}
                >
                    {t('security.lockout.title')}
                </PWText>
                <PWText
                    variant='body'
                    style={[styles.lockoutSubtitle, styles.divider]}
                >
                    {t('security.lockout.subtitle')}
                </PWText>
                <PWText
                    variant='body'
                    style={styles.lockoutSubtitle}
                >
                    {t('security.lockout.tryagain_in')}
                </PWText>
                <PWText
                    variant='h1'
                    testID='security_lockout_countdown'
                >
                    {formatTime(remainingSeconds)}
                </PWText>
            </PWView>

            {onResetData && (
                <PWView style={styles.lockoutActions}>
                    <PWButton
                        variant='secondary'
                        title={t('security.lockout.reset_button')}
                        onPress={requestReset}
                        testID='security_lockout_reset_button'
                    />
                </PWView>
            )}
        </PWView>
    )
}
