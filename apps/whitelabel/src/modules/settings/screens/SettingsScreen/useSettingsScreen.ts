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

import { useCallback } from 'react'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import { useSettings } from '@perawallet/wallet-core-settings'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import type { MainStackParamList } from '@navigation/types'
import { useBrand } from '../../../../brand'
import { useT } from '../../../../i18n'
import { getLocaleLabel, SYSTEM_LANGUAGE } from '../../utils/localeLabels'

type SettingsRoute = Extract<
    keyof MainStackParamList,
    | 'SettingsCurrency'
    | 'SettingsLanguage'
    | 'SettingsSecurity'
    | 'SettingsRecoveryPhrase'
    | 'SettingsAbout'
    | 'SettingsRemoveWallet'
>

export type SettingsRowModel = {
    key: string
    title: string
    value?: string
    route: SettingsRoute
    isDestructive?: boolean
}

type UseSettingsScreenResult = {
    rows: SettingsRowModel[]
    openRow: (route: SettingsRoute) => void
}

export const useSettingsScreen = (): UseSettingsScreenResult => {
    const t = useT()
    const navigation =
        useNavigation<NativeStackNavigationProp<MainStackParamList>>()
    const { locales } = useBrand()
    const { preferredCurrency } = useCurrency(useHomeChainScope())
    const { language } = useSettings()

    const languageRow: SettingsRowModel[] =
        locales.length > 1
            ? [
                  {
                      key: 'language',
                      title: t('settings.rows.language'),
                      value:
                          language === SYSTEM_LANGUAGE
                              ? t('settings.language.system')
                              : getLocaleLabel(language),
                      route: 'SettingsLanguage',
                  },
              ]
            : []

    const rows: SettingsRowModel[] = [
        {
            key: 'currency',
            title: t('settings.rows.currency'),
            value: preferredCurrency,
            route: 'SettingsCurrency',
        },
        ...languageRow,
        {
            key: 'security',
            title: t('settings.rows.security'),
            route: 'SettingsSecurity',
        },
        {
            key: 'recovery-phrase',
            title: t('settings.rows.recovery_phrase'),
            route: 'SettingsRecoveryPhrase',
        },
        {
            key: 'about',
            title: t('settings.rows.about'),
            route: 'SettingsAbout',
        },
        {
            key: 'remove-wallet',
            title: t('settings.rows.remove_wallet'),
            route: 'SettingsRemoveWallet',
            isDestructive: true,
        },
    ]

    const openRow = useCallback(
        (route: SettingsRoute) => navigation.navigate(route),
        [navigation],
    )

    return { rows, openRow }
}
