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

import { FlashList } from '@shopify/flash-list'
import { useNavigation } from '@react-navigation/native'
import type { Currency } from '@perawallet/wallet-core-currencies'
import {
    UIBanner,
    UIIcon,
    UIListRow,
    UIScreen,
    UIText,
    UITextInput,
} from '@components/core'
import { useT } from '../../../../i18n'
import { useSettingsCurrencyScreen } from './useSettingsCurrencyScreen'

export const SettingsCurrencyScreen = () => {
    const t = useT()
    const navigation = useNavigation()
    const {
        preferredCurrency,
        setCurrency,
        search,
        setSearch,
        filteredData,
        isRateUnavailableOffline,
        isOffline,
        isError,
        refetch,
    } = useSettingsCurrencyScreen()

    const renderItem = ({ item }: { item: Currency }) => (
        <UIListRow
            title={item.id}
            subtitle={item.name}
            trailing={
                preferredCurrency === item.id ? (
                    <UIIcon
                        name='check'
                        color='primary'
                    />
                ) : null
            }
            onPress={() => setCurrency(item)}
            testID={`settings-currency-${item.id.toLowerCase()}`}
        />
    )

    const renderEmpty = () => {
        if (isOffline) {
            return (
                <UIBanner
                    tone='warning'
                    title={t('errors.network.no_connection.title')}
                    body={t('errors.network.no_connection.body')}
                />
            )
        }
        if (isError) {
            return (
                <UIBanner
                    tone='negative'
                    title={t('errors.general.title')}
                    actionLabel={t('common.try_again')}
                    onAction={refetch}
                />
            )
        }
        return search ? (
            <UIText color='textSecondary'>
                {t('settings.currency.no_results')}
            </UIText>
        ) : null
    }

    return (
        <UIScreen
            title={t('settings.currency.title')}
            onBack={navigation.goBack}
            backLabel={t('common.back')}
        >
            <UIText color='textSecondary'>
                {t('settings.currency.description', {
                    currency: preferredCurrency,
                })}
            </UIText>
            {isRateUnavailableOffline ? (
                <UIBanner
                    tone='warning'
                    title={t('settings.currency.offline_rate_title')}
                    body={t('settings.currency.offline_rate_body', {
                        currency: preferredCurrency,
                    })}
                />
            ) : null}
            <UITextInput
                label={t('settings.currency.search_label')}
                placeholder={t('settings.currency.search_placeholder')}
                value={search ?? ''}
                onChangeText={setSearch}
                testID='settings-currency-search'
            />
            <FlashList
                data={filteredData}
                keyExtractor={item => item.id}
                renderItem={renderItem}
                extraData={preferredCurrency}
                ListEmptyComponent={renderEmpty}
                keyboardShouldPersistTaps='handled'
            />
        </UIScreen>
    )
}
