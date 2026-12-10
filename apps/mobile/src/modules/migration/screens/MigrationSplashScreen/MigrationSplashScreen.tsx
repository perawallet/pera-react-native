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
import { useTheme } from '@rneui/themed'
import {
    PWButton,
    PWImage,
    PWLoadingIndicator,
    PWScrollView,
    PWText,
    PWView,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import bootsplashLogo from '@assets/bootsplash/logo.png'
import { useStyles } from './styles'
import { useMigrationSplashScreen } from './useMigrationSplashScreen'

export const MigrationSplashScreen = () => {
    const styles = useStyles()
    const { theme } = useTheme()
    const { t } = useLanguage()
    const {
        status,
        failedWallets,
        isSkipAvailable,
        handleContinue,
        handleRetry,
        handleSkip,
    } = useMigrationSplashScreen()

    const failureMessage =
        failedWallets.length > 0
            ? t('migration.splash.failure_wallets_message', {
                  count: failedWallets.length,
              })
            : t('migration.splash.failure_generic_message')

    return (
        <PWView style={styles.container}>
            <PWView style={styles.logoLayer}>
                <PWImage
                    source={bootsplashLogo}
                    style={styles.logo}
                    resizeMode='contain'
                />
            </PWView>
            <PWView style={styles.footer}>
                {status === 'running' && (
                    <>
                        <PWLoadingIndicator
                            size='lg'
                            color={theme.colors.bootsplashContent}
                            testID='migration_splash_indicator'
                        />
                        <PWText
                            variant='body'
                            style={styles.footerMessage}
                            testID='migration_splash_running'
                        >
                            {t('migration.splash.running_message')}
                        </PWText>
                    </>
                )}
                {status === 'failure' && (
                    <>
                        <PWText
                            variant='body'
                            style={styles.footerMessage}
                            testID='migration_splash_failure'
                        >
                            {failureMessage}
                        </PWText>
                        {failedWallets.length > 0 && (
                            <PWScrollView style={styles.failedWallets}>
                                {failedWallets.map(wallet => (
                                    <PWText
                                        key={wallet.address}
                                        variant='body'
                                        style={styles.footerMessage}
                                        testID='migration_splash_failed_wallet'
                                    >
                                        {wallet.displayName}
                                    </PWText>
                                ))}
                            </PWScrollView>
                        )}
                        <PWText
                            variant='body'
                            style={styles.footerMessage}
                            testID='migration_splash_kept'
                        >
                            {isSkipAvailable
                                ? t('migration.splash.failure_kept_message')
                                : t(
                                      'migration.splash.failure_kept_message_no_accounts',
                                  )}
                        </PWText>
                        <PWView style={styles.continueButton}>
                            <PWButton
                                variant='primary'
                                title={t('migration.splash.retry')}
                                onPress={handleRetry}
                                testID='migration_splash_retry'
                            />
                        </PWView>
                        <PWView style={styles.continueButton}>
                            <PWButton
                                variant='secondary'
                                title={t('migration.splash.continue')}
                                onPress={handleContinue}
                                testID='migration_splash_continue'
                            />
                        </PWView>
                        {isSkipAvailable && (
                            <PWView style={styles.continueButton}>
                                <PWButton
                                    variant='secondary'
                                    title={t(
                                        'migration.splash.do_not_show_again',
                                    )}
                                    onPress={handleSkip}
                                    testID='migration_splash_do_not_show_again'
                                />
                            </PWView>
                        )}
                    </>
                )}
            </PWView>
        </PWView>
    )
}
