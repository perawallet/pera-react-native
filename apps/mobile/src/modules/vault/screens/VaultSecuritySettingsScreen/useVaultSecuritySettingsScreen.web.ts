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

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    armAutoLock,
    changePassword,
    disablePasskeyUnlock,
    getAutoLockMinutes,
    InvalidPasswordError,
    isPasskeyUnlockEnabled,
    isPasskeyUnlockSupported,
    lockVault,
    setAutoLockMinutes,
    VaultCorruptedError,
    VaultLockedOutError,
    AUTO_LOCK_MINUTES_OPTIONS,
} from '@perawallet/wallet-extension-vault-chrome'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import {
    usePasskeyUnlockSetup,
    type PasskeyUnlockSetupStatus,
} from '../../components/PasskeyUnlockSetup/usePasskeyUnlockSetup.web'
import {
    usePasswordStrength,
    type PasswordScore,
    type PasswordStrengthError,
} from '../../hooks/usePasswordStrength.web'
import { useVaultLockout } from '../../hooks/useVaultLockout.web'

// null covers both "not yet checked" and "unsupported" — either way the
// passkey section doesn't render.
type PasskeyState = 'disabled' | 'enabled' | null

type ChangePasswordValidationError = PasswordStrengthError | 'mismatch' | null
type ChangePasswordError = 'invalid_current' | 'corrupted' | 'unexpected' | null

const changePasswordValidationErrorOf = (
    newPassword: string,
    confirmNewPassword: string,
    newPasswordStrengthError: Nullable<PasswordStrengthError>,
): ChangePasswordValidationError => {
    if (newPassword.length > 0 && newPasswordStrengthError) {
        return newPasswordStrengthError
    }
    return confirmNewPassword.length > 0 && confirmNewPassword !== newPassword
        ? 'mismatch'
        : null
}

type UseVaultSecuritySettingsScreenResult = {
    autoLockMinutes: Nullable<number>
    autoLockOptions: readonly number[]
    selectMinutes: (minutes: number) => Promise<void>
    handleLockNow: () => Promise<void>
    passkeyState: PasskeyState
    passkeyPassword: string
    setPasskeyPassword: (value: string) => void
    handleEnablePasskey: () => Promise<void>
    handleDisablePasskey: () => Promise<void>
    isEnablingPasskey: boolean
    hasPasskeyError: boolean
    passkeySetupStatus: PasskeyUnlockSetupStatus
    currentPassword: string
    newPassword: string
    confirmNewPassword: string
    setCurrentPassword: (value: string) => void
    setNewPassword: (value: string) => void
    setConfirmNewPassword: (value: string) => void
    isChangingPassword: boolean
    newPasswordScore: PasswordScore
    changePasswordValidationError: ChangePasswordValidationError
    changePasswordError: ChangePasswordError
    changePasswordSuccess: boolean
    canSubmitChangePassword: boolean
    lockoutSeconds: number
    handleChangePassword: () => Promise<void>
}

export const useVaultSecuritySettingsScreen =
    (): UseVaultSecuritySettingsScreenResult => {
        const [autoLockMinutes, setMinutesState] =
            useState<Nullable<number>>(null)
        const [passkeyState, setPasskeyState] = useState<PasskeyState>(null)
        const [passkeyPassword, setPasskeyPassword] = useState('')
        const [hasPasskeyError, setHasPasskeyError] = useState(false)
        const { status: passkeySetupStatus, enableWithPassword } =
            usePasskeyUnlockSetup({
                onEnabled: () => {
                    setPasskeyState('enabled')
                    setPasskeyPassword('')
                },
            })
        const { lockoutSeconds, startLockout, refreshLockout } =
            useVaultLockout()
        const isEnablingPasskey = passkeySetupStatus === 'pending'

        // Guards against the mount-time read landing after a user has already
        // selected a value: without this, a fast radio tap that resolves
        // before getAutoLockMinutes() would get clobbered by the stale
        // initial read once it finally comes back.
        const hasUserSelectedRef = useRef(false)

        useEffect(() => {
            void getAutoLockMinutes().then(minutes => {
                if (hasUserSelectedRef.current) return
                setMinutesState(minutes)
            })
        }, [])

        useEffect(() => {
            let cancelled = false
            const check = async (): Promise<void> => {
                const supported = await isPasskeyUnlockSupported()
                if (!supported) {
                    // Leave passkeyState null — the section stays hidden.
                    return
                }
                const enabled = await isPasskeyUnlockEnabled()
                if (!cancelled) {
                    setPasskeyState(enabled ? 'enabled' : 'disabled')
                }
            }
            void check()
            return () => {
                cancelled = true
            }
        }, [])

        const selectMinutes = useCallback(
            async (minutes: number): Promise<void> => {
                await setAutoLockMinutes(minutes)
                await armAutoLock(minutes)
                // Only flip the guard once the change actually took (both
                // calls above succeeded) — a failed attempt should not block
                // a still-pending initial read from populating state.
                hasUserSelectedRef.current = true
                setMinutesState(minutes)
            },
            [],
        )

        const handleLockNow = useCallback(async (): Promise<void> => {
            await lockVault()
            // VaultGate observes the lock-state change and takes over.
        }, [])

        const handleEnablePasskey = useCallback(async (): Promise<void> => {
            if (
                passkeyPassword.length === 0 ||
                isEnablingPasskey ||
                lockoutSeconds > 0
            )
                return
            setHasPasskeyError(false)
            try {
                await enableWithPassword(passkeyPassword)
            } catch (error) {
                if (error instanceof InvalidPasswordError) {
                    setHasPasskeyError(true)
                    setPasskeyPassword('')
                    await refreshLockout()
                    return
                }
                if (error instanceof VaultLockedOutError) {
                    startLockout(error.remainingSeconds)
                    return
                }
                // Unreachable by the hook's contract; keeps this handler
                // honest if that contract changes.
                throw error
            }
        }, [
            passkeyPassword,
            isEnablingPasskey,
            lockoutSeconds,
            enableWithPassword,
            startLockout,
            refreshLockout,
        ])

        const handleDisablePasskey = useCallback(async (): Promise<void> => {
            await disablePasskeyUnlock()
            setPasskeyState('disabled')
        }, [])

        const [currentPassword, setCurrentPassword] = useState('')
        const [newPassword, setNewPassword] = useState('')
        const [confirmNewPassword, setConfirmNewPassword] = useState('')
        const [isChangingPassword, setIsChangingPassword] = useState(false)
        const [changePasswordError, setChangePasswordError] =
            useState<ChangePasswordError>(null)
        const [changePasswordSuccess, setChangePasswordSuccess] =
            useState(false)

        const { score: newPasswordScore, error: newPasswordStrengthError } =
            usePasswordStrength(newPassword)

        const changePasswordValidationError = changePasswordValidationErrorOf(
            newPassword,
            confirmNewPassword,
            newPasswordStrengthError,
        )

        const canSubmitChangePassword =
            currentPassword.length > 0 &&
            !newPasswordStrengthError &&
            confirmNewPassword === newPassword &&
            !isChangingPassword &&
            lockoutSeconds === 0

        const handleChangePassword = useCallback(async (): Promise<void> => {
            if (!canSubmitChangePassword) return
            setIsChangingPassword(true)
            setChangePasswordError(null)
            setChangePasswordSuccess(false)
            try {
                await changePassword(currentPassword, newPassword)
                setCurrentPassword('')
                setNewPassword('')
                setConfirmNewPassword('')
                setChangePasswordSuccess(true)
            } catch (error) {
                if (error instanceof InvalidPasswordError) {
                    setChangePasswordError('invalid_current')
                    setCurrentPassword('')
                    await refreshLockout()
                } else if (error instanceof VaultLockedOutError) {
                    startLockout(error.remainingSeconds)
                } else if (error instanceof VaultCorruptedError) {
                    setChangePasswordError('corrupted')
                } else {
                    // No key/password material here — just the error object,
                    // for observability into otherwise-silent failures.
                    logger.error('Change password failed', { error })
                    setChangePasswordError('unexpected')
                }
            } finally {
                setIsChangingPassword(false)
            }
        }, [
            canSubmitChangePassword,
            currentPassword,
            newPassword,
            startLockout,
            refreshLockout,
        ])

        return {
            autoLockMinutes,
            autoLockOptions: AUTO_LOCK_MINUTES_OPTIONS,
            selectMinutes,
            handleLockNow,
            passkeyState,
            passkeyPassword,
            setPasskeyPassword,
            handleEnablePasskey,
            handleDisablePasskey,
            isEnablingPasskey,
            hasPasskeyError,
            passkeySetupStatus,
            currentPassword,
            newPassword,
            confirmNewPassword,
            setCurrentPassword,
            setNewPassword,
            setConfirmNewPassword,
            isChangingPassword,
            newPasswordScore,
            changePasswordValidationError,
            changePasswordError,
            changePasswordSuccess,
            canSubmitChangePassword,
            lockoutSeconds,
            handleChangePassword,
        }
    }
