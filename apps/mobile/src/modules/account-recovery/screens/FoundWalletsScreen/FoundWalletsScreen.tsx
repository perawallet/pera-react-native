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

import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PWButton, PWScreen, PWView } from '@components/core'
import { AccountDisplay } from '@components/AccountDisplay'
import { ScreenHeader } from '@components/ScreenHeader'
import { useLanguage } from '@hooks/useLanguage'
import { useFoundWalletsScreen } from './useFoundWalletsScreen'
import { useStyles } from './styles'

export const FoundWalletsScreen = () => {
    const insets = useSafeAreaInsets()
    const styles = useStyles(insets)
    const { t } = useLanguage()
    const { foundAccounts, handleRestore, handleNotNow, handleDoNotShowAgain } =
        useFoundWalletsScreen()

    return (
        <PWScreen
            style={styles.screen}
            footer={
                <PWView style={styles.footer}>
                    <PWButton
                        variant='primary'
                        title={t('account_recovery.found_wallets.restore')}
                        onPress={handleRestore}
                        testID='found_wallets_restore_button'
                    />
                    <PWButton
                        variant='secondary'
                        title={t('account_recovery.found_wallets.not_now')}
                        onPress={handleNotNow}
                        testID='found_wallets_not_now_button'
                    />
                    <PWButton
                        variant='secondary'
                        title={t(
                            'account_recovery.found_wallets.do_not_show_again',
                        )}
                        onPress={handleDoNotShowAgain}
                        testID='found_wallets_do_not_show_again_button'
                    />
                </PWView>
            }
        >
            <ScreenHeader
                title={t('account_recovery.found_wallets.title')}
                description={t('account_recovery.found_wallets.body', {
                    count: foundAccounts.length,
                })}
            />
            <PWView style={styles.list}>
                {foundAccounts.map(account => (
                    <AccountDisplay
                        key={account.id}
                        account={account}
                        showChevron={false}
                        testID={`found_wallets_account_${account.id}`}
                    />
                ))}
            </PWView>
        </PWScreen>
    )
}
