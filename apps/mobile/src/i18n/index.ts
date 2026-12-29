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

import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import { logger, setActiveLocale } from '@perawallet/wallet-core-shared'
import {
    setAccountNameTemplates,
    type AccountNameTemplates,
} from '@perawallet/wallet-core-accounts'
import accountNameTemplates from './accountNameTemplates.json'
import { BASE_LOCALE, TRANSLATION_BUNDLES } from './locales'
import { getPseudoResources } from './pseudoResources'
import 'intl-pluralrules'

const resources = {
    [BASE_LOCALE]: { translation: TRANSLATION_BUNDLES[BASE_LOCALE] },
    ...getPseudoResources(),
}

// Answers synchronously, so `changeLanguage` still switches at once and no
// frame renders before its bundle is there.
const bundledLocales: BackendModule = {
    type: 'backend',
    init: () => undefined,
    read: (language, _namespace, callback) =>
        callback(null, TRANSLATION_BUNDLES[language]),
}

// Always starts on BASE_LOCALE, never a device-matched guess: Remote Config
// — which gates every locale beyond `en`, see effectiveLocales.ts — hasn't
// fetched yet at this import instant, so there is no way to know here
// whether anything beyond `en` is actually allowed. useAppBootstrap
// re-resolves for every user, not just ones with a saved override, once
// Remote Config and the settings store are both ready, behind the splash
// gate — see its syncLanguagePreference.
setActiveLocale(BASE_LOCALE)

// Keeps wallet-core-shared's number/date formatting locale in sync with
// every subsequent change (useAppBootstrap's resolution, or a future
// language-picker selection) — not just this initial value.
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
// The known names come from their own small file, since reading them from the
// bundles would build every one of them.
i18n.on('languageChanged', lng => {
    setAccountNameTemplates(
        accountNameTemplatesIn(lng),
        Object.values(accountNameTemplates),
    )
})

void i18n
    .use(bundledLocales)
    .use(initReactI18next)
    .init({
        resources,
        // Without this i18next never asks the backend for the other languages.
        partialBundledLanguages: true,
        lng: BASE_LOCALE,
        fallbackLng: BASE_LOCALE,
        // Some keys are intentionally empty; i18next 27 would otherwise render the key.
        returnEmptyString: true,
        interpolation: {
            escapeValue: false, // react already safes from xss
        },
        // Surfaces dynamically-built keys (e.g. t(`transactions.type.${type}`))
        // that the i18n lint rules can't see. __DEV__-only:
        // production must not pay for the bookkeeping or warn on users' devices.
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
