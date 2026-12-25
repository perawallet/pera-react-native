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
    PWIcon,
    PWListItem,
    PWScreen,
    PWSwitch,
    PWText,
    PWView,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useSettingsCurrencyOverviewScreen } from './useSettingsCurrencyOverviewScreen'
import { useStyles } from './styles'

export const SettingsCurrencyOverviewScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        preferredCurrency,
        openMainCurrency,
        isCryptoEnabled,
        setIsCryptoEnabled,
        selectedCrypto,
        openCryptoPicker,
    } = useSettingsCurrencyOverviewScreen()

    return (
        <PWScreen testID='settings_currency_overview_screen'>
            <PWView style={styles.container}>
                <PWListItem
                    icon='dollar'
                    title={t('settings.currency.title')}
                    value={preferredCurrency}
                    onPress={openMainCurrency}
                    style={styles.row}
                    testID='settings_currency_main_item'
                />
                <PWView style={styles.toggleRow}>
                    <PWIcon name='wallet' />
                    <PWText
                        style={styles.toggleLabel}
                        truncate
                    >
                        {t('settings.currency.secondary_crypto.title')}
                    </PWText>
                    <PWSwitch
                        value={isCryptoEnabled}
                        onValueChange={setIsCryptoEnabled}
                        testID='settings_currency_secondary_crypto_toggle'
                        accessibilityLabel={t(
                            'settings.currency.secondary_crypto.title',
                        )}
                    />
                </PWView>
                <PWText
                    variant='footnoteMedium'
                    style={styles.description}
                >
                    {t('settings.currency.secondary_crypto.description')}
                </PWText>
                {selectedCrypto && (
                    <PWListItem
                        icon='sliders'
                        title={t('settings.currency.secondary_crypto.picker')}
                        value={selectedCrypto.symbol}
                        onPress={() => void openCryptoPicker()}
                        style={styles.row}
                        testID='settings_currency_crypto_item'
                    />
                )}
            </PWView>
        </PWScreen>
    )
}
