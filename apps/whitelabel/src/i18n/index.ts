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

import i18n from 'i18next'
import { initReactI18next, useTranslation } from 'react-i18next'
import { logger, setActiveLocale } from '@perawallet/wallet-core-shared'
import {
    setAccountNameTemplates,
    type AccountNameTemplates,
} from '@perawallet/wallet-core-accounts'
import { brand, brandLocales } from '../brand'
import base from './locales/en.json'
import { mergeLocale, type LocaleTree } from './mergeLocale'
import { BASE_LOCALE } from './resolveLocale'
import 'intl-pluralrules'

setActiveLocale(BASE_LOCALE)
i18n.on('languageChanged', setActiveLocale)

// The store names new accounts in the current language; a name keeps the
// language it was given in.
const accountNameTemplatesIn = (lng: string): AccountNameTemplates => {
    const template = { lng, number: '{{number}}' }
    return {
        account: i18n.t('account_info.account_number', template),
        shared: i18n.t('account_info.shared_account_number', template),
        ledger: i18n.t('account_info.ledger_account_number', template),
    }
}
i18n.on('languageChanged', lng => {
    setAccountNameTemplates(accountNameTemplatesIn(lng), [
        accountNameTemplatesIn(BASE_LOCALE),
    ])
})

void i18n.use(initReactI18next).init({
    resources: {
        [BASE_LOCALE]: {
            translation: mergeLocale(
                base as LocaleTree,
                brandLocales as LocaleTree,
            ),
        },
    },
    lng: BASE_LOCALE,
    fallbackLng: BASE_LOCALE,
    // Some keys are intentionally empty; i18next 27 would otherwise render the key.
    returnEmptyString: true,
    interpolation: {
        escapeValue: false, // react already safes from xss
        defaultVariables: { brandName: brand.displayName },
    },
    // Surfaces dynamically-built keys that the i18n lint rules can't see.
    // __DEV__-only: production must not pay for the bookkeeping or warn on users' devices.
    saveMissing: __DEV__,
    missingKeyHandler: __DEV__
        ? (_languages, namespace, key) => {
              logger.warn('[i18n] missing key', {
                  namespace,
                  translationKey: key,
              })
          }
        : undefined,
})

export { i18n }

export const useT = () => useTranslation().t
