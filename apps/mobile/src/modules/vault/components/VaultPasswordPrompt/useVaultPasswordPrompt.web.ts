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
    PasskeyUnlockError,
    VaultCorruptedError,
    VaultLockedOutError,
    verifyPasskey,
    verifyVaultPassword,
} from '@perawallet/wallet-extension-vault-chrome'
import { usePasskeyAutoLaunch } from '../../hooks/usePasskeyAutoLaunch.web'
import { useVaultLockout } from '../../hooks/useVaultLockout.web'

type UseVaultPasswordPromptParams = {
    onVerified: () => void
}

type UseVaultPasswordPromptResult = {
    password: string
    setPassword: (value: string) => void
    isSubmitting: boolean
    hasError: boolean
    lockoutSeconds: number
    canSubmit: boolean
    handleSubmit: () => Promise<void>
    canUsePasskey: boolean
    isPasskeyPending: boolean
    hasPasskeyError: boolean
    handlePasskeyVerify: () => Promise<void>
}

/**
 * Re-authentication for a user who is already unlocked. Distinct from
 * `useUnlockScreen`: nothing here unlocks the vault or touches the session key
 * — it only proves the person at the keyboard knows the password before a
 * high-consequence action (revealing a recovery phrase, or asserting a
 * WebAuthn credential to a relying party that asked for user verification).
 */
export const useVaultPasswordPrompt = ({
    onVerified,
}: UseVaultPasswordPromptParams): UseVaultPasswordPromptResult => {
    const [password, setPassword] = useState('')
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [hasError, setHasError] = useState(false)
    const { lockoutSeconds, isLockoutChecked, startLockout, refreshLockout } =
        useVaultLockout()
    // Tracked separately from isSubmitting so the password stays submittable
    // while a passkey prompt is outstanding.
    const [isPasskeyPending, setIsPasskeyPending] = useState(false)
    const [hasPasskeyError, setHasPasskeyError] = useState(false)

    const handleSubmit = useCallback(async (): Promise<void> => {
        if (!password || isSubmitting || lockoutSeconds > 0) return
        setIsSubmitting(true)
        setHasError(false)
        setHasPasskeyError(false)
        try {
            const verified = await verifyVaultPassword(password)
            if (verified) {
                setPassword('')
                onVerified()
                return
            }
            setHasError(true)
            await refreshLockout()
        } catch (error) {
            if (error instanceof VaultLockedOutError) {
                startLockout(error.remainingSeconds)
                return
            }
            // Corruption or a storage failure — surface as a generic failure
            // rather than a wrong-password hint, which would be misleading.
            logger.error('Vault re-authentication failed', { error })
            setHasError(true)
        } finally {
            setIsSubmitting(false)
        }
    }, [
        password,
        isSubmitting,
        lockoutSeconds,
        startLockout,
        refreshLockout,
        onVerified,
    ])

    const handlePasskeyVerify = useCallback(async (): Promise<void> => {
        if (isPasskeyPending || isSubmitting || lockoutSeconds > 0) return
        setIsPasskeyPending(true)
        setHasError(false)
        setHasPasskeyError(false)
        try {
            await verifyPasskey()
            onVerified()
        } catch (error) {
            if (error instanceof VaultLockedOutError) {
                startLockout(error.remainingSeconds)
            } else if (
                error instanceof DOMException &&
                error.name === 'NotAllowedError'
            ) {
                // User cancelled the prompt — silent no-op, the sheet stays
                // open on the password.
            } else if (
                error instanceof PasskeyUnlockError ||
                error instanceof VaultCorruptedError
            ) {
                setHasPasskeyError(true)
            } else {
                logger.error('Vault passkey re-authentication failed', {
                    error,
                })
                setHasPasskeyError(true)
            }
        } finally {
            setIsPasskeyPending(false)
        }
    }, [
        isPasskeyPending,
        isSubmitting,
        lockoutSeconds,
        startLockout,
        onVerified,
    ])

    const { canUsePasskey } = usePasskeyAutoLaunch({
        isLockoutChecked,
        lockoutSeconds,
        isSubmitting,
        isPasskeyPending,
        launch: handlePasskeyVerify,
    })

    return {
        password,
        setPassword,
        isSubmitting,
        hasError,
        lockoutSeconds,
        canSubmit: password.length > 0 && !isSubmitting && lockoutSeconds === 0,
        handleSubmit,
        canUsePasskey,
        isPasskeyPending,
        hasPasskeyError,
        handlePasskeyVerify,
    }
}
