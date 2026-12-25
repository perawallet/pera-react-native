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

import { useCallback, useState } from 'react'
import { logger } from '@perawallet/wallet-core-shared'
import {
    InvalidPasswordError,
    PasskeyUnlockError,
    VaultCorruptedError,
    VaultLockedOutError,
    unlockVault,
    unlockWithPasskey,
} from '@perawallet/wallet-extension-vault-chrome'
import { sealLegacyKvRecords } from '@perawallet/wallet-extension-platform-chrome'
import {
    discardLegacyKey,
    resealLegacyMaterial,
} from '@perawallet/wallet-extension-provider'
import { usePasskeyAutoLaunch } from '../../hooks/usePasskeyAutoLaunch.web'
import { useVaultLockout } from '../../hooks/useVaultLockout.web'

// Each migration moves material that predates the vault key; the vault layer
// allows each one until it has succeeded once per wallet.
const UNLOCK_OPTIONS = {
    migrateLegacyRecords: sealLegacyKvRecords,
    resealLegacyKeystore: resealLegacyMaterial,
    discardLegacyKeystoreKey: discardLegacyKey,
}

type UseUnlockScreenResult = {
    password: string
    isSubmitting: boolean
    isPasskeyPending: boolean
    hasError: boolean
    hasCorruptedVaultError: boolean
    hasUnexpectedError: boolean
    hasPasskeyError: boolean
    canUsePasskey: boolean
    lockoutSeconds: number
    setPassword: (value: string) => void
    handleUnlock: () => Promise<void>
    handlePasskeyUnlock: () => Promise<void>
    isForgotPasswordOpen: boolean
    openForgotPassword: () => void
    closeForgotPassword: () => void
}

export const useUnlockScreen = (): UseUnlockScreenResult => {
    const [password, setPassword] = useState('')
    const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(false)
    const openForgotPassword = useCallback(() => {
        setIsForgotPasswordOpen(true)
    }, [])
    const closeForgotPassword = useCallback(() => {
        setIsForgotPasswordOpen(false)
    }, [])
    const [isSubmitting, setIsSubmitting] = useState(false)
    // Tracks the passkey challenge separately from isSubmitting so a
    // password unlock stays available while a passkey prompt is in flight.
    const [isPasskeyPending, setIsPasskeyPending] = useState(false)
    const [hasError, setHasError] = useState(false)
    const [hasCorruptedVaultError, setHasCorruptedVaultError] = useState(false)
    const [hasPasskeyError, setHasPasskeyError] = useState(false)
    const [hasUnexpectedError, setHasUnexpectedError] = useState(false)
    const { lockoutSeconds, isLockoutChecked, startLockout, refreshLockout } =
        useVaultLockout()

    const handleUnlock = useCallback(async (): Promise<void> => {
        if (password.length === 0 || isSubmitting || lockoutSeconds > 0) return
        setIsSubmitting(true)
        setHasError(false)
        setHasCorruptedVaultError(false)
        setHasUnexpectedError(false)
        setHasPasskeyError(false)
        try {
            await unlockVault(password, UNLOCK_OPTIONS)
            setPassword('')
        } catch (error) {
            if (error instanceof VaultLockedOutError) {
                startLockout(error.remainingSeconds)
                setPassword('')
            } else if (error instanceof VaultCorruptedError) {
                setHasCorruptedVaultError(true)
                setPassword('')
            } else if (error instanceof InvalidPasswordError) {
                setHasError(true)
                setPassword('')
                await refreshLockout()
            } else {
                logger.error('Vault unlock failed', { error })
                setHasUnexpectedError(true)
            }
        } finally {
            setIsSubmitting(false)
        }
    }, [password, isSubmitting, lockoutSeconds, startLockout, refreshLockout])

    const handlePasskeyUnlock = useCallback(async (): Promise<void> => {
        if (isPasskeyPending || isSubmitting || lockoutSeconds > 0) return
        setIsPasskeyPending(true)
        setHasError(false)
        setHasCorruptedVaultError(false)
        setHasUnexpectedError(false)
        setHasPasskeyError(false)
        try {
            await unlockWithPasskey(UNLOCK_OPTIONS)
        } catch (error) {
            if (error instanceof VaultLockedOutError) {
                startLockout(error.remainingSeconds)
            } else if (error instanceof VaultCorruptedError) {
                setHasCorruptedVaultError(true)
            } else if (
                error instanceof DOMException &&
                error.name === 'NotAllowedError'
            ) {
                // User cancelled the passkey prompt — treat as silent no-op.
            } else if (error instanceof PasskeyUnlockError) {
                setHasPasskeyError(true)
            } else {
                logger.error('Vault passkey unlock failed', { error })
                setHasPasskeyError(true)
            }
        } finally {
            setIsPasskeyPending(false)
        }
    }, [isPasskeyPending, isSubmitting, lockoutSeconds, startLockout])

    const { canUsePasskey } = usePasskeyAutoLaunch({
        isLockoutChecked,
        lockoutSeconds,
        isSubmitting,
        isPasskeyPending,
        launch: handlePasskeyUnlock,
    })

    return {
        password,
        isSubmitting,
        isPasskeyPending,
        hasError,
        hasCorruptedVaultError,
        hasUnexpectedError,
        hasPasskeyError,
        canUsePasskey,
        lockoutSeconds,
        setPassword,
        handleUnlock,
        handlePasskeyUnlock,
        isForgotPasswordOpen,
        openForgotPassword,
        closeForgotPassword,
    }
}
