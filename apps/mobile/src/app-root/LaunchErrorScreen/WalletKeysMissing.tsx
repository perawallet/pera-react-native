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

import type { ReactNode } from 'react'
import { PWButton, PWInfoView, PWText } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useContinueWithoutKeys } from './useContinueWithoutKeys'
import { useStyles } from './styles'

type WalletKeysMissingProps = {
    onRetry: () => void
    onContactSupport: () => void
    supportFailedText: ReactNode
}

export const WalletKeysMissing = ({
    onRetry,
    onContactSupport,
    supportFailedText,
}: WalletKeysMissingProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        isConfirming,
        isContinuing,
        errorKey,
        openConfirm,
        closeConfirm,
        continueWithoutKeys,
    } = useContinueWithoutKeys()

    if (isConfirming) {
        return (
            <PWInfoView
                title={t(
                    'app.initialization_failed.keystore_missing.confirm_title',
                )}
                body={t(
                    'app.initialization_failed.keystore_missing.confirm_body',
                )}
                footerExtras={
                    errorKey && (
                        <PWText
                            variant='caption'
                            style={styles.footerText}
                        >
                            {t(errorKey)}
                        </PWText>
                    )
                }
                primaryAction={{
                    label: t(
                        'app.initialization_failed.keystore_missing.confirm_action',
                    ),
                    onPress: () => void continueWithoutKeys(),
                    isLoading: isContinuing,
                    testID: 'continue_without_keys_confirm_button',
                }}
                secondaryAction={{
                    label: t('app.initialization_failed.keystore_missing.back'),
                    onPress: closeConfirm,
                    isDisabled: isContinuing,
                    testID: 'continue_without_keys_back_button',
                }}
            />
        )
    }

    return (
        <PWInfoView
            title={t('app.initialization_failed.keystore_missing.title')}
            body={t('app.initialization_failed.keystore_missing.body')}
            footerExtras={
                <>
                    <PWButton
                        variant='link'
                        title={t('app.initialization_failed.support')}
                        onPress={onContactSupport}
                    />
                    {supportFailedText}
                </>
            }
            primaryAction={{
                label: t('app.initialization_failed.retry'),
                onPress: onRetry,
            }}
            secondaryAction={{
                label: t('app.initialization_failed.keystore_missing.continue'),
                onPress: openConfirm,
                testID: 'continue_without_keys_button',
            }}
        />
    )
}
