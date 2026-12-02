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

import { useCallback, useMemo } from 'react'
import { useSettings } from '@perawallet/wallet-core-settings'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useBrand } from '../../../../brand'
import { i18n } from '../../../../i18n'
import { BASE_LOCALE, resolveLocale } from '../../../../i18n/resolveLocale'

type UseSettingsLanguageScreenResult = {
    /** A locale tag, or `SYSTEM_LANGUAGE` to follow the device. */
    language: string
    supportedLocales: string[]
    selectLanguage: (locale: string) => void
}

export const useSettingsLanguageScreen =
    (): UseSettingsLanguageScreenResult => {
        const { language, setLanguage } = useSettings()
        const { locales } = useBrand()

        // English first, then alphabetical.
        const supportedLocales = useMemo(
            () =>
                [...locales].sort((a, b) => {
                    if (a === BASE_LOCALE) return -1
                    if (b === BASE_LOCALE) return 1
                    return a.localeCompare(b)
                }),
            [locales],
        )

        // The same resolution bootstrap applies on launch, so the choice
        // shows now exactly as it will after a relaunch.
        const selectLanguage = useCallback(
            (locale: string) => {
                setLanguage(locale)
                const effective = resolveLocale(
                    locale,
                    getProvider().deviceInfo.getDeviceLocales(),
                    new Set(locales),
                )
                void i18n.changeLanguage(effective)
            },
            [setLanguage, locales],
        )

        return { language, supportedLocales, selectLanguage }
    }
