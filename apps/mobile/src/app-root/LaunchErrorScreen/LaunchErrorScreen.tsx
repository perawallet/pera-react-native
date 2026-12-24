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

import React from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { config } from '@perawallet/wallet-core-config'
import type { ErrorMessageKeys } from '@perawallet/wallet-core-shared'
import { EmptyView } from '@components/EmptyView/EmptyView'
import { PWButton, PWText } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import type { AppInitError } from '../../useAppBootstrap'
import { useLaunchErrorSupport } from './useLaunchErrorSupport'
import { useStyles } from './styles'
import { WalletKeysMissing } from './WalletKeysMissing'

// A keystore-integrity failure recurs on every launch, so its copy doesn't
// suggest restarting; a locked one clears once the device is unlocked.
const INIT_ERROR_KEYS: Record<
    Exclude<AppInitError, 'keystore-missing'>,
    ErrorMessageKeys
> = {
    keystore: {
        titleKey: i18nKey('app.initialization_failed.keystore.title'),
        bodyKey: i18nKey('app.initialization_failed.keystore.body'),
    },
    'keystore-locked': {
        titleKey: i18nKey('app.initialization_failed.keystore_locked.title'),
        bodyKey: i18nKey('app.initialization_failed.keystore_locked.body'),
    },
    stalled: {
        titleKey: i18nKey('app.initialization_failed.stalled.title'),
        bodyKey: i18nKey('app.initialization_failed.stalled.body'),
    },
    generic: {
        titleKey: i18nKey('app.initialization_failed.title'),
        bodyKey: i18nKey('app.initialization_failed.body'),
    },
}

type LaunchErrorScreenProps = {
    initError: AppInitError
    onRetry: () => void
    onKeepWaiting: () => void
}

// Renders before the app's providers exist, so it may use only the theme and
// language that AppContent supplies.
export const LaunchErrorScreen = ({
    initError,
    onRetry,
    onKeepWaiting,
}: LaunchErrorScreenProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const { openSupport, hasOpenFailed } = useLaunchErrorSupport()

    const supportFailedText = hasOpenFailed && (
        <PWText
            variant='caption'
            style={styles.footerText}
        >
            {t('app.initialization_failed.support_failed', {
                url: config.supportBaseUrl,
            })}
        </PWText>
    )

    if (initError === 'keystore-missing') {
        return (
            <SafeAreaView
                edges={['top']}
                style={styles.screen}
            >
                <WalletKeysMissing
                    onRetry={onRetry}
                    onContactSupport={openSupport}
                    supportFailedText={supportFailedText}
                />
            </SafeAreaView>
        )
    }

    const errorKeys = INIT_ERROR_KEYS[initError]

    return (
        <EmptyView
            title={t(errorKeys.titleKey)}
            body={t(errorKeys.bodyKey)}
            shouldTruncateBody={false}
            button={
                <>
                    <PWButton
                        variant='primary'
                        title={t('app.initialization_failed.retry')}
                        onPress={onRetry}
                    />
                    {initError === 'stalled' && (
                        <PWButton
                            variant='secondary'
                            title={t(
                                'app.initialization_failed.stalled.keep_waiting',
                            )}
                            onPress={onKeepWaiting}
                        />
                    )}
                    <PWButton
                        variant='secondary'
                        title={t('app.initialization_failed.support')}
                        onPress={openSupport}
                    />
                    {supportFailedText}
                </>
            }
        />
    )
}
