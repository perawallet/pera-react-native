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

import { BACKUP_SYNC_CODE_LENGTH } from '@perawallet/wallet-core-backup'
import { PWNumpad, PWPinCircles, PWView } from '@components/core'
import { usePinEntry } from '@modules/security'

import { useStyles } from './styles'

export type BackupCodeEntryProps = {
    onCodeComplete: (code: string) => void
    isDisabled?: boolean
    hasError?: boolean
    onErrorAnimationComplete?: () => void
    testID?: string
}

export const BackupCodeEntry = ({
    onCodeComplete,
    isDisabled = false,
    hasError = false,
    onErrorAnimationComplete,
    testID,
}: BackupCodeEntryProps) => {
    const styles = useStyles()

    const { pin, handleKeyPress, clearPin } = usePinEntry({
        onPinComplete: onCodeComplete,
        length: BACKUP_SYNC_CODE_LENGTH,
        hasError,
    })

    return (
        <PWView
            style={styles.body}
            testID={testID}
        >
            <PWPinCircles
                length={BACKUP_SYNC_CODE_LENGTH}
                filledCount={pin.length}
                hasError={hasError}
                onShakeComplete={() => {
                    clearPin()
                    onErrorAnimationComplete?.()
                }}
            />

            <PWNumpad
                onKeyPress={handleKeyPress}
                isDisabled={isDisabled}
                mode='pin'
            />
        </PWView>
    )
}
