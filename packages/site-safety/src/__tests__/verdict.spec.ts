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
import type { SiteSafetyVerdict } from '../models'
import {
    canShowSiteAsVerified,
    isSiteFlagged,
    wasListUnread,
} from '../verdict'

const imitates = { name: 'Uniswap', domain: 'uniswap.org' }

const VERDICTS: [string, SiteSafetyVerdict, boolean, boolean, boolean][] = [
    ['clear', { kind: 'clear' }, false, true, false],
    ['unchecked', { kind: 'unchecked', host: 'a.example' }, false, false, true],
    [
        'a look-alike',
        { kind: 'look-alike', host: 'a.example', imitates },
        true,
        false,
        false,
    ],
    [
        'a look-alike found without the lists',
        {
            kind: 'look-alike',
            host: 'a.example',
            imitates,
            isListUnread: true,
        },
        true,
        false,
        true,
    ],
    [
        'blocked',
        { kind: 'blocked', host: 'a.example', reason: 'phishing-list' },
        true,
        false,
        false,
    ],
]

describe('verdict helpers', () => {
    it.each(VERDICTS)(
        'reads %s',
        (_case, verdict, isFlagged, canBeVerified, isUnread) => {
            expect(isSiteFlagged(verdict)).toBe(isFlagged)
            expect(canShowSiteAsVerified(verdict)).toBe(canBeVerified)
            expect(wasListUnread(verdict)).toBe(isUnread)
        },
    )

    it('has nothing unread before the first answer', () => {
        expect(wasListUnread(undefined)).toBe(false)
    })
})
