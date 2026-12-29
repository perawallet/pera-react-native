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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setAccountNameTemplates } from '@perawallet/wallet-core-accounts'
import accountNameTemplates from '../accountNameTemplates.json'
import { TRANSLATION_BUNDLES } from '../locales'
import { i18n } from '..'

vi.unmock('react-i18next')

describe('i18n', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('en')
    })

    it('has English ready at import and leaves the other languages unbuilt', () => {
        expect(i18n.t('common.yes')).toBe('Yes')
        expect(
            Object.keys(TRANSLATION_BUNDLES).filter(locale =>
                i18n.hasResourceBundle(locale, 'translation'),
            ),
        ).toEqual(['en'])
    })

    it('switches language within the same call, without a frame in between', () => {
        void i18n.changeLanguage('pt-BR')

        expect(i18n.language).toBe('pt-BR')
        expect(i18n.t('common.yes')).toBe('Sim')
    })

    it('falls back to English for a key a language does not have', async () => {
        await i18n.changeLanguage('de')
        i18n.addResource('en', 'translation', 'only_english', 'English')

        expect(i18n.t('only_english')).toBe('English')
    })

    it('hands over the account names of every language', async () => {
        await i18n.changeLanguage('fr')

        expect(setAccountNameTemplates).toHaveBeenLastCalledWith(
            accountNameTemplates.fr,
            Object.values(accountNameTemplates),
        )
    })

    it.each(Object.keys(TRANSLATION_BUNDLES))(
        'keeps the %s account names equal to its bundle',
        locale => {
            const copy = TRANSLATION_BUNDLES[locale].account_info as Record<
                string,
                string
            >

            expect(
                (accountNameTemplates as Record<string, unknown>)[locale],
            ).toEqual({
                account: copy.account_number,
                shared: copy.shared_account_number,
                ledger: copy.ledger_account_number,
            })
        },
    )
})
