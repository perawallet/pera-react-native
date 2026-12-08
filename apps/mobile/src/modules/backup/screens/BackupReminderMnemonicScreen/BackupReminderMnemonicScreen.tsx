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

import { PWButton, PWScreen, PWText, PWView } from '@components/core'
import { LoadingView } from '@components/LoadingView'
import { PassphraseGrid } from '@components/PassphraseGrid'
import { ScreenHeader } from '@components/ScreenHeader'
import { useLanguage } from '@hooks/useLanguage'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import { useBackupReminderMnemonicScreen } from './useBackupReminderMnemonicScreen'
import { useStyles } from './styles'

const SCREEN_CAPTURE_TAG = 'backup-mnemonic'

export const BackupReminderMnemonicScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        wordIndices,
        isLoading,
        error,
        isPinGateResolved,
        isEntropyMissing,
        onContinue,
        onRestore,
    } = useBackupReminderMnemonicScreen()

    usePreventScreenCapture(SCREEN_CAPTURE_TAG)

    if (!isPinGateResolved) {
        return <PWView style={styles.root} />
    }

    if (isLoading) {
        return (
            <PWView style={styles.root}>
                <LoadingView
                    variant='circle'
                    size='sm'
                />
            </PWView>
        )
    }

    if (isEntropyMissing) {
        return (
            <PWView style={styles.root}>
                <PWView style={styles.errorBox}>
                    <PWText variant='h1'>
                        {t('restore_passphrase.unreadable_title')}
                    </PWText>
                    <PWText>{t('restore_passphrase.unreadable_body')}</PWText>
                    <PWButton
                        title={t('restore_passphrase.start_action')}
                        variant='primary'
                        onPress={onRestore}
                        testID='backup_mnemonic_restore'
                    />
                </PWView>
            </PWView>
        )
    }

    if (error) {
        return (
            <PWView style={styles.root}>
                <PWView style={styles.errorBox}>
                    <PWText variant='h1'>
                        {t('backup.mnemonic.error_title')}
                    </PWText>
                    <PWText>{t('backup.mnemonic.error_body')}</PWText>
                </PWView>
            </PWView>
        )
    }

    return (
        <PWScreen
            testID='backup_mnemonic_screen'
            footer={
                <PWButton
                    title={t('backup.mnemonic.cta_continue')}
                    variant='primary'
                    onPress={onContinue}
                    testID='backup_mnemonic_continue'
                />
            }
        >
            <PWView style={styles.scrollContent}>
                <ScreenHeader
                    title={t('backup.mnemonic.title')}
                    description={t('backup.mnemonic.body')}
                />
                <PassphraseGrid
                    wordIndices={wordIndices}
                    style={styles.grid}
                />
            </PWView>
        </PWScreen>
    )
}
