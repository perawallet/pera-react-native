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

import { formatTime } from '@perawallet/wallet-core-shared'
import { UIEmptyState, UIScreen } from '@components/core'
import { useT } from '../../../../i18n'
import { PinEntry, usePinEntry } from '../../components/PinEntry'

export type LockScreenProps = {
    hasError: boolean
    isLockedOut: boolean
    remainingSeconds: number
    isUnlockInProgress: boolean
    onPinComplete: (pin: string) => void
    onClearError: () => void
    onResetData: () => void
}

export const LockScreen = ({
    hasError,
    isLockedOut,
    remainingSeconds,
    isUnlockInProgress,
    onPinComplete,
    onClearError,
    onResetData,
}: LockScreenProps) => {
    const t = useT()
    const { filledCount, handleDigit, handleDelete } = usePinEntry({
        onPinComplete,
        hasError,
        onClearError,
    })

    if (isLockedOut) {
        return (
            <UIScreen>
                <UIEmptyState
                    icon='lock'
                    title={t('security.lockout.title')}
                    body={t('security.lockout.body', {
                        time: formatTime(remainingSeconds),
                    })}
                    actionLabel={t('security.lockout.reset')}
                    onAction={onResetData}
                />
            </UIScreen>
        )
    }

    return (
        <UIScreen>
            {/* A passed fingerprint or a submitted PIN can still take seconds
                to unlock on a slow keystore; the pad must not look like it is
                waiting for input. */}
            <PinEntry
                title={t(
                    isUnlockInProgress
                        ? 'security.pin.unlocking'
                        : 'security.pin.unlock_title',
                )}
                filledCount={filledCount}
                onDigit={handleDigit}
                onDelete={handleDelete}
                errorText={hasError ? t('security.pin.wrong') : undefined}
                isDisabled={isUnlockInProgress}
            />
        </UIScreen>
    )
}
