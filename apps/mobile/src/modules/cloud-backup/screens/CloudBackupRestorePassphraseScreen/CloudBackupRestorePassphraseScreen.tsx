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

import { PWButton, PWScreen } from '@components/core'
import { PassphraseInputGrid } from '@components/PassphraseInputGrid'
import { ScreenHeader } from '@components/ScreenHeader'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import { MnemonicSuggestionBar } from '@modules/onboarding'

import { useCloudBackupRestorePassphraseScreen } from './useCloudBackupRestorePassphraseScreen'

const SCREEN_CAPTURE_TAG = 'cloud-backup-restore-passphrase'

export const CloudBackupRestorePassphraseScreen = () => {
    usePreventScreenCapture(SCREEN_CAPTURE_TAG)
    const {
        words,
        canContinue,
        focused,
        suggestions,
        refCallbacks,
        handleWordChange,
        handleFocus,
        handleSubmitEditing,
        handleSelectSuggestion,
        handleContinue,
        t,
    } = useCloudBackupRestorePassphraseScreen()

    return (
        <PWScreen
            footer={
                <>
                    <MnemonicSuggestionBar
                        suggestions={suggestions}
                        onSelectSuggestion={handleSelectSuggestion}
                        testIDPrefix='cloud_backup_restore_suggestion'
                    />
                    <PWButton
                        testID='cloud_backup_restore_passphrase_continue'
                        variant='primary'
                        title={t('cloud_backup.restore.passphrase_continue')}
                        onPress={handleContinue}
                        isDisabled={!canContinue}
                    />
                </>
            }
        >
            <ScreenHeader title={t('cloud_backup.restore.passphrase_title')} />
            <PassphraseInputGrid
                words={words}
                focused={focused}
                refCallbacks={refCallbacks}
                onChangeWord={handleWordChange}
                onFocusWord={handleFocus}
                onSubmitWord={handleSubmitEditing}
                testIDPrefix='cloud_backup_restore'
            />
        </PWScreen>
    )
}
