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

import { useNavigation } from '@react-navigation/native'
import { UIIcon, UIListRow, UIScreen } from '@components/core'
import { useT } from '../../../../i18n'
import { getLocaleLabel } from './localeLabels'
import { useSettingsLanguageScreen } from './useSettingsLanguageScreen'

const SYSTEM = 'system'

export const SettingsLanguageScreen = () => {
    const t = useT()
    const navigation = useNavigation()
    const { language, supportedLocales, selectLanguage } =
        useSettingsLanguageScreen()

    const options = [
        { locale: SYSTEM, label: t('settings.language.system') },
        ...supportedLocales.map(locale => ({
            locale,
            label: getLocaleLabel(locale),
        })),
    ]

    return (
        <UIScreen
            title={t('settings.language.title')}
            onBack={navigation.goBack}
            backLabel={t('common.back')}
            isScrollable
        >
            {options.map(({ locale, label }) => (
                <UIListRow
                    key={locale}
                    title={label}
                    trailing={
                        language === locale ? (
                            <UIIcon
                                name='check'
                                color='primary'
                            />
                        ) : null
                    }
                    onPress={() => selectLanguage(locale)}
                    testID={`settings-language-${locale}`}
                />
            ))}
        </UIScreen>
    )
}
