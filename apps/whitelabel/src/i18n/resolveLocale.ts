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

export const BASE_LOCALE = 'en'

/**
 * Locales whose base language resolves to a different tag than itself: a
 * brand offering `pt-BR` should get a `pt-PT` device rather than `en`.
 */
const LOCALE_ALIASES: Readonly<Record<string, string>> = {
    pt: 'pt-BR',
}

const baseLanguage = (tag: string): string => tag.split('-')[0].toLowerCase()

/**
 * Picks the locale i18next should activate: an explicit user override first
 * (validated against `supportedLocales`, since a stored preference could
 * predate the brand dropping that locale), then the device's ordered locale
 * list (exact tag, then base language, then alias), falling back to
 * `BASE_LOCALE`.
 */
export const resolveLocale = (
    override: string,
    deviceLocales: readonly string[],
    supportedLocales: ReadonlySet<string>,
): string => {
    if (override !== 'system' && supportedLocales.has(override)) {
        return override
    }

    for (const tag of deviceLocales) {
        if (supportedLocales.has(tag)) return tag

        const base = baseLanguage(tag)
        if (supportedLocales.has(base)) return base

        const aliased = LOCALE_ALIASES[base]
        if (aliased && supportedLocales.has(aliased)) return aliased
    }

    return BASE_LOCALE
}
