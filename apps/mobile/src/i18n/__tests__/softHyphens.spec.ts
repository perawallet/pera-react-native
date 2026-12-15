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

import { describe, expect, it } from 'vitest'
import { TRANSLATION_BUNDLES } from '../locales'

const SOFT_HYPHEN = '\u00AD'

// Saved or sent rather than only shown; docs/I18N_TRANSLATION_GUIDE.md says why that matters.
const DATA_KEYS = [
    'account_info.account_number',
    'account_info.shared_account_number',
    'account_info.ledger_account_number',
    'peraCard.account.report_lost_email_subject',
    'peraCard.account.report_lost_email_body',
    'peraCard.transactions.report_email_subject',
    'peraCard.transactions.report_email_body',
    'peraCard.transactions.report_transactions_email_subject',
    'peraCard.transactions.report_transactions_email_body',
]

// About what fits on one line of a title on a small phone.
const MAX_UNBROKEN_LETTERS = 17

const flatten = (node: unknown, path = ''): [string, string][] =>
    typeof node === 'string'
        ? [[path, node]]
        : Object.entries(node as Record<string, unknown>).flatMap(
              ([key, value]) => flatten(value, path ? `${path}.${key}` : key),
          )

// Built from a string: oxfmt writes an escape in a regex literal as the raw character.
const WORD = new RegExp(`[\\p{L}${SOFT_HYPHEN}]+`, 'gu')

const wordsOf = (text: string): string[] =>
    text.replace(/\{\{.*?\}\}/g, ' ').match(WORD) ?? []

describe('soft hyphens in translations', () => {
    it('gives every long German word a place to break', () => {
        const unbroken = flatten(TRANSLATION_BUNDLES.de)
            .filter(([key]) => !DATA_KEYS.includes(key))
            .flatMap(([key, text]) =>
                wordsOf(text)
                    .filter(
                        word =>
                            word.length > MAX_UNBROKEN_LETTERS &&
                            !word.includes(SOFT_HYPHEN),
                    )
                    .map(word => `${key}: ${word}`),
            )

        expect(unbroken).toEqual([])
    })

    it('keeps them out of copy that is saved or sent', () => {
        const carrying = Object.entries(TRANSLATION_BUNDLES).flatMap(
            ([locale, bundle]) =>
                flatten(bundle)
                    .filter(
                        ([key, text]) =>
                            DATA_KEYS.includes(key) &&
                            text.includes(SOFT_HYPHEN),
                    )
                    .map(([key]) => `${locale}: ${key}`),
        )

        expect(carrying).toEqual([])
    })
})
