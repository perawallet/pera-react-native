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
    PWButton,
    PWDropdown,
    PWIcon,
    PWInput,
    PWScreen,
    PWSkeleton,
    PWText,
    PWView,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { formatTime } from '@perawallet/wallet-core-shared'
import { PasskeySetupFailure } from '../../components/PasskeyUnlockSetup/PasskeySetupFailure'
import { isPasskeySetupFailure } from '../../components/PasskeyUnlockSetup/usePasskeyUnlockSetup.web'
import { PasswordStrengthMeter } from '../../components/PasswordStrengthMeter'
import { useVaultSecuritySettingsScreen } from './useVaultSecuritySettingsScreen.web'
import { useStyles } from './styles'

export const VaultSecuritySettingsScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        autoLockMinutes,
        autoLockOptions,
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
    } = useVaultSecuritySettingsScreen()

    const newPasswordErrorOf = () => {
        switch (changePasswordValidationError) {
            case 'too_short': {
                return t('vault.security.change_password_error_too_short')
            }
            case 'too_weak': {
                return t('vault.password_strength.error_too_weak')
            }
            default: {
                return undefined
            }
        }
    }
    const newPasswordError = newPasswordErrorOf()

    const confirmNewPasswordError =
        changePasswordValidationError === 'mismatch'
            ? t('vault.security.change_password_error_mismatch')
            : undefined

    const changePasswordErrorMessageOf = () => {
        switch (changePasswordError) {
            case 'invalid_current': {
                return t('vault.security.change_password_error_invalid_current')
            }
            case 'corrupted': {
                return t('vault.security.change_password_error_corrupted')
            }
            case 'unexpected': {
                return t('vault.security.change_password_error_unexpected')
            }
            default: {
                return undefined
            }
        }
    }
    const changePasswordErrorMessage = changePasswordErrorMessageOf()

    const lockoutMessage =
        lockoutSeconds > 0
            ? t('vault.unlock.lockout_countdown', {
                  time: formatTime(lockoutSeconds),
              })
            : undefined

    return (
        <PWScreen testID='vault-security-screen'>
            <PWView style={styles.container}>
                <PWText
                    variant='bodyLarge'
                    weight={500}
                    style={styles.sectionTitle}
                >
                    {t('vault.security.autolock_title')}
                </PWText>
                {autoLockMinutes === null ? (
                    <PWSkeleton
                        // lanekeep-ignore-next-line pera/no-numeric-sizes reason: autolock dropdown trigger height (44)
                        height={44}
                        style={styles.autolockTrigger}
                    />
                ) : (
                    <PWDropdown
                        items={autoLockOptions.map(minutes => ({
                            label: t('vault.security.autolock_minutes', {
                                minutes,
                            }),
                            onPress: () => void selectMinutes(minutes),
                            isSelected: autoLockMinutes === minutes,
                        }))}
                    >
                        <PWView
                            testID='vault-security-autolock-trigger'
                            style={styles.autolockTrigger}
                        >
                            <PWText variant='body'>
                                {t('vault.security.autolock_minutes', {
                                    minutes: autoLockMinutes,
                                })}
                            </PWText>
                            <PWIcon
                                name='chevron-down'
                                size='md'
                                variant='secondary'
                            />
                        </PWView>
                    </PWDropdown>
                )}
                <PWButton
                    testID='vault-security-lock-now'
                    variant='destructive'
                    title={t('vault.security.lock_now')}
                    style={styles.lockButton}
                    onPress={() => void handleLockNow()}
                />
                <PWView
                    testID='vault-security-change-password-section'
                    style={styles.passkeySection}
                >
                    <PWText
                        variant='bodyLarge'
                        weight={500}
                        style={styles.sectionTitle}
                    >
                        {t('vault.security.change_password_title')}
                    </PWText>
                    <PWInput
                        testID='vault-security-current-password'
                        placeholder={t(
                            'vault.security.change_password_current_placeholder',
                        )}
                        value={currentPassword}
                        onChangeText={setCurrentPassword}
                        secureTextEntry
                        isSensitive
                        autoComplete='current-password'
                    />
                    <PWInput
                        testID='vault-security-new-password'
                        placeholder={t(
                            'vault.security.change_password_new_placeholder',
                        )}
                        value={newPassword}
                        onChangeText={setNewPassword}
                        secureTextEntry
                        isSensitive
                        autoComplete='new-password'
                        errorMessage={newPasswordError}
                        renderErrorMessage={newPasswordError !== undefined}
                    />
                    {newPassword.length > 0 && (
                        <PasswordStrengthMeter score={newPasswordScore} />
                    )}
                    <PWInput
                        testID='vault-security-confirm-new-password'
                        placeholder={t(
                            'vault.security.change_password_confirm_placeholder',
                        )}
                        value={confirmNewPassword}
                        onChangeText={setConfirmNewPassword}
                        secureTextEntry
                        isSensitive
                        autoComplete='new-password'
                        errorMessage={confirmNewPasswordError}
                        renderErrorMessage={
                            changePasswordValidationError === 'mismatch'
                        }
                    />
                    {changePasswordErrorMessage && (
                        <PWText
                            testID='vault-security-change-password-error'
                            variant='body'
                            style={styles.errorText}
                        >
                            {changePasswordErrorMessage}
                        </PWText>
                    )}
                    {lockoutMessage && (
                        <PWText
                            testID='vault-security-change-password-lockout'
                            variant='body'
                            style={styles.errorText}
                        >
                            {lockoutMessage}
                        </PWText>
                    )}
                    {changePasswordSuccess && (
                        <PWText
                            testID='vault-security-change-password-success'
                            variant='body'
                            style={styles.successText}
                        >
                            {t('vault.security.change_password_success')}
                        </PWText>
                    )}
                    <PWButton
                        testID='vault-security-change-password-submit'
                        variant='secondary'
                        title={t('vault.security.change_password_submit')}
                        isDisabled={!canSubmitChangePassword}
                        isLoading={isChangingPassword}
                        onPress={() => void handleChangePassword()}
                    />
                </PWView>
                {passkeyState !== null && (
                    <PWView style={styles.passkeySection}>
                        <PWText
                            variant='bodyLarge'
                            weight={500}
                            style={styles.sectionTitle}
                        >
                            {t('vault.security.passkey_title')}
                        </PWText>
                        {passkeyState === 'disabled' && (
                            <PWInput
                                testID='vault-security-passkey-password'
                                placeholder={t(
                                    'vault.security.passkey_password_placeholder',
                                )}
                                value={passkeyPassword}
                                onChangeText={setPasskeyPassword}
                                secureTextEntry
                                isSensitive
                                autoComplete='current-password'
                            />
                        )}
                        {hasPasskeyError && (
                            <PWText
                                testID='vault-security-passkey-error'
                                variant='body'
                                style={styles.errorText}
                            >
                                {t('vault.security.passkey_error')}
                            </PWText>
                        )}
                        {passkeyState === 'disabled' && lockoutMessage && (
                            <PWText
                                testID='vault-security-passkey-lockout'
                                variant='body'
                                style={styles.errorText}
                            >
                                {lockoutMessage}
                            </PWText>
                        )}
                        {isPasskeySetupFailure(passkeySetupStatus) && (
                            <PasskeySetupFailure
                                status={passkeySetupStatus}
                                testID='vault-security-passkey-setup'
                            />
                        )}
                        <PWButton
                            testID='vault-security-passkey-toggle'
                            variant={
                                passkeyState === 'enabled'
                                    ? 'destructive'
                                    : 'secondary'
                            }
                            title={t(
                                passkeyState === 'enabled'
                                    ? 'vault.security.passkey_disable'
                                    : 'vault.security.passkey_enable',
                            )}
                            isDisabled={
                                (passkeyState === 'disabled' &&
                                    (passkeyPassword.length === 0 ||
                                        lockoutSeconds > 0)) ||
                                isEnablingPasskey
                            }
                            isLoading={isEnablingPasskey}
                            onPress={() =>
                                void (passkeyState === 'enabled'
                                    ? handleDisablePasskey()
                                    : handleEnablePasskey())
                            }
                        />
                        {isEnablingPasskey && (
                            <PWText
                                variant='caption'
                                style={styles.hint}
                            >
                                {t('vault.passkey_setup.pending_hint')}
                            </PWText>
                        )}
                    </PWView>
                )}
            </PWView>
        </PWScreen>
    )
}
