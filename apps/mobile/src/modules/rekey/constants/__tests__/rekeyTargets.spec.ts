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

import { describe, it, expect } from 'vitest'
import { REKEY_TARGETS, type RekeyTargetName } from '../rekeyTargets'

import en from '@i18n/locales/en.json'

describe.each<[RekeyTargetName]>([['standard'], ['ledger'], ['shared']])(
    'the %s rekey target',
    name => {
        // Order only: an extra expect_N in en.json fails no-unused-translation-keys.
        it('lists every expect_N line in en.json, in order', () => {
            const copy: Record<string, string> = en.rekey[`to_${name}`].intro
            const expectKeys = Object.keys(copy).filter(key =>
                /^expect_\d+$/.test(key),
            )

            expect(REKEY_TARGETS[name].introCopy.expectationKeys).toEqual(
                expectKeys.map(key => `rekey.to_${name}.intro.${key}`),
            )
        })

        it('points the intro copy at its own namespace', () => {
            expect(REKEY_TARGETS[name].introCopy).toMatchObject({
                titleKey: `rekey.to_${name}.intro.title`,
                bodyKey: `rekey.to_${name}.intro.body`,
                ctaKey: `rekey.to_${name}.intro.cta`,
            })
        })
    },
)
