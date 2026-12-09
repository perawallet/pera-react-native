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

import type { PropsWithChildren } from 'react'
import { UICover, UIEmptyState, UIScreen } from '@components/core'
import { useT } from '../../../../i18n'
import { LockScreen } from '../../screens/LockScreen'
import { useAutoLockListener } from './useAutoLockListener'
import { useLockScreen } from './useLockScreen'

// Children stay mounted under the cover so the app pre-loads behind the lock
// and is ready the moment the PIN is accepted. Wrap the sheet provider too:
// sheets render at its host, and only a cover above it keeps an open sheet from
// painting over the lock.
export const AutoLockGuard = ({ children }: PropsWithChildren) => {
    const t = useT()
    const {
        isLocked,
        isChecking,
        isWipeRecoveryRequired,
        unlock,
        handleResetData,
        retryWipeRecovery,
    } = useAutoLockListener()
    const {
        hasError,
        isLockedOut,
        remainingSeconds,
        isPinUnlockInProgress,
        isBiometricUnlockInProgress,
        handlePinComplete,
        clearError,
    } = useLockScreen({ onUnlock: unlock, isLocked })

    const showRecovery = isWipeRecoveryRequired && !isChecking
    const showLock = isLocked && !isChecking && !showRecovery

    let cover = null
    if (isChecking) {
        cover = <UIScreen>{null}</UIScreen>
    } else if (showRecovery) {
        cover = (
            <UIScreen>
                <UIEmptyState
                    icon='alert-triangle'
                    title={t('bootstrap.error.title')}
                    body={t('bootstrap.error.body')}
                    actionLabel={t('bootstrap.error.retry')}
                    onAction={retryWipeRecovery}
                />
            </UIScreen>
        )
    } else if (showLock) {
        cover = (
            <LockScreen
                hasError={hasError}
                isLockedOut={isLockedOut}
                remainingSeconds={remainingSeconds}
                isUnlockInProgress={
                    isPinUnlockInProgress || isBiometricUnlockInProgress
                }
                onPinComplete={pin => void handlePinComplete(pin)}
                onClearError={clearError}
                onResetData={handleResetData}
            />
        )
    }

    return <UICover cover={cover}>{children}</UICover>
}
