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
import { useLanguage } from '@hooks/useLanguage'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import { MnemonicSuggestionBar } from '@modules/onboarding'
import { useBackupRestorePassphraseScreen } from './useBackupRestorePassphraseScreen'

const SCREEN_CAPTURE_TAG = 'backup-restore-passphrase'

export const BackupRestorePassphraseScreen = () => {
    usePreventScreenCapture(SCREEN_CAPTURE_TAG)
    const { t } = useLanguage()
    const {
        words,
        focused,
        suggestions,
        refCallbacks,
        isPinGateResolved,
        canRestore,
        isRestoring,
        handleWordChange,
        handleFocus,
        handleSubmitEditing,
        handleSelectSuggestion,
        handleRestore,
    } = useBackupRestorePassphraseScreen()

    return (
        <PWScreen
            footer={
                <>
                    <MnemonicSuggestionBar
                        suggestions={suggestions}
                        onSelectSuggestion={handleSelectSuggestion}
                        testIDPrefix='restore_passphrase_suggestion'
                    />
                    <PWButton
                        testID='restore_passphrase_submit'
                        variant='primary'
                        title={t('restore_passphrase.screen.restore')}
                        onPress={() => void handleRestore()}
                        isDisabled={!canRestore}
                        isLoading={isRestoring}
                    />
                </>
            }
        >
            <ScreenHeader
                title={t('restore_passphrase.screen.title')}
                description={t('restore_passphrase.screen.body')}
            />
            {isPinGateResolved && (
                <PassphraseInputGrid
                    words={words}
                    focused={focused}
                    refCallbacks={refCallbacks}
                    onChangeWord={handleWordChange}
                    onFocusWord={handleFocus}
                    onSubmitWord={handleSubmitEditing}
                    testIDPrefix='restore_passphrase'
                />
            )}
        </PWScreen>
    )
}
